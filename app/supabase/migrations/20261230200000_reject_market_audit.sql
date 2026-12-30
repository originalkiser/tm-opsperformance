begin;
set local lock_timeout = '3s';

-- A single-audit lookup also returns an audit submitted before approvals
-- existed, so its Market Admin can reject it. The queue stays pending only.
create or replace function public.pending_market_audits(p_id uuid default null) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',s.id,'revision',s.revision,'site_code',l.site_code,'name',l.name,
    'template_key',s.template_key,'period_date',s.period_date
  ) order by s.submitted_at,s.id),'[]'::jsonb)
  from public.checklist_submissions s join public.locations l on l.id=s.location_id
  where s.template_key in ('monthly_site_assessment','quarterly_safety_audit')
    and s.status='submitted'
    and (s.audit_approval->>'status'='pending' or (p_id is not null and s.audit_approval is null))
    and (p_id is null or s.id=p_id) and checklist_private.market_approver(l.market);
$$;

-- Same permission and revision checks as approval. Answers, photos, signature
-- and earlier versions stay in place. An approved audit cannot be rejected.
create function public.reject_market_audit(p_id uuid,p_revision integer,p_reason text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.checklist_submissions;
  reviewer public.user_profiles;
  market_name text;
  decision jsonb;
  decided timestamptz := clock_timestamp();
begin
  select * into reviewer from public.user_profiles
    where id=auth.uid() and is_active and deleted_at is null and role='admin';
  if not found then raise insufficient_privilege; end if;
  select * into s from public.checklist_submissions where id=p_id and status='submitted'
    and template_key in ('monthly_site_assessment','quarterly_safety_audit') for update;
  if not found then raise insufficient_privilege; end if;
  select market into market_name from public.locations where id=s.location_id;
  if checklist_private.market_approver(market_name) is not true then raise insufficient_privilege; end if;
  if s.revision is distinct from p_revision or coalesce(s.audit_approval->>'status','pending') <> 'pending' then
    raise exception 'Reopen the audit to review its current revision and approval.';
  end if;
  if nullif(btrim(p_reason),'') is null or length(p_reason) > 500 then
    raise exception 'Enter a reason of up to 500 characters.' using errcode='22023';
  end if;
  decision := jsonb_build_object('status','rejected','name',coalesce(nullif(trim(reviewer.name),''),'Admin'),
    'rejected_at',decided,'correct_by',decided+interval '7 days','reason',btrim(p_reason),'revision',s.revision);
  update public.checklist_submissions set audit_approval=decision where id=s.id;
  insert into public.edit_audit_log(table_name,location_id,period,changed_by,changed_by_name,summary,new_values)
    values('checklist_submissions',s.location_id,s.period_date,reviewer.id,reviewer.name,'Management audit rejected',
      decision || jsonb_build_object('id',s.id,'template_key',s.template_key,'market',market_name,
        'previous_status',s.audit_approval->>'status'));
  return decision;
end;
$$;
revoke all on function public.reject_market_audit(uuid,integer,text) from public, anon, authenticated;
grant execute on function public.reject_market_audit(uuid,integer,text) to authenticated;

-- A rejected audit stays open for correction for at least seven days, even when
-- its month or quarter has ended. Every other deadline is unchanged.
create or replace function checklist_private.deadline(s public.checklist_submissions) returns timestamptz
language sql stable set search_path='' as $$
 select case when s.submitted_at is not null then greatest(
 coalesce(checklist_private.weekly_due(s.template_key,s.period_date,s.template_snapshot->>'timezone'),checklist_private.period_end(s.template_snapshot->>'cadence',s.period_date,s.template_snapshot->>'timezone')),
 case when s.audit_approval->>'status'='rejected' then (s.audit_approval->>'correct_by')::timestamptz end) else null end;
$$;
notify pgrst,'reload schema';
commit;
