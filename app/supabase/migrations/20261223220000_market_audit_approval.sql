begin;
set local lock_timeout = '3s';

-- Submission and approval are separate. A prior submission remains unchanged
-- until a signed correction replaces its answers and increments its revision.
alter table public.checklist_submissions add column audit_approval jsonb;
revoke update (audit_approval), insert (audit_approval) on public.checklist_submissions from public, anon, authenticated;

create function checklist_private.require_market_approval() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.status = 'submitted' and new.template_key in ('monthly_site_assessment','quarterly_safety_audit')
     and (tg_op = 'INSERT' or old.status is distinct from new.status or old.revision is distinct from new.revision) then
    new.audit_approval := jsonb_build_object('status','pending');
  end if;
  return new;
end;
$$;
revoke all on function checklist_private.require_market_approval() from public, anon, authenticated;
create trigger require_market_approval before insert or update of status, revision on public.checklist_submissions
for each row execute function checklist_private.require_market_approval();

-- Share the status only with accounts already entitled to the site occurrence.
do $patch$
declare
  definition text := pg_get_functiondef('public.checklist_occurrence_status(uuid,date)'::regprocedure);
  needle text := $old$'status',s.status)$old$;
begin
  if array_length(string_to_array(definition,needle),1) is distinct from 2 then
    raise exception 'Review checklist occurrence status before adding approval status';
  end if;
  execute replace(definition,needle,$new$'status',s.status) ||
    case when s.audit_approval is null then '{}'::jsonb
         else jsonb_build_object('approval_status',s.audit_approval->>'status') end$new$);
end $patch$;

create function checklist_private.market_approver(p_market text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select from am_compliance_private.assignments a
    join public.user_profiles p on p.id=a.account_id
    where p.id=auth.uid() and p.is_active and p.deleted_at is null and p.role='admin'
      and a.market=p_market and a.starts_on <= (now() at time zone a.timezone)::date
      and (a.ends_before is null or a.ends_before > (now() at time zone a.timezone)::date)
  );
$$;
revoke all on function checklist_private.market_approver(text) from public, anon, authenticated;

create function public.pending_market_audits(p_id uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'revision',s.revision,'site_code',l.site_code,'name',l.name,
    'template_key',s.template_key,'period_date',s.period_date
  ) order by s.submitted_at,s.id),'[]'::jsonb)
  from public.checklist_submissions s join public.locations l on l.id=s.location_id
  where s.template_key in ('monthly_site_assessment','quarterly_safety_audit')
    and s.status='submitted' and s.audit_approval->>'status'='pending'
    and (p_id is null or s.id=p_id) and checklist_private.market_approver(l.market);
$$;

create function public.approve_market_audit(p_id uuid,p_revision integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.checklist_submissions;
  reviewer public.user_profiles;
  market_name text;
  approval jsonb;
begin
  select * into reviewer from public.user_profiles
    where id=auth.uid() and is_active and deleted_at is null and role='admin';
  if not found then raise insufficient_privilege; end if;
  select * into s from public.checklist_submissions where id=p_id and status='submitted'
    and template_key in ('monthly_site_assessment','quarterly_safety_audit') for update;
  if not found then raise insufficient_privilege; end if;
  select market into market_name from public.locations where id=s.location_id;
  if not checklist_private.market_approver(market_name) then raise insufficient_privilege; end if;
  if s.revision is distinct from p_revision or s.audit_approval->>'status' is distinct from 'pending' then
    raise exception 'Reopen the audit to review its current revision and approval.';
  end if;
  approval := jsonb_build_object('status','approved','name',coalesce(nullif(trim(reviewer.name),''),'Admin'),
    'approved_at',clock_timestamp(),'revision',s.revision);
  update public.checklist_submissions set audit_approval=approval where id=s.id;
  insert into public.edit_audit_log(table_name,location_id,period,changed_by,changed_by_name,summary,new_values)
    values('checklist_submissions',s.location_id,s.period_date,reviewer.id,reviewer.name,'Management audit approved',
      approval || jsonb_build_object('id',s.id,'template_key',s.template_key,'market',market_name));
  return approval;
end;
$$;
revoke all on function public.pending_market_audits(uuid),public.approve_market_audit(uuid,integer) from public, anon, authenticated;
grant execute on function public.pending_market_audits(uuid),public.approve_market_audit(uuid,integer) to authenticated;
notify pgrst,'reload schema';
commit;
