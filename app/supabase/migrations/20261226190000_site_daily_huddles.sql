begin;
set local lock_timeout='4s';
create schema huddle_private;
revoke all on schema huddle_private from public,anon,authenticated,service_role;
create table huddle_private.notes (
  site uuid references public.locations(id),
  day date,
  fields jsonb not null,
  original_washes integer check(original_washes between 0 and 100000),
  revision int not null default 1,
  updated_by uuid not null,
  updated_at timestamptz not null default now(),
  primary key(site,day)
);
alter table huddle_private.notes enable row level security;
revoke all on huddle_private.notes from public,anon,authenticated,service_role;

-- Only talking points and the traffic estimate are editable. Metrics always come from the site records.
create function public.site_daily_huddle(p_site uuid,p_day date,p_fields jsonb default null,p_revision int default 0,p_projection integer default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result huddle_private.notes;
  projection integer;
  history jsonb;
begin
  if p_day is null or not coalesce(tm_ops_authorization.can_operate_at(p_site),false)
     or not exists(select from public.user_profiles where id=auth.uid() and is_active and deleted_at is null
       and (role='admin' or (role='store' and location_id=p_site)))
     or not exists(select from public.locations where id=p_site and show_budget_tracking)
  then raise insufficient_privilege; end if;
  if p_fields is null then
    select * into result from huddle_private.notes where site=p_site and day=p_day;

  else
    if jsonb_typeof(p_fields)<>'object' or octet_length(p_fields::text)>24000 or exists(
      select from jsonb_each(p_fields) f where f.key not in
        ('leader','priority','traffic','expected','promos','service','training','recognition','updates',
        'safety','quality','staff','equipment','follow','owner','due')
      or jsonb_typeof(f.value)<>'string' or length(f.value#>>'{}')>500
      or (f.key='expected' and (f.value#>>'{}') !~ '^[0-9]{0,5}$')
    ) then raise exception 'Invalid Daily Huddle fields'; end if;
    -- Record only the first site-local, same-day estimate. Historical edits
    -- and manual opportunity adjustments cannot rewrite the comparison.
    if p_day=(now() at time zone (select coalesce(timezone,'America/Chicago') from public.locations where id=p_site))::date
      then projection:=p_projection; end if;
    if p_revision=0 then
      insert into huddle_private.notes(site,day,fields,updated_by,original_washes) values(p_site,p_day,p_fields,auth.uid(),projection)
      on conflict do nothing returning * into result;
    else
      update huddle_private.notes set original_washes=coalesce(original_washes,projection),fields=p_fields,updated_by=auth.uid(),updated_at=now(),revision=revision+1
        where site=p_site and day=p_day and revision=p_revision returning * into result;
    end if;
    if not found then raise exception 'Someone else saved this huddle. Reopen it to compare your draft.' using errcode='40001'; end if;
  end if;
  select jsonb_agg(jsonb_build_object('day',day,'washes',original_washes) order by day desc)
    into history from huddle_private.notes
    where site=p_site and day>=p_day-28 and day<p_day and original_washes is not null;
  if result.site is null and history is null then return null; end if;
  return jsonb_build_object('fields',result.fields,'revision',coalesce(result.revision,0),'updated_at',result.updated_at,
    'original',result.original_washes,'records',coalesce(history,'[]'::jsonb));
end;
$$;
revoke all on function public.site_daily_huddle(uuid,date,jsonb,int,integer) from public,anon,authenticated,service_role;
grant execute on function public.site_daily_huddle(uuid,date,jsonb,int,integer) to authenticated;
commit;
