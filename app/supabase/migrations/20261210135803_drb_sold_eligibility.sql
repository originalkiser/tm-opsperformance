begin;

create table membership_private.drb_sold_eligibility (
  id bigint generated always as identity primary key,
  event_id bigint not null references membership_private.events(id),
  source_sha text not null check (source_sha ~ '^[0-9a-f]{64}$'),
  status text not null check (status in ('eligible','ineligible','review')),
  actor uuid not null,
  observed_at timestamptz not null default now(),
  correction_reason text,
  unique (event_id, source_sha)
);
create index drb_sold_eligibility_latest on membership_private.drb_sold_eligibility (event_id, id desc);
alter table membership_private.drb_sold_eligibility enable row level security;
revoke all on membership_private.drb_sold_eligibility from public, anon, authenticated, service_role;

-- Record a reviewed observation against existing sale identity. Do not write attribution.
create function public.drb_sold_eligibility_review(
  p_source_sha text, p_rows jsonb, p_revision bigint default null,
  p_confirm boolean default false, p_reason text default null
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  last_revision bigint;
  candidates jsonb;
  known_count integer;
  changes_count integer;
  saved_count integer;
begin
  perform 1 from public.user_profiles where id = auth.uid() for share;
  perform 1 from reconciliation_private.reviewers where user_id = auth.uid() for share;
  if reconciliation_private.allowed() is distinct from true then
    raise exception 'Authorized sales reviewer required' using errcode = '42501';
  end if;
  if coalesce(p_source_sha, '') !~ '^[0-9a-f]{64}$' or jsonb_typeof(p_rows) is distinct from 'array'
    or jsonb_array_length(p_rows) > 10000 or octet_length(p_rows::text) > 2000000
    or coalesce(length(p_reason), 0) > 500
  then raise exception 'Invalid Sold Report review' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_array_elements(p_rows) x group by x->>'site', x->>'ticket' having count(*) > 1)
    or exists (select 1 from jsonb_array_elements(p_rows) x where
      coalesce(x->>'site','') !~ '^[0-9]{4}$' or coalesce(x->>'ticket','') !~ '^[0-9]{1,30}$'
      or coalesce(x->>'date','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
      or coalesce(x->>'status','') not in ('eligible','ineligible','review')
      or x - array['site','ticket','date','status'] <> '{}'::jsonb)
  then raise exception 'Invalid or duplicate Sold Report row' using errcode = '22023'; end if;
  perform pg_advisory_xact_lock(761241,1);
  select coalesce(max(id),0) into last_revision from membership_private.drb_sold_eligibility;

  select coalesce(jsonb_agg(jsonb_build_object('event_id', e.id, 'status', r->>'status')) filter (
      where not exists (select 1 from membership_private.drb_sold_eligibility seen
          where seen.event_id = e.id and seen.source_sha = p_source_sha)), '[]'),
    count(*), count(*) filter (where current.status is not null and current.status is distinct from r->>'status'
        and not exists (select 1 from membership_private.drb_sold_eligibility seen
          where seen.event_id = e.id and seen.source_sha = p_source_sha))
  into candidates, known_count, changes_count
  from jsonb_array_elements(p_rows) r
  join membership_private.events e on e.system = 'DRB' and e.ticket = r->>'ticket'
    and e.location_id = membership_private.site('DRB',r->>'site')
  join lateral (select business_date from membership_private.revisions
    where event_id = e.id order by revision desc limit 1) sale on sale.business_date = (r->>'date')::date
  left join lateral (select status from membership_private.drb_sold_eligibility
    where event_id = e.id order by id desc limit 1) current on true;

  if p_confirm is not true then
    return jsonb_build_object('revision',last_revision,'changes',changes_count,
      'new_observations',jsonb_array_length(candidates),'unknown_sales',jsonb_array_length(p_rows)-known_count);
  end if;
  if p_revision is distinct from last_revision
    then raise exception 'Sold data changed. Preview again.' using errcode = '40001'; end if;
  if known_count <> jsonb_array_length(p_rows)
    then raise exception 'Import all source sales before recording eligibility' using errcode = '22023'; end if;
  if changes_count > 0 and nullif(btrim(p_reason),'') is null
    then raise exception 'Reviewed correction reason required' using errcode = '22023'; end if;

  insert into membership_private.drb_sold_eligibility(event_id,source_sha,status,actor,correction_reason)
    select event_id,p_source_sha,status,auth.uid(),nullif(btrim(p_reason),'')
    from jsonb_to_recordset(candidates) as r(event_id bigint,status text);
  get diagnostics saved_count = row_count;
  return jsonb_build_object('saved',saved_count);
end;
$$;

revoke all on function public.drb_sold_eligibility_review(text,jsonb,bigint,boolean,text)
  from public, anon, authenticated, service_role;
grant execute on function public.drb_sold_eligibility_review(text,jsonb,bigint,boolean,text) to authenticated;

commit;
