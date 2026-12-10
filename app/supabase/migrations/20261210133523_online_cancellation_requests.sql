begin;

create schema online_cancellation_private;
revoke all on schema online_cancellation_private from public, anon, authenticated;

create table online_cancellation_private.imports (
  id bigint generated always as identity primary key,
  imported_at timestamptz not null default now(),
  actor uuid not null,
  source_sha text not null check (source_sha ~ '^[0-9a-f]{64}$'),
  start_date date not null,
  end_date date not null check (end_date - start_date between 0 and 92),
  correction_reason text,
  row_count integer not null check (row_count >= 0),
  unique (source_sha, start_date, end_date)
);

create table public.online_cancellation_requests (
  ticket_id text primary key check (ticket_id ~ '^[0-9]{1,40}$'),
  location_id uuid not null references public.locations(id),
  membership_start_date date,
  cancellation_request_date date not null,
  days_as_member integer check (days_as_member between 0 and 999999),
  cancellation_reason text not null check (length(cancellation_reason) <= 500),
  normalized_reason text generated always as (
    case lower(btrim(cancellation_reason))
      when 'usage' then 'Usage' when 'moved' then 'Moved' when 'cost' then 'Cost'
      when 'service' then 'Service' when 'service experience' then 'Service'
      when 'other' then 'Other' when 'no real reason' then 'Other'
    end
  ) stored,
  member_comments text not null check (length(member_comments) <= 10000),
  import_id bigint not null references online_cancellation_private.imports(id),
  check (membership_start_date <= cancellation_request_date),
  check (days_as_member = cancellation_request_date - membership_start_date)
);
create index online_cancellation_location_date_idx
  on public.online_cancellation_requests (location_id, cancellation_request_date);

create table online_cancellation_private.revisions (
  import_id bigint not null references online_cancellation_private.imports(id),
  ticket_id text not null,
  previous_record jsonb not null,
  primary key (import_id, ticket_id)
);

alter table online_cancellation_private.imports enable row level security;
alter table online_cancellation_private.revisions enable row level security;
alter table public.online_cancellation_requests enable row level security;
revoke all on public.online_cancellation_requests from public, anon, authenticated;
grant select on public.online_cancellation_requests to authenticated;

-- Market assignments operate on existing accounts. Keep an expired assignee scoped
-- so ending an assignment cannot turn market access into company-wide access.
create function online_cancellation_private.global_admin(p_actor uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_profiles p
    where p.id = p_actor and p.role = 'admin' and p.is_active and p.deleted_at is null
      and (configuration_private.is_super_admin(p.id) or not exists (
        select 1 from am_compliance_private.assignments a where a.account_id = p.id
      ))
  )
$$;
revoke all on function online_cancellation_private.global_admin(uuid) from public, anon, authenticated;

create function online_cancellation_private.can_read(p_location uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_profiles p
    join public.locations l on l.id = p_location
    where p.id = (select auth.uid()) and p.is_active and p.deleted_at is null
      and (online_cancellation_private.global_admin(p.id)
        or (p.role in ('admin','store','area_manager') and exists (
          select 1 from am_compliance_private.assignments a
          where a.account_id = p.id and a.market = l.market and l.exclude_from_reporting is not true
            and a.starts_on <= (now() at time zone a.timezone)::date
            and (a.ends_before is null or a.ends_before > (now() at time zone a.timezone)::date)
        ))
        or (p.role = 'store' and p.location_id = p_location))
  )
$$;
revoke all on function online_cancellation_private.can_read(uuid) from public, anon, authenticated;
grant execute on function online_cancellation_private.can_read(uuid) to authenticated;

create policy online_cancellation_scoped_read on public.online_cancellation_requests
  for select to authenticated
  using (online_cancellation_private.can_read(location_id));

create table public.online_cancellation_coverage (
  location_id uuid not null references public.locations(id),
  business_date date not null,
  primary key (location_id, business_date)
);
alter table public.online_cancellation_coverage enable row level security;
revoke all on public.online_cancellation_coverage from public, anon, authenticated;
grant select on public.online_cancellation_coverage to authenticated;
create policy online_cancellation_coverage_read on public.online_cancellation_coverage
  for select to authenticated using (online_cancellation_private.can_read(location_id));

