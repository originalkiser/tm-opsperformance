-- Additive per-response evidence rules for Monthly Site Assessments and
-- Quarterly Safety Audits. Daily and weekly checklists and historical
-- snapshots are unchanged.
begin;
set local lock_timeout = '3s';

-- Validate optional per-response evidence map on audit questions.
-- Allowed keys: Passed, Failed, N/A.
-- Allowed values: none, photo, note, photo_or_note, photo_and_note.
create or replace function checklist_private.validate_response_evidence_map(p_map jsonb) returns void
language plpgsql immutable set search_path = '' as $$
declare
  k text;
  v text;
begin
  if p_map is null then return; end if;
  if jsonb_typeof(p_map) is distinct from 'object' then
    raise exception 'Invalid response_evidence configuration.' using errcode = '22023';
  end if;
  for k, v in select key, value from jsonb_each_text(p_map) loop
    if k not in ('Passed', 'Failed', 'N/A') then
      raise exception 'Invalid response_evidence key: %', k using errcode = '22023';
    end if;
    if v not in ('none', 'photo', 'note', 'photo_or_note', 'photo_and_note') then
      raise exception 'Invalid response_evidence rule for %: %', k, v using errcode = '22023';
    end if;
  end loop;
end;
$$;
revoke all on function checklist_private.validate_response_evidence_map(jsonb) from public, anon, authenticated;

