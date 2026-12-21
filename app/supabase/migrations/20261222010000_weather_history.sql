begin;
set local lock_timeout='3s';
-- Only public meteorological observations. No business data, profiles or credentials.
create table public.weather_history (
  source text not null check(source in ('stations-v1','mrms-v1')),
  bucket timestamptz not null,
  readings jsonb,
  retry_at timestamptz not null,
  updated_at timestamptz,
  claimed_at timestamptz not null default now(),
  primary key(source,bucket),
  check (jsonb_typeof(readings)='object')
);
create index weather_claimed on public.weather_history(source,claimed_at);
alter table public.weather_history enable row level security;
revoke all on public.weather_history from public, anon, authenticated;
grant select on public.weather_history to authenticated;
grant select, insert, update on public.weather_history to service_role;

create function public.can_read_weather_history() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from public.user_profiles p where p.id=auth.uid()
    and p.is_active and p.deleted_at is null
    and coalesce(auth.jwt()->>'is_anonymous','false')<>'true'
    and (p.role='admin' or facilities_private.allowed() or
      (p.role='area_manager' and exists(select from public.manager_locations m where m.manager_id=p.id))))
$$;
revoke all on function public.can_read_weather_history() from public,anon;
grant execute on function public.can_read_weather_history() to authenticated;
create policy weather_reporting on public.weather_history for select to authenticated
  using ((select public.can_read_weather_history()));

-- One downloader per UTC bucket. Expired leases recover without erasing past readings.
create function public.claim_weather_bucket(p_source text,p_bucket timestamptz) returns boolean
language plpgsql volatile security invoker set search_path='' as $$
begin
  -- Shared project limits. Each day issues up to four NOAA Aviation calls.
  perform pg_advisory_xact_lock(282,case when p_source='stations-v1' then 1 else 2 end);
  if (select count(*) from public.weather_history where source=p_source
        and claimed_at > now()-interval '1 minute') >=
        (case when p_source='stations-v1' then 20 else 60 end) then
    return false;
  end if;
    insert into public.weather_history as w(source,bucket,retry_at)
    values(p_source,p_bucket,now()+interval '2 minutes')
    on conflict(source,bucket) do update set retry_at=excluded.retry_at,claimed_at=now()
      where w.retry_at<=now();
  return found;
end;
$$;
revoke all on function public.claim_weather_bucket(text,timestamptz) from public,anon,authenticated;
grant execute on function public.claim_weather_bucket(text,timestamptz) to service_role;
commit;