create function public.online_cancellation_access()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'can_import', online_cancellation_private.global_admin(auth.uid()),
    'locations', coalesce((
      select jsonb_agg(jsonb_build_object('id', l.id, 'name', l.name, 'market', l.market) order by l.site_code) from public.locations l
      where l.exclude_from_reporting is not true and online_cancellation_private.can_read(l.id)
    ), '[]'::jsonb)
  )
$$;
revoke all on function public.online_cancellation_access() from public, anon, authenticated;
grant execute on function public.online_cancellation_access() to authenticated;

create function public.online_cancellation_import(
  p_start date, p_end date, p_site_codes text[], p_rows jsonb,
  p_expected_revision bigint default null, p_correction_reason text default null,
  p_confirm_coverage boolean default false
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  receipt_id bigint;
  latest_revision bigint;
  fingerprint text;
  source_rows jsonb;
  changes_count integer;
  changes jsonb;
begin
  if not exists (select 1 from public.user_profiles
    where id = actor_id and role = 'admin' and is_active and deleted_at is null for share)
  then raise exception 'Active Admin access required' using errcode = '42501'; end if;
  if not online_cancellation_private.global_admin(actor_id) then
    raise exception 'Company-wide cancellation import access required' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(827321470);
  select coalesce(max(id), 0) into latest_revision from online_cancellation_private.imports;
  if p_rows is null then
    return jsonb_build_object('revision', latest_revision, 'history', coalesce((
      select jsonb_agg(to_jsonb(receipt) order by receipt.id desc) from (
        select id, imported_at, start_date, end_date, row_count
        from online_cancellation_private.imports order by id desc limit 50
      ) receipt
    ), '[]'::jsonb));
  end if;
  if p_start is null or p_end is null or p_end - p_start not between 0 and 92
    or coalesce(cardinality(p_site_codes), 0) not between 1 and 60
    or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 10000
    or octet_length(p_rows::text) > 10000000
  then raise exception 'Invalid cancellation import scope' using errcode = '22023'; end if;
  if exists (
    select 1 from unnest(p_site_codes) code
    where code is null or code !~ '^[0-9]{4}$' or (select count(*) from public.locations l
      where split_part(l.site_code, '-', 1) = code and l.exclude_from_reporting is not true) <> 1
  ) then raise exception 'Unresolved or ambiguous cancellation location' using errcode = '22023'; end if;

  begin
    select coalesce(jsonb_agg(to_jsonb(normalized) order by normalized.ticket_id), '[]') into source_rows
    from (
      select r.ticket_id, l.id as location_id, r.membership_start_date, r.cancellation_request_date,
        r.days_as_member, r.cancellation_reason, r.member_comments
      from jsonb_to_recordset(p_rows) r(ticket_id text, site_code text, membership_start_date date,
        cancellation_request_date date, days_as_member integer, cancellation_reason text, member_comments text)
      join public.locations l on split_part(l.site_code, '-', 1) = r.site_code and l.exclude_from_reporting is not true
      where r.site_code = any(p_site_codes)
        and r.ticket_id ~ '^[0-9]{1,40}$' and r.cancellation_request_date between p_start and p_end
        and (r.membership_start_date is null or r.membership_start_date <= r.cancellation_request_date)
        and (r.days_as_member is null or r.days_as_member between 0 and 999999)
        and (r.membership_start_date is null or r.days_as_member is null
          or r.days_as_member = r.cancellation_request_date - r.membership_start_date)
        and length(r.cancellation_reason) <= 500 and length(r.member_comments) <= 10000
    ) normalized;
  exception when data_exception then
    raise exception 'Invalid cancellation row value' using errcode = '22023';
  end;
  if jsonb_array_length(source_rows) <> jsonb_array_length(p_rows) or exists (
    select 1 from jsonb_array_elements(source_rows) r group by r->>'ticket_id' having count(*) > 1
  ) then raise exception 'Out-of-scope, malformed or duplicate cancellation record' using errcode = '22023'; end if;
  select count(*), coalesce(jsonb_agg(jsonb_build_object(
    'ticket', old.ticket_id, 'prior_reason', old.cancellation_reason, 'next_reason', r->>'cancellation_reason',
    'prior_date', old.cancellation_request_date, 'next_date', r->>'cancellation_request_date',
    'prior_location', (select l.name from public.locations l where l.id = old.location_id),
    'next_location', (select l.name from public.locations l where l.id = (r->>'location_id')::uuid),
    'prior_start', old.membership_start_date, 'next_start', r->>'membership_start_date',
    'prior_tenure', old.days_as_member, 'next_tenure', r->>'days_as_member',
    'comments_changed', old.member_comments is distinct from r->>'member_comments'
  ) order by old.ticket_id), '[]') into changes_count, changes from jsonb_array_elements(source_rows) r
    join public.online_cancellation_requests old on old.ticket_id = r->>'ticket_id'
    where (to_jsonb(old) - 'normalized_reason' - 'import_id') is distinct from r;

  fingerprint := encode(sha256(convert_to(jsonb_build_array(source_rows,
    array(select distinct code from unnest(p_site_codes) code order by code))::text, 'UTF8')), 'hex');
  select id into receipt_id from online_cancellation_private.imports
    where source_sha = fingerprint and start_date = p_start and end_date = p_end;
  if p_confirm_coverage is not true or receipt_id is not null then
    return jsonb_build_object('revision', latest_revision, 'rows', jsonb_array_length(source_rows),
      'corrections', changes_count, 'changes', changes, 'duplicate', receipt_id is not null, 'saved', false);
  end if;
  if p_expected_revision is distinct from latest_revision
  then raise exception 'Import history changed. Preview again.' using errcode = '40001'; end if;
  if changes_count > 0 and coalesce(length(btrim(p_correction_reason)),0) not between 1 and 500
  then raise exception 'Reviewed correction reason required' using errcode = '22023'; end if;

  insert into online_cancellation_private.imports(actor, source_sha, start_date, end_date, correction_reason, row_count)
    values (actor_id, fingerprint, p_start, p_end, case when changes_count > 0 then btrim(p_correction_reason) end,
      jsonb_array_length(source_rows)) returning id into receipt_id;
  insert into online_cancellation_private.revisions
    select receipt_id, old.ticket_id, to_jsonb(old) from jsonb_array_elements(source_rows) r
      join public.online_cancellation_requests old on old.ticket_id = r->>'ticket_id'
      where (to_jsonb(old) - 'normalized_reason' - 'import_id') is distinct from r;
  insert into public.online_cancellation_requests as current (
    ticket_id, location_id, membership_start_date, cancellation_request_date, days_as_member,
    cancellation_reason, member_comments, import_id
  )
  select r.*, receipt_id from jsonb_to_recordset(source_rows) r(
    ticket_id text, location_id uuid, membership_start_date date, cancellation_request_date date,
    days_as_member integer, cancellation_reason text, member_comments text
  )
  on conflict (ticket_id) do update set
    location_id = excluded.location_id, membership_start_date = excluded.membership_start_date,
    cancellation_request_date = excluded.cancellation_request_date, days_as_member = excluded.days_as_member,
    cancellation_reason = excluded.cancellation_reason, member_comments = excluded.member_comments, import_id = excluded.import_id
  where exists (select 1 from online_cancellation_private.revisions a
    where a.import_id = receipt_id and a.ticket_id = current.ticket_id);
  insert into public.online_cancellation_coverage(location_id, business_date)
    select l.id, p_start + offsets.n from public.locations l
    cross join generate_series(0, p_end - p_start) offsets(n)
    where split_part(l.site_code, '-', 1) = any(p_site_codes) and l.exclude_from_reporting is not true
    on conflict do nothing;
  return jsonb_build_object('saved', true, 'revision', receipt_id,
    'rows', jsonb_array_length(source_rows), 'corrections', changes_count);
end;
$$;
revoke all on function public.online_cancellation_import(date,date,text[],jsonb,bigint,text,boolean)
  from public, anon, authenticated;
grant execute on function public.online_cancellation_import(date,date,text[],jsonb,bigint,text,boolean)
  to authenticated;

commit;
