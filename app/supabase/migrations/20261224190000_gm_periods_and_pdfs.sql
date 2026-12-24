begin;
set local lock_timeout='3s';

-- Keep PDFs isolated from the market image bucket and its sharing rules.
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('leadership-gm-pdfs','leadership-gm-pdfs',false,8388608,array['application/pdf']);

create function leadership_private.gm_pdf_access(object_name text, writing boolean)
returns boolean language sql stable security definer set search_path='' as $$
  select coalesce(auth.jwt()->>'is_anonymous','false') <> 'true'
    and object_name ~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
    and exists (
      select from leadership_private.entries e
      where e.kind='one_on_one' and e.id::text=split_part(object_name,'/',1)
        and (
          (e.status='draft' and leadership_private.briefing_image_access(object_name,true))
          or (not writing and e.status='complete'
            and exists (select from jsonb_array_elements((e.body->>'briefing_content')::jsonb) b
              where b->>'kind'='pdf' and b->>'section'='content' and b->>'id'=split_part(object_name,'/',2))
            and ((leadership_private.site_set_access(auth.uid(),e.site_ids)
              and (configuration_private.full_leadership() or auth.uid() in (e.created_by,e.reviewer_id)))
              or (e.gm_id=auth.uid() and e.location_id=any(e.site_ids)
                and leadership_private.gm_at(auth.uid(),array[e.location_id]))))
        )
    )
$$;
revoke all on function leadership_private.gm_pdf_access(text,boolean) from public,anon,authenticated;
grant execute on function leadership_private.gm_pdf_access(text,boolean) to authenticated;

create policy gm_pdf_read on storage.objects for select to authenticated
  using (bucket_id='leadership-gm-pdfs' and leadership_private.gm_pdf_access(name,false));
create policy gm_pdf_create on storage.objects for insert to authenticated
  with check (bucket_id='leadership-gm-pdfs' and leadership_private.gm_pdf_access(name,true));
create policy gm_pdf_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id is distinct from 'leadership-gm-pdfs') with check (bucket_id is distinct from 'leadership-gm-pdfs');
create policy gm_pdf_read_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id is distinct from 'leadership-gm-pdfs' or leadership_private.gm_pdf_access(name,false));
create policy gm_pdf_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id is distinct from 'leadership-gm-pdfs' or leadership_private.gm_pdf_access(name,true));
create policy gm_pdf_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id is distinct from 'leadership-gm-pdfs') with check (bucket_id is distinct from 'leadership-gm-pdfs');
create policy gm_pdf_delete_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id is distinct from 'leadership-gm-pdfs');

-- Preserve the existing validation, draft revision checks and GM-only projection.
do $patch$
declare
  edit record;
  definition text;
begin
  for edit in select * from (values
    ('validate_briefing_content()', $a$when 'image' then$a$,
     $b$when 'pdf' then
        image_count := image_count + 1;
        if new.kind <> 'one_on_one' or block->>'section' is distinct from 'content'
          or image_count > 12 or jsonb_typeof(block->'caption') is distinct from 'string'
          or char_length(block->>'caption') > 500 or not exists (
            select from storage.objects o where o.bucket_id='leadership-gm-pdfs'
              and o.name=new.id::text || '/' || (block->>'id')
          ) then raise exception 'Invalid GM PDF reference' using errcode='22023'; end if;
      when 'image' then$b$),
    ('read_workspace(date)', $a$'carsPerHour',e.snapshot#>'{labor,carsPerHour}'$a$,
     $b$'hourlyHours',e.snapshot#>'{labor,hourlyHours}','hourlyBudget',e.snapshot#>'{labor,hourlyBudget}',
      'carsPerHour',e.snapshot#>'{labor,carsPerHour}'$b$),
    ('save_entry(jsonb)', $a$when kind_value='one_on_one' and metrics->>'layout'='gm-performance-v2' then$a$,
     $b$when kind_value='one_on_one' and metrics->>'layout'='gm-focus-v1' then
        jsonb_array_length(metrics->'periods')<>1 or coalesce(metrics#>>'{periods,0,label}','')
          not in ('WTD','Last Week','Prior Week','MTD','Last Month')
      when kind_value='one_on_one' and metrics->>'layout'='gm-performance-v2' then$b$)
  ) as edits(signature,original,replacement)
  loop
    definition:=pg_get_functiondef(('leadership_private.'||edit.signature)::regprocedure);
    if array_length(string_to_array(definition,edit.original),1) is distinct from 2 then
      raise exception 'Review installed % before updating GM meetings',edit.signature;
    end if;
    execute replace(definition,edit.original,edit.replacement);
  end loop;
end $patch$;
commit;
