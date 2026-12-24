begin;
set local lock_timeout='3s';

create table crew_private.sharing (
  site uuid primary key references public.locations(id),
  partner uuid unique not null references public.locations(id),
  check (site <> partner),
  unique (site,partner),
  foreign key (partner,site) references crew_private.sharing(site,partner) deferrable initially deferred
);
alter table crew_private.sharing enable row level security;
revoke all on crew_private.sharing from public,anon,authenticated,service_role;

-- Carry forward the existing pairs before replacing the lookup used by Crew and Daily Log.
insert into crew_private.sharing
select id,crew_private.peer(id) from public.locations where crew_private.peer(id) is not null;

create or replace function crew_private.peer(p_site uuid) returns uuid language sql stable set search_path='' as $$
  select partner from crew_private.sharing where site=p_site
$$;

create function public.employee_sharing_pairs() returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform pos_import_private.require_admin();
  return (select coalesce(jsonb_object_agg(site,partner),'{}') from crew_private.sharing);
end $$;

create function public.set_employee_sharing(p_site uuid,p_partner uuid,p_enabled boolean) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform pos_import_private.require_admin();
  if p_site is null or p_partner is null or p_site=p_partner or p_enabled is null then
    raise exception 'Select two different locations.';
  end if;
  perform pg_advisory_xact_lock(35612,1);
  if p_enabled then
    if (select count(*) from public.locations where id in (p_site,p_partner)
        and exclude_from_reporting is not true and site_code::text ~ '^[0-9]{4}($|-[A-Za-z])') <> 2 then
      raise exception 'Select two eligible wash locations.';
    end if;
    if exists(select from crew_private.sharing where site in (p_site,p_partner)) then
      raise exception 'Location already paired. Reload and turn off the existing pair first.';
    end if;
    insert into crew_private.sharing values(p_site,p_partner),(p_partner,p_site);
  else
    if crew_private.peer(p_site) is distinct from p_partner then
      raise exception 'Pair changed. Reload Locations.';
    end if;
    if exists (
      select from (
        select location_id as site,week_start as week,plan->'shifts' as shifts
        from labor_planner_private.drafts where location_id in (p_site,p_partner) and week_start>=current_date-7
        union all
        select site,week,shifts from crew_private.schedule where site in (p_site,p_partner) and week>=current_date-7
      ) w join public.locations l on l.id=w.site
      cross join lateral jsonb_array_elements(w.shifts) s
      join public.employees e on e.id::text=s->>'employeeId'
      where e.location_id=crew_private.peer(w.site)
        and w.week+(s->>'day')::int >= (now() at time zone coalesce(l.timezone,'America/Chicago'))::date
    ) then
      raise exception 'Remove upcoming visiting shifts from both drafts and published schedules before turning sharing off.';
    end if;
    if exists (select from crew_private.requests r join public.employees e on e.id in (r.employee,r.partner)
      where r.site in (p_site,p_partner) and r.status in ('Offered','Pending') and e.location_id=crew_private.peer(r.site)) then
      raise exception 'Resolve open visiting employee requests before turning sharing off.';
    end if;
    delete from crew_private.sharing where site in (p_site,p_partner);
  end if;
  return public.employee_sharing_pairs();
end $$;
revoke all on function public.employee_sharing_pairs(),public.set_employee_sharing(uuid,uuid,boolean) from public,anon,authenticated,service_role;
grant execute on function public.employee_sharing_pairs(),public.set_employee_sharing(uuid,uuid,boolean) to authenticated;