-- Enforce per-response evidence rules on submit for Monthly Site Assessments
-- and Quarterly Safety Audits while preserving legacy rules when unset and
-- leaving daily/weekly checklists unchanged.
create or replace function checklist_private.validate_answers_before_photo_counts(
  s public.checklist_submissions,
  p_answers jsonb,
  p_name text,
  p_submit boolean,
  p_work uuid default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  i jsonb;
  a jsonb;
  ids uuid[];
  operational boolean := s.template_key in ('opening', 'midday', 'closing', 'weekly', 'weekly_pm');
  management_audit boolean := s.template_key in ('monthly_site_assessment', 'quarterly_safety_audit');
  rule text;
  photo_count integer;
  required_photos integer;
  has_note boolean;
begin
  if jsonb_typeof(p_answers) is distinct from 'object' or octet_length(p_answers::text) > 200000 or p_name is null or length(p_name) > 200 then
    raise exception 'Invalid checklist answers or name';
  end if;
  if exists(select 1 from jsonb_object_keys(p_answers) k where not exists(select 1 from jsonb_array_elements(s.template_snapshot->'definition') e where e->>'id' = k)) then
    raise exception 'Unknown answer item';
  end if;
  ids := checklist_private.evidence_ids(s, p_work);
  if p_submit and (select enforced from checklist_private.photo_rollout where singleton) and checklist_private.qr_template_allowed(s.template_key) and exists(
    select 1 from public.checklist_attachments e where e.id = any(ids) and e.kind = 'photo' and not exists(
      select 1 from checklist_private.photo_fingerprints f where f.attachment_id = e.id and (f.legacy or f.state = 'verified')
    )
  ) then
    raise exception 'Server photo verification required';
  end if;

  for i in select * from jsonb_array_elements(s.template_snapshot->'definition') loop
    a := p_answers->(i->>'id');
    if i ? 'condition' and (p_answers->(i->'condition'->>'item_id')->>'value') is distinct from (i->'condition'->>'value') then continue; end if;
    if a is not null and (jsonb_typeof(a) <> 'object' or length(coalesce(a->>'explanation', '')) > 4000 or
      (i->>'type' = 'text' and (jsonb_typeof(a->'value') is distinct from 'string' or length(a->>'value') > 4000)) or
      (coalesce(a->>'value', '') <> '' and not (i->>'type' = 'text' or (i->'options') ? (a->>'value') or (coalesce((i->>'na_allowed')::boolean, false) and a->>'value' = 'N/A')))) then
      raise exception 'Invalid answer: %', i->>'id';
    end if;

    if p_submit then
      if (i->>'type' is distinct from 'text' or coalesce((i->>'required')::boolean, true) or (operational and i ? 'condition')) and (a is null or btrim(coalesce(a->>'value', '')) = '') then
        raise exception 'Required response: %', i->>'text';
      end if;

      if s.template_key is distinct from 'weekly_pm' and coalesce((i->>'signature_required')::boolean, false) and not exists(
        select 1 from public.checklist_attachments e join storage.objects o on o.bucket_id = 'manager-checklist-evidence' and o.name = e.object_path
        where e.id = any(ids) and e.kind = 'signature' and e.item_id = i->>'id'
      ) then
        raise exception 'Item signature required: %', i->>'text';
      end if;

      rule := case when management_audit and jsonb_typeof(i->'response_evidence') = 'object' and (i->'response_evidence') ? (a->>'value')
        then i->'response_evidence'->>(a->>'value') else null end;

      if rule is not null then
        perform checklist_private.validate_response_evidence_map(i->'response_evidence');
        has_note := btrim(coalesce(a->>'explanation', '')) <> '';
        select count(distinct e.id) into photo_count
        from public.checklist_attachments e
        join storage.objects o on o.bucket_id = 'manager-checklist-evidence' and o.name = e.object_path
        where e.id = any(ids) and e.kind = 'photo' and e.item_id = i->>'id';
        required_photos := greatest(1, coalesce((i->>'photo_min_count')::integer, case when coalesce((i->>'photo_required')::boolean, false) then 1 else 0 end));

        if rule = 'photo' and photo_count < required_photos then
          raise exception 'Photo required: %', i->>'text';
        elsif rule = 'note' and not has_note then
          raise exception 'Explanation required: %', i->>'text';
        elsif rule = 'photo_or_note' and photo_count < required_photos and not has_note then
          raise exception 'Photo or note required: %', i->>'text';
        elsif rule = 'photo_and_note' then
          if not has_note then raise exception 'Explanation required: %', i->>'text'; end if;
          if photo_count < required_photos then raise exception 'Photo required: %', i->>'text'; end if;
        end if;
      else
        if (not operational or a->>'value' is distinct from 'N/A' and not exists (
          select 1 from jsonb_array_elements(s.template_snapshot->'definition') child
          where child->>'type' = 'text' and child->'condition'->>'item_id' = i->>'id'
            and child->'condition'->>'value' = a->>'value'
        )) and ((i->'failure_values') ? (a->>'value') or
          case when a->>'value' = 'N/A' then not management_audit
               else coalesce((i->>'explanation_required')::boolean, false) end) and btrim(coalesce(a->>'explanation', '')) = '' then
          raise exception 'Explanation required: %', i->>'text';
        end if;
        if (coalesce((i->>'photo_required')::boolean, false) or (coalesce((i->>'photo_on_failure')::boolean, false) and (i->'failure_values') ? (a->>'value'))) and not exists(
          select 1 from public.checklist_attachments e join storage.objects o on o.bucket_id = 'manager-checklist-evidence' and o.name = e.object_path
          where e.id = any(ids) and e.kind = 'photo' and e.item_id = i->>'id'
        ) then
          raise exception 'Photo required: %', i->>'text';
        end if;
      end if;
    end if;
  end loop;

  if p_submit then
    if btrim(p_name) = '' then raise exception 'Full name required'; end if;
    if not exists(
      select 1 from public.checklist_attachments e join storage.objects o on o.bucket_id = 'manager-checklist-evidence' and o.name = e.object_path
      where e.id = any(ids) and e.kind = 'signature' and e.item_id is null and (p_work is null or e.working_copy_id = p_work)
    ) then
      raise exception 'A new drawn final signature is required';
    end if;
  end if;
end;
$$;

-- Enforce Failed photo requirement when an authorized reviewer changes Passed -> Failed.
-- The mandatory reviewer reason satisfies note / photo_or_note requirements, but a newly
-- required photo (photo / photo_and_note) must be supplied by the reviewer.
create or replace function checklist_private.require_reviewer_revision_photo() returns trigger
language plpgsql set search_path = '' as $$
declare
  s public.checklist_submissions;
  target_item jsonb;
  failed_rule text;
begin
  select * into s from public.checklist_submissions where id = new.submission_id;
  select item into target_item
  from jsonb_array_elements(s.template_snapshot->'definition') item
  where item->>'id' = new.item_id;
  failed_rule := case when jsonb_typeof(target_item->'response_evidence') = 'object'
    then target_item->'response_evidence'->>'Failed' else null end;
  if failed_rule in ('photo', 'photo_and_note') and new.photo_attachment_id is null then
    raise exception 'A supporting photo is required when changing this item to Failed.'
      using errcode = '22023';
  end if;
  return new;
end;
$$;
revoke all on function checklist_private.require_reviewer_revision_photo() from public, anon, authenticated;

drop trigger if exists require_reviewer_revision_photo on checklist_private.answer_revisions;
create trigger require_reviewer_revision_photo
  before insert on checklist_private.answer_revisions
  for each row execute function checklist_private.require_reviewer_revision_photo();

-- Allow the server-side template editor (configuration_private.validate_template) to accept,
-- validate, save and publish optional response_evidence rules on Monthly Site Assessments
-- and Quarterly Safety Audits while keeping daily/weekly checklists unchanged.
do $patch_editor$
declare
  fn regprocedure := to_regprocedure('configuration_private.validate_template(text,jsonb,boolean,integer)');
  def text;
begin
  if fn is null then return; end if;
  def := pg_get_functiondef(fn);
  if position('response_evidence' in def) > 0 then return; end if;

  def := replace(
    def,
    $old$'photo_min_count','na_allowed']$old$,
    $new$'photo_min_count','na_allowed','response_evidence']$new$
  );
  def := replace(
    def,
    $old$+case when operational and i ? 'condition' and i->>'type'='text' then 1 else 0 end)$old$,
    $new$+case when operational and i ? 'condition' and i->>'type'='text' then 1 else 0 end+case when not operational and i ? 'response_evidence' and i->>'type'<>'text' then 1 else 0 end)$new$
  );
  def := replace(
    def,
    $old$or (i->>'type'='text' and i->'na_allowed'<>'false'::jsonb)$old$,
    $new$or (i->>'type'='text' and i->'na_allowed'<>'false'::jsonb) then raise exception 'Invalid question text or flags'; end if;
  if i ? 'response_evidence' then
    if operational or i->>'type'='text' then raise exception 'Per-response evidence rules apply only to management audit choice questions'; end if;
    perform checklist_private.validate_response_evidence_map(i->'response_evidence');
  end if;
  if false$new$
  );

  if position('validate_response_evidence_map' in def) = 0 then
    raise exception 'Review configuration_private.validate_template before adding response_evidence support';
  end if;
  execute def;
end $patch_editor$;

notify pgrst, 'reload schema';
commit;
