begin;
create table labor_planner_private.leadership (
  location_id uuid not null references public.locations(id),
  effective_week date not null check (isfinite(effective_week) and extract(dow from effective_week)=0),
  assignment jsonb not null,
  revision uuid not null default gen_random_uuid(),
  updated_by uuid not null,
  primary key(location_id,effective_week)
);
alter table labor_planner_private.leadership enable row level security;
revoke all on labor_planner_private.leadership from public,anon,authenticated;

create function public.weekly_labor_leadership(p_location uuid,p_week date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  if labor_planner_private.site_role(p_location) is null then
    raise exception 'Site access required' using errcode='42501';
  end if;
  return coalesce((select assignment || jsonb_build_object('effective',effective_week,'revision',revision)
    from labor_planner_private.leadership where location_id=p_location and effective_week<=p_week
    order by effective_week desc limit 1),'{"interim":"","trainees":[],"vacant":[]}'::jsonb);
end $$;

create function public.set_weekly_labor_leadership(p_location uuid,p_week date,p_revision uuid,
  p_interim text,p_trainees text[],p_vacant text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  people text[] := array_remove(array_prepend(p_interim,p_trainees),'');
begin
  if labor_planner_private.site_role(p_location) is distinct from 'admin' then
    raise exception 'Admin access required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('labor leadership '||p_location::text,0));
  if (public.weekly_labor_leadership(p_location,p_week)->>'revision')::uuid is distinct from p_revision then
    raise exception 'Leadership changed. Reload the planner first.';
  end if;
  if p_interim is null or p_trainees is null or p_vacant is null or cardinality(p_trainees)>2
    or cardinality(p_vacant)>3 or not (p_vacant <@ array['AGM','TL 1','TL 2'])
    or cardinality(people)<>(select count(distinct id) from public.employees
      where location_id=p_location and is_active and id::text=any(people)) then
    raise exception 'Choose distinct active employees at this location and valid vacancies.';
  end if;
  insert into labor_planner_private.leadership(location_id,effective_week,assignment,updated_by)
    values(p_location,p_week,jsonb_build_object('interim',p_interim,'trainees',p_trainees,'vacant',p_vacant),auth.uid())
    on conflict(location_id,effective_week) do update set assignment=excluded.assignment,
      revision=gen_random_uuid(),updated_by=excluded.updated_by;
  return public.weekly_labor_leadership(p_location,p_week);
end $$;

revoke all on function public.weekly_labor_leadership(uuid,date),
  public.set_weekly_labor_leadership(uuid,date,uuid,text,text[],text[]) from public,anon,authenticated;
grant execute on function public.weekly_labor_leadership(uuid,date),
  public.set_weekly_labor_leadership(uuid,date,uuid,text,text[],text[]) to authenticated;
commit;
