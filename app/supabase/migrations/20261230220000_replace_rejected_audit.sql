begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- A rejected audit no longer holds its site and period, so a new one can start.
-- Every other checklist keeps exactly one record per site, template and period.
create unique index checklist_submissions_active_occurrence
  on public.checklist_submissions(location_id,template_key,period_date)
  where (audit_approval->>'status') is distinct from 'rejected';
do $constraint$
declare
  old_name text;
begin
  select c.conname into strict old_name from pg_constraint c
    where c.conrelid='public.checklist_submissions'::regclass and c.contype='u'
      and (select array_agg(a.attname::text order by a.attname) from pg_attribute a
        where a.attrelid=c.conrelid and a.attnum=any(c.conkey))=array['location_id','period_date','template_key'];
  execute format('alter table public.checklist_submissions drop constraint %I',old_name);
end $constraint$;

-- A replacement can only start after the earlier audit was rejected, so a later
-- record for the same occurrence always means the rejected one was replaced.
create function checklist_private.audit_replaced(s public.checklist_submissions) returns boolean
language sql stable set search_path='' as $$
  select coalesce(s.audit_approval->>'status'='rejected',false) and exists(
    select 1 from public.checklist_submissions n
    where n.location_id=s.location_id and n.template_key=s.template_key and n.period_date=s.period_date
      and n.id<>s.id and n.created_at>s.created_at);
$$;
-- The store QR follows the same correction window as the rejected audit.
create function checklist_private.audit_redo_open(p_location uuid,p_template text,p_period date) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from public.checklist_submissions s
    where s.location_id=p_location and s.template_key=p_template and s.period_date=p_period
      and s.audit_approval->>'status'='rejected' and (s.audit_approval->>'correct_by')::timestamptz>clock_timestamp());
$$;
-- The store QR has no date picker, so list audits it can redo after their period ends.
create function checklist_private.redo_audits(p_location uuid) returns jsonb
language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('template_key',s.template_key,'period_date',s.period_date,
    'reason',s.audit_approval->>'reason') order by s.period_date),'[]'::jsonb)
  from public.checklist_submissions s
  where s.location_id=p_location and s.audit_approval->>'status'='rejected'
    and (s.audit_approval->>'correct_by')::timestamptz>clock_timestamp() and not checklist_private.audit_replaced(s);
$$;
revoke all on function checklist_private.audit_replaced(public.checklist_submissions),
  checklist_private.redo_audits(uuid),checklist_private.audit_redo_open(uuid,text,date) from public,anon,authenticated,service_role;

-- Corrections to a rejected audit close once a new audit replaces it.
create or replace function checklist_private.deadline(s public.checklist_submissions) returns timestamptz
language sql stable set search_path='' as $$
 select case when s.submitted_at is null then null
 when checklist_private.audit_replaced(s) then s.submitted_at
 else greatest(
 coalesce(checklist_private.weekly_due(s.template_key,s.period_date,s.template_snapshot->>'timezone'),checklist_private.period_end(s.template_snapshot->>'cadence',s.period_date,s.template_snapshot->>'timezone')),
 case when s.audit_approval->>'status'='rejected' then (s.audit_approval->>'correct_by')::timestamptz end) end;
$$;

do $patch$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    -- One current record per occurrence, with the reason for whoever redoes it.
    ('public.checklist_occurrence_status(uuid,date)',
     $a$where s.location_id=p_location and ($a$,
     $a$where s.location_id=p_location and not checklist_private.audit_replaced(s) and ($a$),
    ('public.checklist_occurrence_status(uuid,date)',
     $a$jsonb_build_object('approval_status',s.audit_approval->>'status')$a$,
     $a$jsonb_build_object('approval_status',s.audit_approval->>'status','rejection_reason',s.audit_approval->>'reason')$a$),
    ('checklist_private.reply(public.checklist_submissions,uuid,uuid)',
     $a$'edit_deadline_at',checklist_private.deadline(s),$a$,
     $a$'edit_deadline_at',checklist_private.deadline(s),'replaced',checklist_private.audit_replaced(s),$a$),
    ('checklist_private.access_action(uuid,text,text,jsonb)',
     $a$and c.period_date=date_trunc('quarter',day::timestamp)::date)$a$,
     $a$and c.period_date=date_trunc('quarter',day::timestamp)::date)
      or (checklist_private.audit_redo_open(c.location_id,c.template_key,c.period_date) and not checklist_private.audit_replaced(c))$a$),
    ('checklist_private.access_action(uuid,text,text,jsonb)',
     $a$'weekly_periods',checklist_private.weekly_options(tz,clock_timestamp())$a$,
     $a$'redo_audits',checklist_private.redo_audits(loc),'weekly_periods',checklist_private.weekly_options(tz,clock_timestamp())$a$),
    ('checklist_private.access_action(uuid,text,text,jsonb)',
     $a$and checklist_private.weekly_due(t.key,d,tz) is not null) then raise exception 'Start the current checklist period'$a$,
     $a$and checklist_private.weekly_due(t.key,d,tz) is not null) and not checklist_private.audit_redo_open(loc,t.key,d) then raise exception 'Start the current checklist period'$a$)
  ) as patch(target,needle,replacement) loop
    definition := pg_get_functiondef(item.target::regprocedure);
    if array_length(string_to_array(definition,item.needle),1) is distinct from 2 then
      raise exception 'Review installed % before replacing rejected audits', item.target;
    end if;
    execute replace(definition,item.needle,item.replacement);
  end loop;
end $patch$;
notify pgrst,'reload schema';
commit;
