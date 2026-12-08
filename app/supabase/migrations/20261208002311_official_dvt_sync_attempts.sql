begin;

create table dvt_private.sync_attempts (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  source_at timestamptz,
  phase text not null check (phase in ('retrieval', 'validation', 'publication')),
  outcome text check (outcome in ('failed', 'unchanged', 'validated', 'published')),
  snapshot_id uuid references dvt_private.snapshots(id)
);
alter table dvt_private.sync_attempts enable row level security;
create index on dvt_private.sync_attempts (started_at desc);

create function dvt_private.sync_attempt(p_action text, p_request jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  attempt_id uuid;
  snapshot_id_arg uuid := (p_request->>'snapshot')::uuid;
  phase_arg text := p_request->>'phase';
  outcome_arg text := p_request->>'outcome';
begin
  if not coalesce(configuration_private.is_super_admin(actor_id), false) then
    raise exception 'Super Admin access is required' using errcode = '42501';
  end if;

  if p_action = 'status' then
    return jsonb_build_object(
      'newest_source_at', (select max(source_at) from dvt_private.snapshots where status = 'published'),
      'active', (select jsonb_build_object('source_at', s.source_at, 'published_at', h.occurred_at,
        'review_first_day', f.first_day, 'review_last_day', f.last_day)
        from dvt_private.publication_history h
        join dvt_private.snapshots s on s.id = h.snapshot_id
        left join dvt_private.review_feeds f on f.snapshot_id = s.id
        order by h.id desc limit 1),
      'attempts', coalesce((select jsonb_agg(to_jsonb(a) order by a.started_at desc) from (
        select id, started_at, finished_at, source_at, phase, outcome
        from dvt_private.sync_attempts order by started_at desc limit 12
      ) a), '[]'::jsonb));
  end if;

  if p_action = 'start' and phase_arg in ('validation', 'publication') then
    insert into dvt_private.sync_attempts (actor, phase, source_at)
      values (actor_id, phase_arg, (p_request->>'source_at')::timestamptz)
      returning id into attempt_id;
  elsif p_action = 'retrieval' and outcome_arg in ('failed', 'unchanged') then
    if outcome_arg = 'unchanged' and not exists (
      select 1 from dvt_private.snapshots where status = 'published'
        and source_at >= (p_request->>'source_at')::timestamptz
    ) then raise exception 'This source timestamp is newer than the latest publication or is missing'; end if;
    insert into dvt_private.sync_attempts (actor, phase, source_at, finished_at, outcome)
      values (actor_id, 'retrieval', (p_request->>'source_at')::timestamptz, clock_timestamp(), outcome_arg)
      returning id into attempt_id;
  elsif p_action = 'finish' then
    update dvt_private.sync_attempts a
      set finished_at = clock_timestamp(), outcome = outcome_arg, snapshot_id = snapshot_id_arg
      where a.id = (p_request->>'id')::uuid and a.actor = actor_id and a.finished_at is null
        and ((outcome_arg = 'failed' and snapshot_id_arg is null)
          or exists (select 1 from dvt_private.snapshots s
            where s.id = snapshot_id_arg and (
              (a.phase = 'validation' and outcome_arg = 'validated' and s.actor = actor_id and s.status = 'staged')
              or (a.phase = 'validation' and outcome_arg = 'unchanged' and s.status = 'published')
              or (a.phase = 'publication' and outcome_arg = 'published' and s.status = 'published' and s.actor = actor_id)
            )))
      returning a.id into attempt_id;
    if attempt_id is null then
      select a.id into attempt_id from dvt_private.sync_attempts a
        where a.id = (p_request->>'id')::uuid and a.actor = actor_id
          and a.outcome = outcome_arg and a.snapshot_id is not distinct from snapshot_id_arg;
    end if;
  end if;

  if attempt_id is null then raise exception 'Invalid DVT synchronization attempt'; end if;
  return jsonb_build_object('id', attempt_id);
end;
$$;

create function public.official_dvt_sync_attempt(p_action text, p_request jsonb default '{}'::jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select dvt_private.sync_attempt(p_action, p_request);
$$;

revoke all on function dvt_private.sync_attempt(text,jsonb),
  public.official_dvt_sync_attempt(text,jsonb) from public, anon, authenticated;
grant execute on function dvt_private.sync_attempt(text,jsonb),
  public.official_dvt_sync_attempt(text,jsonb) to authenticated;

create function dvt_private.require_snapshot_reviews()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from dvt_private.review_feeds where snapshot_id = new.id) then
    raise exception 'Validate the workbook review feed before publishing this snapshot';
  end if;
  return new;
end;
$$;
revoke all on function dvt_private.require_snapshot_reviews() from public, anon, authenticated;

create trigger require_snapshot_reviews before update of status on dvt_private.snapshots
  for each row when (new.status = 'published' and old.status is distinct from new.status)
  execute function dvt_private.require_snapshot_reviews();

commit;
