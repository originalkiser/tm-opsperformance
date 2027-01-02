begin;
set local lock_timeout='5s';

-- Scheduled PTO makes the Daily Market Review optional, exactly like a weekend.
-- A week with PTO every Monday through Friday also makes that weekly checklist optional.
-- It never blocks a review, changes a signed record or affects monthly work.
create table am_compliance_private.time_off (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.user_profiles(id),
  starts_on date not null check (isfinite(starts_on)),
  ends_on date not null check (isfinite(ends_on)),
  created_by uuid not null references public.user_profiles(id),
  created_at timestamptz not null default now(),
  canceled_at timestamptz,
  canceled_by uuid references public.user_profiles(id),
  check (ends_on between starts_on and starts_on+91)
);
create index am_time_off_account on am_compliance_private.time_off(account_id,starts_on) where canceled_at is null;
alter table am_compliance_private.time_off enable row level security;
revoke all on am_compliance_private.time_off from public,anon,authenticated,service_role;

create function am_compliance_private.on_time_off(p_account uuid, p_day date) returns boolean
language sql stable set search_path='' as $$
  select exists(select from am_compliance_private.time_off t where t.account_id=p_account
    and t.canceled_at is null and p_day between t.starts_on and t.ends_on)
$$;

-- Weekly periods start on Sunday. Weekend reviews are never required, so a full
-- week is every weekday, whether entered as one range or several.
create function am_compliance_private.period_time_off(p_account uuid, p_cadence text, p_start date) returns boolean
language sql stable set search_path='' as $$
  select case p_cadence when 'daily' then am_compliance_private.on_time_off(p_account,p_start)
    when 'weekly' then (select bool_and(am_compliance_private.on_time_off(p_account,p_start+n)) from generate_series(1,5) n)
    else false end
$$;

-- An Area Manager sees their own PTO. A Super Admin sees everyone's.
create function am_compliance_private.time_off_list() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  role_name text := am_compliance_private.actor_role();
begin
  if role_name is null then raise exception 'Active account required' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'account_id',t.account_id,'name',p.name,
      'starts_on',t.starts_on,'ends_on',t.ends_on) order by t.starts_on desc,p.name)
    from am_compliance_private.time_off t join public.user_profiles p on p.id=t.account_id
    where t.canceled_at is null and t.ends_on>=current_date-92
      and (role_name='reviewer' or t.account_id=auth.uid())),'[]');
end $$;

