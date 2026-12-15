begin;
set local lock_timeout='3s';
create schema payroll_private;
revoke all on schema payroll_private from public,anon,authenticated;
create table payroll_private.weeks (
  ending date primary key check(extract(dow from ending)=6),
  revision integer not null,
  imported_by uuid not null,
  imported_at timestamptz not null default now()
);
create table payroll_private.lines (
  ending date references payroll_private.weeks,
  site uuid not null references public.locations,
  department text not null check(department ~ '^[0-9]{4}-[012]$'),
  employee text not null check(length(trim(employee)) between 1 and 200),
  description text not null check(description in ('Regular','Overtime','Paid Time Off','Salary Regular Hours','Sick')),
  hours numeric not null check(hours between 0 and 168),
  rate numeric not null check(rate between 0 and 10000),
  dollars numeric not null check(dollars between 0 and 1000000)
);
create index on payroll_private.lines(ending,site);
alter table payroll_private.weeks enable row level security;
alter table payroll_private.lines enable row level security;
revoke all on all tables in schema payroll_private from public,anon,authenticated;

create function payroll_private.access_level() returns text
language sql stable security definer set search_path='' as $$
  select case
    when p.role='admin' and configuration_private.is_super_admin(p.id) then 'super'
    when exists(select from facilities_private.managers where user_id=p.id) then null
    when p.role='admin' and exists(select from am_compliance_private.assignments a
      where a.account_id=p.id and a.starts_on <= (now() at time zone a.timezone)::date
      and (a.ends_before is null or a.ends_before > (now() at time zone a.timezone)::date)) then 'area'
    when p.role='store' and p.location_id is not null then 'gm'
  end from public.user_profiles p where p.id=auth.uid() and p.is_active and p.deleted_at is null
$$;
create function payroll_private.allowed_sites() returns setof uuid
language sql stable security definer set search_path='' as $$
  select l.id from public.locations l join public.user_profiles p on p.id=auth.uid()
  where l.exclude_from_reporting is not true and case payroll_private.access_level()
    when 'super' then true
    when 'gm' then l.id=p.location_id
    when 'area' then exists(select from am_compliance_private.assignments a
      where a.account_id=p.id and a.market=l.market and a.starts_on <= (now() at time zone a.timezone)::date
      and (a.ends_before is null or a.ends_before > (now() at time zone a.timezone)::date))
    else false end
$$;
revoke all on all functions in schema payroll_private from public,anon,authenticated;

create function public.weekly_payroll_access() returns text
language sql stable security definer set search_path='' as $$
  select payroll_private.access_level()
$$;
revoke all on function public.weekly_payroll_access() from public,anon,authenticated;
grant execute on function public.weekly_payroll_access() to authenticated;

create function public.weekly_payroll_import(p_end date,p_rows jsonb,p_revision integer)
returns integer language plpgsql security definer set search_path='' as $$
declare current_revision integer;
begin
  if payroll_private.access_level() is distinct from 'super' then raise exception 'Access denied'; end if;
  if p_end is null or extract(dow from p_end)<>6 or p_end>=current_date then raise exception 'Invalid week'; end if;
  perform pg_advisory_xact_lock(72518,p_end-date '2000-01-01');
  select revision into current_revision from payroll_private.weeks where ending=p_end;
  if p_rows is null then return coalesce(current_revision,0); end if;
  if coalesce(current_revision,0) is distinct from p_revision or jsonb_array_length(p_rows) not between 1 and 5000
    then raise exception 'Check week and revision'; end if;
  insert into payroll_private.weeks values(p_end,p_revision+1,auth.uid(),now())
    on conflict(ending) do update set revision=excluded.revision,imported_by=excluded.imported_by,imported_at=now();
  delete from payroll_private.lines where ending=p_end;
  insert into payroll_private.lines
    select p_end,(select id from public.locations where exclude_from_reporting is not true
      and split_part(site_code,'-',1)=left(r.department,4)),r.department,r.employee,r.description,r.hours,r.rate,r.dollars
    from jsonb_to_recordset(p_rows) r(department text,employee text,description text,hours numeric,rate numeric,dollars numeric);
  if exists(select from payroll_private.allowed_sites() s(id) where not exists(
    select from payroll_private.lines where ending=p_end and site=s.id and right(department,1)<>'1'))
    or exists(select from payroll_private.lines where ending=p_end and left(department,4) in ('1521','1522','1524')
      and right(department,1)='0') then raise exception 'Check wash coverage'; end if;
  return p_revision+1;
end $$;

create function public.weekly_payroll_report(p_end date,p_oil boolean default false)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare scope text := payroll_private.access_level();
begin
  if scope is null or (scope='gm' and p_oil) then raise exception 'Access denied'; end if;
  return jsonb_build_object('scope',scope,'rows',coalesce((
    select jsonb_agg(jsonb_build_object('site',site,'department',department,'employee',employee,
      'description',description,'hours',hours,'rate',case when description<>'Salary Regular Hours' then rate end)
      || case when scope in ('super','area') then jsonb_build_object('dollars',dollars) else '{}'::jsonb end)
    from payroll_private.lines where ending=p_end and site in (select payroll_private.allowed_sites())
      and (right(department,1)='1')=p_oil
  ),'[]'::jsonb));
end $$;

create function public.weekly_wash_hours(p_end date,p_site uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('hours',coalesce(sum(hours) filter(where description in ('Regular','Overtime','Salary Regular Hours')),0),
    'overtime',coalesce(sum(hours) filter(where description='Overtime'),0))
  from payroll_private.lines where site=p_site and ending=p_end and right(department,1)<>'1'
    and p_site in (select payroll_private.allowed_sites()) having count(*)>0
$$;
revoke all on function public.weekly_payroll_import(date,jsonb,integer),public.weekly_payroll_report(date,boolean),public.weekly_wash_hours(date,uuid) from public,anon,authenticated;
grant execute on function public.weekly_payroll_import(date,jsonb,integer),public.weekly_payroll_report(date,boolean),public.weekly_wash_hours(date,uuid) to authenticated;
commit;
