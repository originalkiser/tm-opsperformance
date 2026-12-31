begin;
set local lock_timeout = '3s';

-- Immutable audit trail of reviewer-imposed Pass -> Fail revisions on submitted
-- Monthly Site Assessments. Original answers, photos, comments, signature and
-- approval history remain preserved.
create table if not exists checklist_private.answer_revisions (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.checklist_submissions(id),
  item_id text not null,
  original_value text not null check (original_value = 'Passed'),
  revised_value text not null check (revised_value = 'Failed'),
  reason text not null check (length(btrim(reason)) between 1 and 500),
  followup_answers jsonb not null default '{}'::jsonb,
  photo_attachment_id uuid references public.checklist_attachments(id),
  reviewer_id uuid not null,
  reviewer_name text not null,
  previous_revision integer not null,
  revised_revision integer not null,
  created_at timestamptz not null default clock_timestamp()
);
create unique index if not exists answer_revisions_submission_item
  on checklist_private.answer_revisions(submission_id, item_id);
create index if not exists answer_revisions_submission_created
  on checklist_private.answer_revisions(submission_id, created_at);
alter table checklist_private.answer_revisions enable row level security;
revoke all on checklist_private.answer_revisions from public, anon, authenticated;

-- Authorized reviewers: active Super Admins (all sites) or Area Managers /
-- Market Admins within their assigned locations/markets.
create or replace function checklist_private.can_revise_monthly_audit(p_location_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.user_profiles p
    join public.locations l on l.id = p_location_id
    where p.id = auth.uid()
      and p.is_active
      and p.deleted_at is null
      and coalesce(auth.jwt()->>'is_anonymous', 'false') = 'false'
      and (
        coalesce(configuration_private.is_super_admin(p.id), false)
        or (p.role = 'area_manager' and exists (
          select 1 from public.manager_locations ml
          where ml.manager_id = p.id and ml.location_id = l.id
        ))
        or (p.role = 'admin' and checklist_private.market_approver(l.market) is true)
      )
  );
$$;
revoke all on function checklist_private.can_revise_monthly_audit(uuid) from public, anon, authenticated;

-- Read revision history and reviewer eligibility for a submitted Monthly Site Assessment.
create or replace function public.monthly_audit_answer_revisions(p_submission uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  s public.checklist_submissions;
  can_revise boolean;
  revs jsonb;
begin
  select * into s from public.checklist_submissions
    where id = p_submission and template_key = 'monthly_site_assessment' and status = 'submitted';
  if not found then
    return jsonb_build_object('can_revise', false, 'revisions', '[]'::jsonb);
  end if;
  can_revise := checklist_private.can_revise_monthly_audit(s.location_id)
    and coalesce(s.audit_approval->>'status', 'approved') in ('pending', 'approved');
  if not can_revise and checklist_private.actor_allowed(s, auth.uid(), null, false) is not true then
    raise insufficient_privilege;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'item_id', r.item_id,
    'original_value', r.original_value,
    'revised_value', r.revised_value,
    'reason', r.reason,
    'followup_answers', r.followup_answers,
    'photo_attachment_id', r.photo_attachment_id,
    'reviewer_id', r.reviewer_id,
    'reviewer_name', r.reviewer_name,
    'previous_revision', r.previous_revision,
    'revised_revision', r.revised_revision,
    'created_at', r.created_at
  ) order by r.created_at, r.id), '[]'::jsonb)
  into revs
  from checklist_private.answer_revisions r
  where r.submission_id = s.id;
  return jsonb_build_object('can_revise', can_revise, 'revisions', revs);
end;
$$;
revoke all on function public.monthly_audit_answer_revisions(uuid) from public, anon, authenticated;
grant execute on function public.monthly_audit_answer_revisions(uuid) to authenticated;

-- Prevent any subsequent GM correction from reversing a reviewer-imposed Failed response.
create or replace function checklist_private.protect_reviewer_revisions() returns trigger
language plpgsql set search_path = '' as $$
declare
  locked_item text;
begin
  select r.item_id into locked_item
  from checklist_private.answer_revisions r
  where r.submission_id = case when tg_table_name = 'working_copies' then new.submission_id else new.id end
    and coalesce(new.answers->r.item_id->>'value', '') <> 'Failed'
  limit 1;
  if found then
    raise exception 'Reviewer-revised audit item (%) cannot be changed back from Failed.', locked_item
      using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function checklist_private.protect_reviewer_revisions() from public, anon, authenticated;

