-- Grant currently assigned active GMs read-only access to submitted Monthly Site Assessments
-- and Quarterly Safety Audits at their assigned location (regardless of original submitter),
-- allow reviewer comments to save even when 0 active store managers are eligible to be notified,
-- and keep unresolved audit-linked corrective actions accessible to a newly assigned GM.
begin;
set local lock_timeout = '3s';

-- 1. Extend read-only store_submission_review to submitted Monthly Site Assessments and
--    Quarterly Safety Audits strictly within the GM's assigned location.
--    Write/correction access (p_write = true in actor_allowed) still requires s.created_by = p_actor.
create or replace function checklist_private.store_submission_review(
  s public.checklist_submissions,
  p_actor uuid
) returns boolean
language sql stable security definer set search_path = '' as $$
  select s.status = 'submitted'
    and s.template_key in (
      'opening', 'midday', 'closing', 'weekly', 'weekly_pm',
      'monthly_site_assessment', 'quarterly_safety_audit'
    )
    and exists (
      select 1 from public.user_profiles p
      where p.id = p_actor
        and p.role = 'store'
        and p.is_active
        and p.deleted_at is null
        and p.location_id = s.location_id
    );
$$;
revoke all on function checklist_private.store_submission_review(public.checklist_submissions, uuid)
  from public, anon, authenticated;

-- 2. Keep unresolved audit-linked corrective actions accessible to a newly assigned active GM
--    at a.assigned_site (as well as the original owner_id and assigning reviewer assigned_by).
create or replace function public.meeting_actions() returns jsonb
language sql stable security definer set search_path = '' as $$
 select coalesce(jsonb_agg(to_jsonb(a) || jsonb_build_object(
   'leader', a.assigned_by = auth.uid(),
   'owner', p.name,
   'assigner', u.name,
   'location', coalesce(l.name, e.market),
   'kind', coalesce(e.kind, 'monthly_site_assessment'),
   'date', coalesce(e.meeting_date, s.period_date),
   'assigned', coalesce(e.finished_at, a.created_at),
   'today', (now() at time zone coalesce(nullif(l.timezone, ''), 'America/Chicago'))::date,
   'late', (a.completed_at at time zone coalesce(nullif(l.timezone, ''), 'America/Chicago'))::date > a.due_date,
   'history', coalesce((
     select jsonb_agg(jsonb_build_object(
       'by', v.name, 'at', h.occurred, 'operation', h.operation,
       'note', h.note, 'evidence', h.evidence
     ) order by h.id)
     from leadership_private.action_events h
     left join public.user_profiles v on v.id = h.actor
     where h.action_id = a.id
   ), '[]'::jsonb)
 ) order by (a.completed_at is not null or a.disposition is not null), a.due_date, a.id), '[]'::jsonb)
 from leadership_private.actions a
 left join leadership_private.entries e on e.id = a.entry_id
 left join public.checklist_submissions s on s.id = a.source_submission_id
 join public.user_profiles p on p.id = a.owner_id
 left join public.user_profiles u on u.id = a.assigned_by
 left join public.locations l on l.id = a.assigned_site
 where (e.id is not null and leadership_private.action_access(a, e))
    or (e.id is null and a.source_submission_id is not null and (
      auth.uid() in (a.owner_id, a.assigned_by)
      or exists (
        select 1 from public.user_profiles gm
        where gm.id = auth.uid() and gm.role = 'store'
          and gm.is_active and gm.deleted_at is null
          and gm.location_id = a.assigned_site
      )
    ))
$$;

create or replace function public.update_meeting_action(
  p_id uuid, p_op text, p_note text default null, p_evidence text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a leadership_private.actions;
  e leadership_private.entries;
  allowed boolean;
  is_site_gm boolean := false;
begin
  select * into a from leadership_private.actions where id = p_id for update;
  if not found then raise insufficient_privilege; end if;
  if a.entry_id is not null then
    select * into e from leadership_private.entries where id = a.entry_id;
    allowed := leadership_private.action_access(a, e) is true;
  else
    select exists (
      select 1 from public.user_profiles gm
      where gm.id = auth.uid() and gm.role = 'store'
        and gm.is_active and gm.deleted_at is null
        and gm.location_id = a.assigned_site
    ) into is_site_gm;
    allowed := a.source_submission_id is not null and (auth.uid() in (a.owner_id, a.assigned_by) or is_site_gm);
  end if;
  if allowed is not true or p_op is null or not (
    (p_op in ('progress', 'complete') and (a.owner_id = auth.uid() or is_site_gm) and a.completed_at is null and a.disposition is null)
    or (p_op = 'feedback' and a.assigned_by = auth.uid())
    or (p_op in ('excused', 'canceled') and a.assigned_by = auth.uid() and a.disposition is null and a.completed_at is null)
    or (p_op = 'reopen' and a.assigned_by = auth.uid() and (a.completed_at is not null or a.disposition is not null))
  ) is true then raise insufficient_privilege; end if;
  if length(p_note) > 2000 or (p_evidence is not null and (length(p_evidence) > 2048 or p_evidence !~ '^https://[^[:space:]]+$'))
    or (p_op in ('progress', 'feedback') and nullif(trim(p_note), '') is null and p_evidence is null)
  then raise exception 'Check note or HTTPS evidence link'; end if;
  if p_op <> 'feedback' then
    update leadership_private.actions set
      started = p_op = 'progress',
      completed_at = case when p_op = 'complete' then now() end,
      completed_by = case when p_op = 'complete' then auth.uid() end,
      disposition = case when p_op in ('excused', 'canceled') then p_op end
    where id = p_id;
  end if;
  insert into leadership_private.action_events(action_id, actor, operation, note, evidence)
  values (p_id, auth.uid(), p_op, p_note, p_evidence);
end;
$$;
revoke all on function public.meeting_actions(), public.update_meeting_action(uuid, text, text, text) from public, anon;
grant execute on function public.meeting_actions(), public.update_meeting_action(uuid, text, text, text) to authenticated;

-- 3. Patch public.checklist_review_comments so p_action = 'send' saves the comment even when
--    no active store manager is eligible to be notified, returning { sent: true, recipients: N }.
do $patch_comments$
declare
  fn regprocedure := to_regprocedure('public.checklist_review_comments(text,uuid,uuid[],integer,text,uuid,uuid,text,uuid,integer)');
  def text;
begin
  if fn is null then
    fn := to_regprocedure('public.checklist_review_comments(text,uuid,uuid[],integer,text,uuid,uuid,text)');
  end if;
  if fn is null then return; end if;
  def := pg_get_functiondef(fn);
  if position('No active store manager can open this submission' in def) = 0 then return; end if;

  def := regexp_replace(
    def,
    'if\s+not\s+found\s+then\s+raise\s+exception\s+''No active store manager can open this submission\. Comment was not sent\.'';\s*end\s+if;\s*return\s+''true'';',
    'return jsonb_build_object(''sent'', true, ''recipients'', (select count(*) from checklist_private.review_recipients where comment_id = p_comment));',
    'i'
  );
  if position('No active store manager can open this submission' in def) > 0 then
    raise exception 'Could not patch recipient fallback in checklist_review_comments';
  end if;
  execute def;
end $patch_comments$;

notify pgrst, 'reload schema';
commit;