create function am_compliance_private.change_time_off(payload jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  role_name text := am_compliance_private.actor_role();
  target uuid := coalesce((payload->>'account')::uuid,actor);
  from_day date := (payload->>'from')::date;
  to_day date := (payload->>'through')::date;
  row_off am_compliance_private.time_off;
  today date;
begin
  if role_name is null then raise exception 'Active account required' using errcode='42501'; end if;
  if payload->>'mode'='cancel' then
    select * into row_off from am_compliance_private.time_off
    where id=(payload->>'id')::uuid and (role_name='reviewer' or account_id=actor) for update;
    if row_off.id is null then raise exception 'PTO entry unavailable' using errcode='42501'; end if;
    if row_off.canceled_at is not null then return am_compliance_private.time_off_list(); end if;
    select coalesce(min((now() at time zone a.timezone)::date),current_date) into today
    from am_compliance_private.assignments a where a.account_id=row_off.account_id and a.ends_before is null;
    if row_off.ends_on<today and role_name<>'reviewer' then
      raise exception 'Only a Super Admin can remove past PTO' using errcode='42501';
    end if;
    if row_off.starts_on<today and row_off.ends_on>=today then
      -- Returning early. Days already taken stay excused.
      update am_compliance_private.time_off set ends_on=today-1 where id=row_off.id;
    else
      update am_compliance_private.time_off set canceled_at=now(),canceled_by=actor where id=row_off.id;
    end if;
    insert into am_compliance_private.audit(actor_id,event,data) values(actor,'time off removed',to_jsonb(row_off));
  elsif payload->>'mode'='add' then
    if role_name<>'reviewer' and target<>actor then
      raise exception 'You can only schedule your own PTO' using errcode='42501';
    end if;
    if from_day is null or to_day is null or not isfinite(from_day) or not isfinite(to_day)
      or to_day<from_day or to_day-from_day>91 then
      raise exception 'Choose a first and last day, up to 92 days' using errcode='22023';
    end if;
    -- Serialize entries for the same account so overlapping ranges cannot both save.
    perform 1 from public.user_profiles where id=target and is_active and deleted_at is null for update;
    if not found or not exists(select from am_compliance_private.assignments a
      where a.account_id=target and a.ends_before is null) then
      raise exception 'An active market assignment is required' using errcode='42501';
    end if;
    -- PTO is scheduled ahead. It cannot erase a review that is already overdue.
    if role_name<>'reviewer' and exists(
      select from am_compliance_private.assignments a
      cross join lateral (select * from am_compliance_private.versions
        where cadence='daily' and effective_on<=from_day order by effective_on desc limit 1) v
      where a.account_id=target and a.ends_before is null
        and am_compliance_private.deadline(v,from_day,a.timezone)<=now()) then
      raise exception 'PTO must start before that day''s review deadline. Ask a Super Admin to add past PTO.' using errcode='22023';
    end if;
    if exists(select from am_compliance_private.time_off t where t.account_id=target and t.canceled_at is null
      and t.starts_on<=to_day and t.ends_on>=from_day) then
      raise exception 'Those dates overlap PTO that is already scheduled' using errcode='22023';
    end if;
    insert into am_compliance_private.time_off(account_id,starts_on,ends_on,created_by)
    values(target,from_day,to_day,actor) returning * into row_off;
    insert into am_compliance_private.audit(actor_id,event,data) values(actor,'time off added',to_jsonb(row_off));
  else
    raise exception 'Unknown PTO request' using errcode='22023';
  end if;
  return am_compliance_private.time_off_list();
end $$;

create function public.read_area_manager_time_off() returns jsonb
language sql stable security invoker set search_path='' as $$ select am_compliance_private.time_off_list() $$;
create function public.write_area_manager_time_off(payload jsonb) returns jsonb
language sql security invoker set search_path='' as $$ select am_compliance_private.change_time_off(payload) $$;
revoke all on function am_compliance_private.on_time_off(uuid,date), am_compliance_private.period_time_off(uuid,text,date),
  am_compliance_private.time_off_list(), am_compliance_private.change_time_off(jsonb),
  public.read_area_manager_time_off(), public.write_area_manager_time_off(jsonb)
  from public,anon,authenticated,service_role;
grant execute on function am_compliance_private.time_off_list(), am_compliance_private.change_time_off(jsonb),
  public.read_area_manager_time_off(), public.write_area_manager_time_off(jsonb) to authenticated;

-- Flag excused periods in the existing scoped responses. No other content changes.
do $patch$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    ($a$'cadence',selected_cadence,'pending',$a$,
     $a$'time_off',am_compliance_private.period_time_off(o.account_id,selected_cadence,o.first_day),'cadence',selected_cadence,'pending',$a$),
    ($a$'period',selected_period,'today',local_day,$a$,
     $a$'time_off',am_compliance_private.period_time_off(assignment.account_id,selected_cadence,selected_period),'period',selected_period,'today',local_day,$a$)
  ) as patch(needle,replacement) loop
    definition := pg_get_functiondef('am_compliance_private.read(jsonb)'::regprocedure);
    if array_length(string_to_array(definition,item.needle),1) is distinct from 2 then
      raise exception 'Review installed Area Manager report before adding PTO';
    end if;
    execute replace(definition,item.needle,item.replacement);
  end loop;
end $patch$;

notify pgrst,'reload schema';
commit;
