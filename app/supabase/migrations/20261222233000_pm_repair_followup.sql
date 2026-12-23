begin;
set local lock_timeout='3s';

-- A link leaves the submitted answers, evidence and each source ticket intact.
alter table facilities_private.jobs
 add column parent_id uuid references facilities_private.jobs(id),
 add column grouped_by uuid,
 add column grouped_at timestamptz,
 add column awaiting_pm boolean not null default false,
 add column completion_id uuid,
 add column reviewed_in uuid references public.checklist_submissions(id),
 add column review_result text,
 add column review_note text,
 add constraint pm_single_level check(parent_id is null or parent_id<>id);
create index jobs_parent_idx on facilities_private.jobs(parent_id) where parent_id is not null;

create function public.maintenance_group(p_primary uuid,p_revision integer,p_duplicate uuid,p_other_revision integer)
returns void language plpgsql security definer set search_path='' as $$
declare a facilities_private.jobs; b facilities_private.jobs;
begin
 if facilities_private.allowed() is not true then raise insufficient_privilege; end if;
 perform id from facilities_private.jobs where id in (p_primary,p_duplicate) order by id for update;
 select * into strict a from facilities_private.jobs where id=p_primary;
 select * into strict b from facilities_private.jobs where id=p_duplicate;
 if a.id=b.id or a.location_id<>b.location_id or a.revision is distinct from p_revision or b.revision is distinct from p_other_revision
   or a.parent_id is not null or b.parent_id is not null or a.withdrawn or b.withdrawn
   or a.status='Completed' or b.status='Completed'
   or exists(select from facilities_private.jobs where parent_id=b.id)
 then raise exception 'Choose two current open repairs at the same site. Keep the existing group as primary.'; end if;
 update facilities_private.jobs set parent_id=a.id, grouped_by=auth.uid(), grouped_at=now(), revision=revision+1 where id=b.id;
 update facilities_private.jobs set revision=revision+1,updated_at=now(),updated_by=auth.uid() where id=a.id;
end $$;
revoke all on function public.maintenance_group(uuid,integer,uuid,integer) from public,anon,authenticated;
grant execute on function public.maintenance_group(uuid,integer,uuid,integer) to authenticated;

-- Existing completed repairs are not reopened. A new completion gets a unique
-- token so an old draft cannot confirm a subsequent repair attempt.
create function facilities_private.track_completion() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if new.parent_id is not null then
   if old.parent_id is not null and (new.notes,new.parts,new.updated_by,new.status) is distinct from
       (old.notes,old.parts,old.updated_by,old.status) and old.withdrawn is not distinct from new.withdrawn
   then raise exception 'Edit the primary repair instead.'; end if;
   return new;
 end if;
 if new.status<>'Completed' then
   new.awaiting_pm:=false;
   new.completion_id:=null;
 elsif old.status<>'Completed' or old.withdrawn is distinct from new.withdrawn then
   new.awaiting_pm:=(new.submission_id is not null and not new.withdrawn) or exists(
     select from facilities_private.jobs where parent_id=new.id and submission_id is not null and not withdrawn);
   new.completion_id:=case when new.awaiting_pm then gen_random_uuid() end;
   new.reviewed_in:=null; new.review_result:=null; new.review_note:=null;
 end if;
 return new;
end $$;
create trigger track_completion before update on facilities_private.jobs for each row execute function facilities_private.track_completion();

-- A checklist correction can withdraw the last PM source of a manual group.
-- Clear an impossible verification, or reopen the group if a request returns.
create function facilities_private.sync_group_source() returns trigger language plpgsql security definer set search_path='' as $$
begin
 update facilities_private.jobs j set revision=revision+1,updated_at=now(),
   status=case when not new.withdrawn then 'Open' else j.status end,
   awaiting_pm=j.awaiting_pm and ((j.submission_id is not null and not j.withdrawn)
     or exists(select from facilities_private.jobs k where k.parent_id=j.id and not k.withdrawn and k.submission_id is not null))
 where j.id=new.parent_id;
 return new;
end $$;
revoke all on function facilities_private.sync_group_source() from public,anon,authenticated;
create trigger sync_group_source after update of withdrawn on facilities_private.jobs for each row
 when(new.parent_id is not null and old.withdrawn is distinct from new.withdrawn) execute function facilities_private.sync_group_source();

