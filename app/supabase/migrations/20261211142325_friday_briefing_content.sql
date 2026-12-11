begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('leadership-briefing-images', 'leadership-briefing-images', false, 8388608,
        array['image/png', 'image/jpeg', 'image/webp']);

create function leadership_private.briefing_has_text(body jsonb) returns boolean
language sql immutable set search_path = '' as $$
  select exists (
    select 1 from jsonb_array_elements(coalesce((body->>'briefing_content')::jsonb, '[]'::jsonb)) block
    where block->>'kind' = 'text' and btrim(block->>'text') <> ''
  )
$$;

create function leadership_private.validate_briefing_content() returns trigger
language plpgsql set search_path = '' as $$
declare
  blocks jsonb;
  block jsonb;
  identifiers text[] := '{}';
  image_count integer := 0;
begin
  if not (new.body ? 'briefing_content') then return new; end if;
  blocks := (new.body->>'briefing_content')::jsonb;
  if new.kind <> 'friday' or jsonb_typeof(blocks) is distinct from 'array'
     or jsonb_array_length(blocks) > 32 then
    raise exception 'Invalid Friday briefing content' using errcode = '22023';
  end if;
  for block in select value from jsonb_array_elements(blocks) loop
    if coalesce(block->>'id','') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or block->>'id' = any(identifiers) then
      raise exception 'Invalid or duplicate briefing block' using errcode = '22023';
    end if;
    identifiers := array_append(identifiers, block->>'id');
    case block->>'kind'
      when 'text' then
        if jsonb_typeof(block->'text') is distinct from 'string' or char_length(block->>'text') > 6000 then
          raise exception 'Invalid briefing text' using errcode = '22023';
        end if;
      when 'image' then
        image_count := image_count + 1;
        if image_count > 12 or jsonb_typeof(block->'caption') is distinct from 'string'
          or char_length(block->>'caption') > 500 or not exists (
            select 1 from storage.objects o where o.bucket_id = 'leadership-briefing-images'
              and o.name = new.id::text || '/' || (block->>'id')
          ) then
          raise exception 'Invalid briefing image reference' using errcode = '22023';
        end if;
      else raise exception 'Invalid briefing block type' using errcode = '22023';
    end case;
  end loop;
  return new;
end;
$$;

create trigger friday_briefing_content_guard before insert or update of body on leadership_private.entries
  for each row execute function leadership_private.validate_briefing_content();

create function leadership_private.briefing_image_access(object_name text, writing boolean) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(auth.jwt()->>'is_anonymous','false') <> 'true' and exists (
    select 1 from leadership_private.entries e
    where e.id = case when split_part(object_name, '/', 1)
       ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       then split_part(object_name, '/', 1)::uuid end
      and e.kind = 'friday'
      and object_name ~ '^[0-9a-f-]{36}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      and (
        (e.status = 'draft' and leadership_private.site_set_access(auth.uid(), e.site_ids))
        or (not writing and e.status = 'published' and exists (
          select 1 from jsonb_array_elements(coalesce((e.body->>'briefing_content')::jsonb,'[]'::jsonb)) block
          where block->>'kind' = 'image' and block->>'id' = split_part(object_name, '/', 2)
        ) and (
          leadership_private.site_set_access(auth.uid(), e.site_ids) or exists (
            select 1 from leadership_private.recipients r
            where r.entry_id = e.id and r.gm_id = auth.uid()
              and leadership_private.gm_at(auth.uid(), array[r.location_id])
          )
        ))
      )
  )
$$;

revoke all on function leadership_private.briefing_has_text(jsonb),
  leadership_private.validate_briefing_content(), leadership_private.briefing_image_access(text,boolean)
  from public, anon, authenticated;
grant execute on function leadership_private.briefing_image_access(text,boolean) to authenticated;

create policy friday_briefing_image_read on storage.objects for select to authenticated
  using (bucket_id = 'leadership-briefing-images' and leadership_private.briefing_image_access(name,false));