-- Return only working intervals to authorized planners. Include neighboring weeks for time zone changes.
create function crew_private.partner_busy(p_site uuid,p_week date) returns jsonb
language sql stable set search_path='' as $$
  with pair as (
    select b.id,b.site_code,coalesce(b.timezone,'America/Chicago') as away,coalesce(a.timezone,'America/Chicago') as home
    from public.locations a join public.locations b on b.id=crew_private.peer(a.id) where a.id=p_site
  ), intervals as (
    select e.id, pair.site_code,
      extract(epoch from (((w.week+(s->>'day')::int + (s->>'start')::int*interval '1 min')
        at time zone pair.away at time zone pair.home)-p_week::timestamp))/60 as lo,
      extract(epoch from (((w.week+(s->>'day')::int + (s->>'end')::int*interval '1 min')
        at time zone pair.away at time zone pair.home)-p_week::timestamp))/60 as hi
    from pair cross join lateral (
      select week,shifts from crew_private.schedule where site=pair.id and week between p_week-7 and p_week+7
      union all
      select week_start,plan->'shifts' from labor_planner_private.drafts
        where location_id=pair.id and week_start between p_week-7 and p_week+7
    ) w cross join lateral jsonb_array_elements(w.shifts) s
    join public.employees e on e.id::text=s->>'employeeId'
    where e.location_id in (p_site,pair.id) and e.is_active
  )
  select coalesce(jsonb_agg(distinct jsonb_build_object('employeeId',id,'site',site_code,'day',d,
    'start',greatest(0,lo::int-d*1440),'end',least(1440,hi::int-d*1440))),'[]')
  from intervals cross join generate_series(0,6) d
  where lo<hi and lo<(d+1)*1440 and hi>d*1440
$$;

-- Both writes use the same pair lock, separate from the existing publication and draft row locks.
create function crew_private.check_shared_shift() returns trigger
language plpgsql security definer set search_path='' as $$
declare
  local_site uuid; peer_site uuid; week_of date; items jsonb; conflict jsonb;
begin
  if tg_table_name='drafts' then
    local_site:=new.location_id; week_of:=new.week_start; items:=new.plan->'shifts';
  else
    local_site:=new.site; week_of:=new.week; items:=new.shifts;
  end if;
  perform pg_advisory_xact_lock_shared(35612,1);
  peer_site:=crew_private.peer(local_site);
  if exists(select from jsonb_array_elements(items) s join public.employees e on e.id::text=s->>'employeeId'
    where e.location_id<>local_site and e.location_id is distinct from peer_site) then
    raise exception 'Employee sharing changed. Reload the roster and check visiting shifts.';
  end if;
  if peer_site is null then return new; end if;
  perform pg_advisory_xact_lock(35613,hashtext(least(local_site,peer_site)::text));
  select b into conflict from jsonb_array_elements(items) a,
    jsonb_array_elements(crew_private.partner_busy(local_site,week_of)) b
    where a->>'employeeId'=b->>'employeeId' and (a->>'day')::int=(b->>'day')::int
      and (a->>'start')::int<(b->>'end')::int and (b->>'start')::int<(a->>'end')::int limit 1;
  if found then
    raise exception 'Overlapping shift at % on %. Refresh Crew and check the partner draft and published schedule.',
      conflict->>'site',week_of+(conflict->>'day')::int;
  end if;
  return new;
end $$;
revoke all on function crew_private.partner_busy(uuid,date),crew_private.check_shared_shift() from public,anon,authenticated,service_role;
create trigger shared_draft after insert or update of plan on labor_planner_private.drafts
  for each row execute function crew_private.check_shared_shift();
create trigger shared_publication after insert or update of shifts on crew_private.schedule
  for each row execute function crew_private.check_shared_shift();

-- Replace just the old same-clock published-only comparison. Keep Crew employee responses unchanged.
do $patch$
declare
  body text:=pg_get_functiondef('public.crew_manage(uuid,date,text,jsonb)'::regprocedure);
  old_check text:=$old$if exists(select from schedule partner cross join lateral jsonb_array_elements(partner.shifts) b,
       jsonb_array_elements(projected) a where partner.site=crew_private.peer(p_site) and partner.week=p_week
       and a->>'employeeId'=b->>'employeeId' and a->>'day'=b->>'day'
       and (a->>'start')::int<(b->>'end')::int and (b->>'start')::int<(a->>'end')::int)
     then raise exception 'An employee is already scheduled at the partner location during this shift.'; end if;$old$;
  marker text:='''partnerShifts'',';
begin
  if strpos(body,old_check)=0 or strpos(body,marker)=0 then raise exception 'Review changed Crew publish validation'; end if;
  execute replace(replace(body,old_check,''),marker,'''partnerBusy'',crew_private.partner_busy(p_site,p_week),'||marker);
end $patch$;
notify pgrst,'reload schema';
commit;
