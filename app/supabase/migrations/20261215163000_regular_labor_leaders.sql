begin;
-- Preserve old six-argument calls until a named position has been saved.
drop function public.set_weekly_labor_leadership(uuid,date,uuid,text,text[],text[]);
create function public.set_weekly_labor_leadership(p_location uuid,p_week date,p_revision uuid,
  p_interim text,p_trainees text[],p_vacant text[],p_assigned jsonb default null)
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
  if p_assigned is null and (public.weekly_labor_leadership(p_location,p_week)->'assigned') <> '{}'::jsonb then
    raise exception 'Update TM Ops before editing saved leadership assignments.';
  end if;
  p_assigned := coalesce(p_assigned,'{}'::jsonb);
  if jsonb_typeof(p_assigned) <> 'object' then raise exception 'Invalid leadership positions.'; end if;
  if exists (select 1 from jsonb_each(p_assigned) a
    where a.key not in ('GM','AGM','TL 1','TL 2') or a.key=any(p_vacant)
      or (a.key='GM' and p_interim<>'') or jsonb_typeof(a.value)<>'string' or a.value='""'::jsonb)
    then raise exception 'Choose one active employee for each filled role.'; end if;
  people := people || array(select value from jsonb_each_text(p_assigned));
  if p_interim is null or p_trainees is null or p_vacant is null or cardinality(p_trainees)>2
    or cardinality(p_vacant)>3 or not (p_vacant <@ array['AGM','TL 1','TL 2'])
    or cardinality(people)<>(select count(distinct id) from public.employees
      where location_id=p_location and is_active and id::text=any(people)) then
    raise exception 'Choose distinct active employees at this location and valid vacancies.';
  end if;
  insert into labor_planner_private.leadership(location_id,effective_week,assignment,updated_by)
    values(p_location,p_week,jsonb_build_object('interim',p_interim,'trainees',p_trainees,'vacant',p_vacant,'assigned',p_assigned),auth.uid())
    on conflict(location_id,effective_week) do update set assignment=excluded.assignment,
      revision=gen_random_uuid(),updated_by=excluded.updated_by;
  return public.weekly_labor_leadership(p_location,p_week);
end $$;

revoke all on function public.set_weekly_labor_leadership(uuid,date,uuid,text,text[],text[],jsonb) from public,anon,authenticated;
grant execute on function public.set_weekly_labor_leadership(uuid,date,uuid,text,text[],text[],jsonb) to authenticated;
commit;