drop trigger if exists protect_reviewer_revisions_submissions on public.checklist_submissions;
create trigger protect_reviewer_revisions_submissions
  before update of answers on public.checklist_submissions
  for each row execute function checklist_private.protect_reviewer_revisions();

drop trigger if exists protect_reviewer_revisions_working_copies on checklist_private.working_copies;
create trigger protect_reviewer_revisions_working_copies
  before update of answers on checklist_private.working_copies
  for each row execute function checklist_private.protect_reviewer_revisions();

-- Change a single Passed item to Failed on a pending or approved Monthly Site Assessment.
-- Preserves original submission history, photos, comments, signature, and existing approval status.
create or replace function public.revise_monthly_audit_answer(
  p_id uuid,
  p_revision integer,
  p_item_id text,
  p_reason text,
  p_followup_answers jsonb default '{}'::jsonb,
  p_photo_object_path text default null
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  s public.checklist_submissions;
  reviewer public.user_profiles;
  market_name text;
  target_item jsonb;
  followup_item jsonb;
  followup_val text;
  merged_answers jsonb;
  old_approval jsonb;
  old_revision integer;
  ts timestamptz := clock_timestamp();
  photo_id uuid := null;
  rev checklist_private.answer_revisions;
  comment_id uuid := gen_random_uuid();
  comment_body text;
begin
  select * into reviewer from public.user_profiles
    where id = auth.uid() and is_active and deleted_at is null;
  if not found then raise insufficient_privilege; end if;

  select * into s from public.checklist_submissions
    where id = p_id and status = 'submitted' and template_key = 'monthly_site_assessment'
    for update;
  if not found then raise insufficient_privilege; end if;

  if checklist_private.can_revise_monthly_audit(s.location_id) is not true then
    raise insufficient_privilege;
  end if;

  if s.revision is distinct from p_revision then
    raise exception 'Reopen the audit to review its current revision before revising a response.';
  end if;

  if coalesce(s.audit_approval->>'status', 'approved') not in ('pending', 'approved') then
    raise exception 'Only pending or approved Monthly Site Assessments can be revised.';
  end if;

  if nullif(btrim(p_reason), '') is null or length(p_reason) > 500 then
    raise exception 'Enter a reason of up to 500 characters.' using errcode = '22023';
  end if;

  select item into target_item
  from jsonb_array_elements(s.template_snapshot->'definition') item
  where item->>'id' = p_item_id;
  if not found or not (coalesce(target_item->'options', '[]'::jsonb) ? 'Failed') then
    raise exception 'Select a valid pass/fail audit question.' using errcode = '22023';
  end if;

  if coalesce(s.answers->p_item_id->>'value', '') <> 'Passed' then
    raise exception 'Only a Passed response can be changed to Failed.' using errcode = '22023';
  end if;

  if exists (
    select 1 from checklist_private.answer_revisions
    where submission_id = s.id and item_id = p_item_id
  ) then
    raise exception 'This item was already revised to Failed.' using errcode = '22023';
  end if;

  -- Snapshot the prior revision in submission history before mutating answers.
  perform checklist_private.record_version(s, s.created_by, s.created_by_guest, checklist_private.evidence_ids(s));

  merged_answers := jsonb_set(
    s.answers,
    array[p_item_id],
    coalesce(s.answers->p_item_id, '{}'::jsonb) || jsonb_build_object('value', 'Failed'),
    true
  );

  -- Validate and apply any follow-up questions activated by changing this item to Failed.
  for followup_item in
    select item from jsonb_array_elements(s.template_snapshot->'definition') item
    where item#>>'{condition,item_id}' = p_item_id
      and item#>>'{condition,value}' = 'Failed'
  loop
    followup_val := nullif(btrim(coalesce(p_followup_answers->(followup_item->>'id')->>'value', '')), '');
    if coalesce((followup_item->>'required')::boolean, true) and followup_val is null then
      raise exception 'Complete the required follow-up detail: %', coalesce(followup_item->>'text', followup_item->>'id')
        using errcode = '22023';
    end if;
    if followup_val is not null then
      merged_answers := jsonb_set(
        merged_answers,
        array[followup_item->>'id'],
        coalesce(merged_answers->(followup_item->>'id'), '{}'::jsonb) || jsonb_build_object('value', followup_val),
        true
      );
    end if;
  end loop;

  -- Optional supporting photo already uploaded to manager-checklist-evidence by the reviewer.
  if nullif(btrim(coalesce(p_photo_object_path, '')), '') is not null then
    if not exists (
      select 1 from storage.objects o
      where o.bucket_id = 'manager-checklist-evidence' and o.name = p_photo_object_path
    ) then
      raise exception 'Supporting photo upload could not be verified.' using errcode = '22023';
    end if;
    insert into public.checklist_attachments(submission_id, item_id, kind, object_path, created_by)
      values (s.id, p_item_id, 'photo', p_photo_object_path, reviewer.id)
      returning id into photo_id;
  end if;

  old_approval := s.audit_approval;
  old_revision := s.revision;

  -- Update answers and increment revision, then immediately preserve existing approval status.
  update public.checklist_submissions
    set answers = merged_answers, revision = s.revision + 1, updated_at = ts
    where id = s.id
    returning * into s;

  if old_approval is distinct from s.audit_approval then
    update public.checklist_submissions
      set audit_approval = old_approval
      where id = s.id
      returning * into s;
  end if;

  -- Record the revised version in submission history.
  perform checklist_private.record_version(s, reviewer.id, null, checklist_private.evidence_ids(s));

  insert into checklist_private.answer_revisions (
    submission_id, item_id, original_value, revised_value, reason,
    followup_answers, photo_attachment_id, reviewer_id, reviewer_name,
    previous_revision, revised_revision, created_at
  ) values (
    s.id, p_item_id, 'Passed', 'Failed', btrim(p_reason),
    coalesce(p_followup_answers, '{}'::jsonb), photo_id, reviewer.id,
    coalesce(nullif(btrim(reviewer.name), ''), 'Reviewer'),
    old_revision, s.revision, ts
  ) returning * into rev;

  select market into market_name from public.locations where id = s.location_id;
  insert into public.edit_audit_log(table_name, location_id, period, changed_by, changed_by_name, summary, old_values, new_values)
    values (
      'checklist_submissions', s.location_id, s.period_date, reviewer.id, reviewer.name,
      'Monthly Site Assessment response revised from Passed to Failed',
      jsonb_build_object('item_id', p_item_id, 'value', 'Passed', 'revision', old_revision),
      jsonb_build_object(
        'id', s.id, 'item_id', p_item_id, 'value', 'Failed', 'reason', btrim(p_reason),
        'photo_attachment_id', photo_id, 'revision', s.revision, 'market', market_name,
        'audit_approval', s.audit_approval
      )
    );

  -- Notify active store managers at this location through the existing review-comment inbox.
  comment_body := left('Response revised from Passed to Failed by ' ||
    coalesce(nullif(btrim(reviewer.name), ''), 'Reviewer') || '. Reason: ' || btrim(p_reason), 1000);
  insert into checklist_private.review_comments (
    id, submission_id, revision, item_id, photo_id, question, author_id, author_name, body, sent_at
  ) values (
    comment_id, s.id, s.revision, p_item_id, photo_id,
    coalesce(target_item->>'text', p_item_id), reviewer.id,
    coalesce(nullif(btrim(reviewer.name), ''), 'Reviewer'), comment_body, ts
  );
  insert into checklist_private.review_recipients(comment_id, recipient)
    select comment_id, p.id
    from public.user_profiles p
    where p.location_id = s.location_id
      and p.role = 'store'
      and p.is_active
      and p.deleted_at is null
      and checklist_private.actor_allowed(s, p.id, null, false);

  return jsonb_build_object(
    'row', to_jsonb(s),
    'revision_record', to_jsonb(rev)
  );
end;
$$;
revoke all on function public.revise_monthly_audit_answer(uuid,integer,text,text,jsonb,text) from public, anon, authenticated;
grant execute on function public.revise_monthly_audit_answer(uuid,integer,text,text,jsonb,text) to authenticated;

notify pgrst, 'reload schema';
commit;