-- Generate required review questions only in the next new PM snapshot.
-- The normal checklist pipeline validates, saves, signs and archives them.
create function facilities_private.pm_snapshot() returns trigger language plpgsql security definer set search_path='' as $$
declare ticket record; prompts jsonb:='[]'; flags jsonb:='[]'; n integer:=0;
begin
 for ticket in
  select j.id,j.status,j.awaiting_pm,j.completion_id,min(k.description) as description,
   string_agg(concat_ws(' · ',s.period_date::text,k.description,nullif(k.request_note,'')),E'\n' order by k.created_at,k.id) as sources,
   jsonb_agg(k.item_id order by k.created_at,k.id) as items
  from facilities_private.jobs j join facilities_private.jobs k on k.id=j.id or k.parent_id=j.id
  join public.checklist_submissions s on s.id=k.submission_id and s.location_id=new.location_id
  where j.parent_id is null and j.location_id=new.location_id and not k.withdrawn
   and (j.status<>'Completed' or j.awaiting_pm) and s.period_date<new.period_date
  group by j.id order by j.created_at,j.id
 loop
  if ticket.awaiting_pm then
   n:=n+1;
   prompts:=prompts||jsonb_build_array(jsonb_build_object('id','repair-'||ticket.completion_id,
    'repair_id',ticket.id,'completion_id',ticket.completion_id,'section','Verify completed repairs',
    'number',n,'text','Is this repair working and ready to close? '||ticket.description,
    'instruction',ticket.sources,'type','yesno','options',jsonb_build_array('Confirm and close','Still needs repair'),
    'failure_values',jsonb_build_array('Still needs repair'),'required',true,'critical',false,'photo_required',false));
  else
   flags:=flags||jsonb_build_array(jsonb_build_object('items',ticket.items,'status',ticket.status,'sources',ticket.sources));
  end if;
 end loop;
 new.template_snapshot:=new.template_snapshot||jsonb_build_object('open_repairs',flags,
    'definition',prompts||(new.template_snapshot->'definition'));
 return new;
end $$;
create trigger pm_snapshot before insert on public.checklist_submissions for each row
 when(new.template_key='weekly_pm' and new.status='draft') execute function facilities_private.pm_snapshot();

create function facilities_private.review_pm() returns trigger language plpgsql security definer set search_path='' as $$
declare item jsonb; decision text; reason text;
begin
 for item in select value from jsonb_array_elements(new.template_snapshot->'definition') where value ? 'completion_id' loop
   decision:=new.answers->(item->>'id')->>'value';
   reason:=btrim(new.answers->(item->>'id')->>'explanation');
   if new.answers->(item->>'id')->'service'='true'::jsonb then raise exception 'Request service on an equipment question.'; end if;
   if decision is null or decision not in ('Confirm and close','Still needs repair')
     or (decision='Still needs repair' and coalesce(reason,'')='') then raise exception 'Review completed repairs before submitting.'; end if;
   if old.status='submitted' then
     if new.answers->(item->>'id') is distinct from old.answers->(item->>'id') then raise exception 'Submitted repair decisions are locked. Contact Maintenance.'; end if;
     continue;
   end if;
   update facilities_private.jobs set awaiting_pm=false,reviewed_in=new.id,review_result=decision,review_note=reason,
     status=case when decision='Confirm and close' then 'Completed' else 'Open' end,revision=revision+1,updated_at=now()
   where id=(item->>'repair_id')::uuid and location_id=new.location_id and parent_id is null
     and awaiting_pm and completion_id=(item->>'completion_id')::uuid;
 end loop;
 return new;
end $$;
create trigger review_pm after update of status,answers on public.checklist_submissions for each row
 when(new.template_key='weekly_pm' and new.status='submitted') execute function facilities_private.review_pm();
revoke all on function facilities_private.pm_snapshot(), facilities_private.review_pm(), facilities_private.track_completion() from public,anon,authenticated;

-- Preserve the deployed site-local date rules and authorization in both RPCs.
do $migration$
declare
 board text:=pg_get_functiondef('public.maintenance_board(date)'::regprocedure);
 save_job text:=pg_get_functiondef('public.maintenance_save(uuid,integer,uuid,text,text,text,text)'::regprocedure);
 old_text text; replacement text;
begin
 for old_text,replacement in values
  ($a$to_jsonb(j) - 'updated_by'$a$,$a$(to_jsonb(j) - 'updated_by' - 'grouped_by' - 'completion_id') ||
     jsonb_build_object('duplicates',(select jsonb_agg(to_jsonb(k)-'updated_by'-'grouped_by'-'completion_id' order by k.created_at)
     from facilities_private.jobs k where k.parent_id=j.id))$a$),
  ($a$where j.status<>'Completed' or ($a$,$a$where j.parent_id is null and (j.status<>'Completed' or j.awaiting_pm) or j.parent_id is null and ($a$),
  ($a$j.location_id=l.id and j.status<>'Completed'$a$,$a$j.location_id=l.id and j.parent_id is null and (j.status<>'Completed' or j.awaiting_pm)$a$)
 loop
  if array_length(string_to_array(board,old_text),1) is distinct from 2 then raise exception 'Maintenance board changed'; end if;
  board:=replace(board,old_text,replacement);
 end loop;
 execute board;
 old_text:='where id=p_id and revision=p_revision';
 if array_length(string_to_array(save_job,old_text),1) is distinct from 2 then raise exception 'Maintenance save changed'; end if;
 execute replace(save_job,old_text,old_text||' and parent_id is null');
end $migration$;
commit;