create policy friday_briefing_image_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'leadership-briefing-images' and leadership_private.briefing_image_access(name,true));

-- Protect this bucket even if a separate broad Storage policy grants access.
create policy friday_briefing_image_anon_guard on storage.objects as restrictive for all to anon
  using (bucket_id is distinct from 'leadership-briefing-images')
  with check (bucket_id is distinct from 'leadership-briefing-images');
create policy friday_briefing_image_read_guard on storage.objects as restrictive for select to authenticated
  using (bucket_id is distinct from 'leadership-briefing-images' or leadership_private.briefing_image_access(name,false));
create policy friday_briefing_image_insert_guard on storage.objects as restrictive for insert to authenticated
  with check (bucket_id is distinct from 'leadership-briefing-images' or leadership_private.briefing_image_access(name,true));
create policy friday_briefing_image_update_guard on storage.objects as restrictive for update to authenticated
  using (bucket_id is distinct from 'leadership-briefing-images')
  with check (bucket_id is distinct from 'leadership-briefing-images');
create policy friday_briefing_image_delete_guard on storage.objects as restrictive for delete to authenticated
  using (bucket_id is distinct from 'leadership-briefing-images');

create or replace function leadership_private.save_entry(payload jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  saved_id uuid := (payload->>'id')::uuid;
  kind_value text := payload->>'kind';
  day date := (payload->>'meeting_date')::date;
  site uuid := (payload->>'location_id')::uuid;
  gm uuid := (payload->>'gm_id')::uuid;
  reviewer uuid := coalesce((payload->>'reviewer_id')::uuid, actor);
  market_value text := payload->>'market';
  sites uuid[];
  status_value text := payload->>'status';
  private_responses jsonb := coalesce(payload->'coaching','{}');
  public_body jsonb := coalesce(payload->'body','{}');
  metrics jsonb := coalesce(payload->'snapshot','{}');
  actions jsonb := coalesce(payload->'actions','[]');
  previous leadership_private.entries;
  action_row jsonb;
  owner uuid;
begin
  if kind_value is null or kind_value not in ('one_on_one','monday','friday')
     or day is null or reviewer is null or status_value is null
     or status_value not in ('draft',case when kind_value='friday' then 'published' else 'complete' end)
     or jsonb_typeof(public_body) <> 'object' or jsonb_typeof(private_responses) <> 'object'
     or jsonb_typeof(metrics) <> 'object' or jsonb_typeof(actions) <> 'array'
     or jsonb_array_length(actions) > 30 or octet_length(public_body::text)>48000
     or octet_length(private_responses::text)>48000 or octet_length(metrics::text)>240000 then
    raise exception 'Invalid leadership entry' using errcode='22023';
  end if;
  if exists (select 1 from jsonb_each(public_body) as j(key,value)
     where jsonb_typeof(j.value)<>'string' or not j.key=any(
       case kind_value when 'one_on_one' then array['summary','support']
       when 'monday' then array['leadership','marketing','hr','newsletters','operations','priorities']
       else array['company','market','revenue_target','membership_target','staffing','sales','equipment','expectations','briefing_content'] end
     )) then raise exception 'Unexpected shared meeting field' using errcode='22023'; end if;

  if kind_value='one_on_one' then
    if market_value is not null or (payload->>'scheduled_time') is null
      or not leadership_private.gm_at(gm,array[site])
      or not exists (select 1 from public.locations l where l.id=site and l.exclude_from_reporting is not true) then
      raise exception 'Choose an active GM, location, and scheduled time' using errcode='22023';
    end if;
    sites := array[site];
  else
    if site is not null or gm is not null or nullif(trim(market_value),'') is null
        or (kind_value='monday' and extract(isodow from day)<>1)
        or (kind_value='friday' and extract(isodow from day)<>5) then
      raise exception 'Choose a market and the scheduled weekday' using errcode='22023';
    end if;
    select array_agg(l.id order by l.id) into sites from public.locations l
    where l.market=market_value and l.exclude_from_reporting is not true;
  end if;
  if not coalesce(leadership_private.site_set_access(actor,sites),false)
    or not coalesce(leadership_private.site_set_access(reviewer,sites),false) then
    raise exception 'Leadership scope does not cover the selected locations' using errcode='42501';
  end if;

  if status_value<>'draft' and (jsonb_typeof(metrics->'periods') is distinct from 'array'
    or jsonb_array_length(metrics->'periods')<>2) then
    raise exception 'Capture the performance periods before finalizing' using errcode='22023';
  end if;
  if kind_value='one_on_one' and status_value='complete'
    and coalesce(nullif(private_responses->>'interviews','')::integer,0)<1 then
    raise exception 'Record at least one interview scheduled this week, per the meeting standard' using errcode='22023';
  end if;
  if status_value='published' and not exists (
    select 1 from jsonb_each_text(public_body) where key <> 'briefing_content' and trim(value)<>''
  ) and not leadership_private.briefing_has_text(public_body) then
    raise exception 'Enter a written briefing before publishing' using errcode='22023'; end if;

  if saved_id is null then
    insert into leadership_private.entries(kind,meeting_date,scheduled_time,location_id,market,gm_id,reviewer_id,
      created_by,status,body,snapshot,site_ids,finished_at)
    values(kind_value,day,(payload->>'scheduled_time')::time,site,market_value,gm,reviewer,
      actor,status_value,public_body,metrics,sites,case when status_value<>'draft' then now() end)
    returning id into saved_id;
  else
    select * into previous from leadership_private.entries where id=saved_id for update;
    if not found or not leadership_private.site_set_access(actor,previous.site_ids)
      or (previous.kind='one_on_one' and actor not in (previous.created_by,previous.reviewer_id)) then
      raise exception 'Meeting is unavailable' using errcode='42501';
    end if;
    if previous.status <> 'draft' or previous.revision is distinct from (payload->>'revision')::integer
      or previous.kind <> kind_value or previous.location_id is distinct from site
      or previous.market is distinct from market_value then
      raise exception 'The draft changed or was finalized. Reopen it before saving.' using errcode='40001';
    end if;
    update leadership_private.entries set meeting_date=day, scheduled_time=(payload->>'scheduled_time')::time,
      gm_id=gm, reviewer_id=reviewer, status=status_value, body=public_body, snapshot=metrics, site_ids=sites,
      revision=revision+1, updated_at=now(), finished_at=case when status_value<>'draft' then now() end
    where id=saved_id;
    delete from leadership_private.actions a where a.entry_id=saved_id;
  end if;

  if kind_value='one_on_one' then
    insert into leadership_private.coaching(entry_id,responses) values(saved_id,private_responses)
    on conflict on constraint coaching_pkey do update set responses=excluded.responses;
  end if;
  for action_row in select value from jsonb_array_elements(actions) loop
    owner := (action_row->>'owner_id')::uuid;
    if not leadership_private.gm_at(owner,sites) and not coalesce(leadership_private.site_set_access(owner,sites),false) then
      raise exception 'Action owner is outside the meeting scope' using errcode='42501';
    end if;
    insert into leadership_private.actions(entry_id,owner_id,action,target,due_date)
    values(saved_id,owner,action_row->>'action',action_row->>'target',(action_row->>'due_date')::date);
  end loop;

  if status_value='published' then
    insert into leadership_private.recipients(entry_id,gm_id,location_id)
      select saved_id,p.id,p.location_id from public.user_profiles p
      where p.role='store' and p.is_active and p.deleted_at is null and p.location_id=any(sites);
    if not found then raise exception 'No active GMs are assigned to this market' using errcode='22023'; end if;
  end if;
  return leadership_private.open_entry(saved_id);
end;
$$;

commit;
