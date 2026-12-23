begin;
set local lock_timeout='3s';
create schema crew_private;
revoke all on schema crew_private from public,anon,authenticated;
create table crew_private.members(
 employee uuid primary key references public.employees(id) on delete cascade,
 site uuid not null references public.locations(id),
 email text unique not null, identity_id uuid unique, availability jsonb,
 invited_by uuid not null, invited_at timestamptz not null default now()
);
create table crew_private.schedule(
 site uuid references public.locations(id), week date, revision integer not null,
 shifts jsonb not null, published_by uuid not null, published_at timestamptz default now(),
 primary key(site,week)
);
create table crew_private.requests(
 id uuid primary key default gen_random_uuid(), site uuid not null, week date not null,
 employee uuid not null, partner uuid, day integer not null check(day between 0 and 6),
 kind text not null check(kind in ('Swap','Cover','Time off','Change')),
 note text not null check(length(note)<=400),
 status text not null, original jsonb, created_at timestamptz default now(),
 reviewed_by uuid, reviewed_at timestamptz
);
create index crew_queue on crew_private.requests(site,week);
create table crew_private.ack(
 site uuid,week date,employee uuid,revision integer, acknowledged_at timestamptz default now(),
 primary key(site,week,employee,revision)
);
alter table crew_private.members enable row level security;
alter table crew_private.schedule enable row level security;
alter table crew_private.requests enable row level security;
alter table crew_private.ack enable row level security;
revoke all on all tables in schema crew_private from public,anon,authenticated;

-- A returning or transferred employee must be linked again by the manager.
create function crew_private.remove_access() returns trigger language plpgsql security definer set search_path='' as $$
begin
 delete from crew_private.members where employee=old.id;
 update crew_private.requests set status='Cancelled'
   where site=old.location_id and old.id in (employee,partner) and status in ('Offered','Pending');
 return new;
end $$;
revoke all on function crew_private.remove_access() from public,anon,authenticated;
create trigger crew_remove_access after update of is_active,location_id on public.employees
 for each row when (new.is_active is not true or old.location_id is distinct from new.location_id)
 execute function crew_private.remove_access();

-- Only include fields fit for coworkers. Never serialize planning inputs, payroll, leave or emails.
create function crew_private.project(p_site uuid,p_shifts jsonb) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_object('day',s->'day','start',s->'start','end',s->'end',
 'breakStart',s->'breakStart','role',s->'role','employeeId',e.id) order by n),'[]')
 from jsonb_array_elements(p_shifts) with ordinality as x(s,n)
 join public.employees e on e.id::text=s->>'employeeId' and e.location_id=p_site and e.is_active
$$;

create function crew_private.times(p_shifts jsonb,p_day integer,p_id uuid) returns jsonb
language sql immutable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_build_array(s->'start',s->'end') order by (s->>'start')::int),'[]')
 from jsonb_array_elements(p_shifts) s where s->>'employeeId'=p_id::text and (s->>'day')::int=p_day
$$;

create function public.crew_manage(p_site uuid,p_week date,p_action text,p_data jsonb default '{}')
returns jsonb language plpgsql security definer set search_path=crew_private,pg_catalog,pg_temp as $$
declare
 d labor_planner_private.drafts; live schedule; req requests; projected jsonb;
 emp uuid:=(p_data->>'employee')::uuid; addr text:=lower(trim(p_data->>'email'));
 own jsonb; other jsonb;
begin
 if labor_planner_private.site_role(p_site) is null then raise insufficient_privilege; end if;
 if p_week is null or extract(dow from p_week)<>0 then raise exception 'Select a Sunday'; end if;
 if p_action in ('invite','revoke') then
   if public.can_maintain_employee_roster(p_site) is not true or not exists(
     select from public.employees where id=emp and location_id=p_site and is_active)
   then raise insufficient_privilege; end if;
   if p_action='invite' then
     if length(addr)>254 or addr !~ '^[^ @]+@[^ @]+\.[^ @]+$' then raise exception 'Check email'; end if;
     insert into members(employee,site,email,invited_by) values(emp,p_site,addr,auth.uid());
   else
     delete from members where employee=emp and site=p_site;
     update requests set status='Cancelled' where site=p_site and emp in (employee,partner) and status in ('Pending','Offered');
   end if;
 elsif p_action in ('publish','approve','decline') then
   if p_action<>'decline' then
     select * into d from labor_planner_private.drafts where location_id=p_site and week_start=p_week for update;
     if not found or d.revision is distinct from (p_data->>'revision')::int then raise exception 'Save or reload the current draft first.'; end if;
     projected:=crew_private.project(p_site,d.plan->'shifts');
     if jsonb_array_length(projected)<>jsonb_array_length(d.plan->'shifts') or exists(
       select from jsonb_array_elements(projected) s where (s->>'start') is null or (s->>'end') is null or (s->>'end')::int<=(s->>'start')::int)
     then raise exception 'Assign every shift to an active employee and check times before publishing.'; end if;
     if exists(select from jsonb_array_elements(projected) with ordinality a(s,n),
       jsonb_array_elements(projected) with ordinality b(s,n) where a.n<b.n and a.s->>'employeeId'=b.s->>'employeeId'
       and a.s->>'day'=b.s->>'day' and (a.s->>'start')::int<(b.s->>'end')::int and (b.s->>'start')::int<(a.s->>'end')::int)
     then raise exception 'Resolve overlapping shifts first.'; end if;
     if exists(select from requests r where r.site=p_site and r.week=p_week and r.kind='Time off' and r.status='Approved'
       and crew_private.times(projected,r.day,r.employee)<>'[]'::jsonb)
     then raise exception 'A shift conflicts with approved time off.'; end if;
     select * into live from schedule where site=p_site and week=p_week for update;
   end if;
   if p_action<>'publish' then
     select * into req from requests where id=(p_data->>'id')::uuid and site=p_site and week=p_week and status='Pending' for update;
     if not found then raise exception 'Request is no longer pending.'; end if;
     if p_action='approve' then
       own:=crew_private.times(projected,req.day,req.employee);
       other:=crew_private.times(projected,req.day,req.partner);
       if p_week+req.day < (now() at time zone coalesce((select timezone from public.locations where id=p_site),'America/Chicago'))::date
         then raise exception 'That request is in the past.'; end if;
       if req.kind='Time off' and own<>'[]'::jsonb then raise exception 'Remove shifts on the requested day and save first.'; end if;
       if req.kind='Change' and own=req.original->0 then raise exception 'Adjust the shift and save first.'; end if;
       if req.partner is not null and (own<>req.original->1 or other<>req.original->0
         or crew_private.times(live.shifts,req.day,req.employee)<>req.original->0
         or crew_private.times(live.shifts,req.day,req.partner)<>req.original->1)
       then raise exception 'The draft must match the agreed exchange and the original shifts must still be published.'; end if;
     end if;
     update requests set status=case when p_action='approve' then 'Approved' else 'Declined' end,
        reviewed_by=auth.uid(), reviewed_at=now() where id=req.id;
   end if;
   if p_action<>'decline' then
     insert into schedule values(p_site,p_week,d.revision,projected,auth.uid(),now())
     on conflict(site,week) do update set shifts=excluded.shifts,revision=excluded.revision,
      published_by=excluded.published_by,published_at=now() where schedule.revision<excluded.revision;
   end if;
 elsif p_action is distinct from 'read' then raise exception 'Unknown action'; end if;
 select * into live from schedule where site=p_site and week=p_week;
 return jsonb_build_object('revision',live.revision,'published',live.published_at,
   'members',coalesce((select jsonb_agg(jsonb_build_object('id',m.employee,'availability',m.availability,
      'active',m.identity_id is not null,'ack',exists(select from ack where site=p_site and week=p_week and employee=m.employee and revision=live.revision)))
     from members m join public.employees e on m.employee=e.id where m.site=p_site and e.location_id=p_site and e.is_active),'[]'),
   'requests',coalesce((select jsonb_agg(to_jsonb(r) order by created_at desc) from requests r where site=p_site and week=p_week),'[]'));
end $$;
revoke all on function public.crew_manage(uuid,date,text,jsonb) from public,anon,authenticated;
grant execute on function public.crew_manage(uuid,date,text,jsonb) to authenticated;

-- Only the gateway can supply identity, after verifying the Crew session.
create function public.crew_access(p_email text,p_identity uuid,p_week date,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path=crew_private,pg_catalog,pg_temp as $$
declare m members; loc public.locations; live schedule; today date; own jsonb; other jsonb;
 partner_id uuid:=(p_data->>'partner')::uuid; idx int:=(p_data->>'day')::int; kind_name text:=p_data->>'kind';
begin
 select x.* into m from members x join public.employees e on e.id=x.employee and e.location_id=x.site and e.is_active
 where x.email=lower(trim(p_email)) and (x.identity_id is null or x.identity_id=p_identity) for update of x;
 if not found or p_identity is null then raise insufficient_privilege; end if;
 if m.identity_id is null then update members set identity_id=p_identity where employee=m.employee; end if;
 select * into strict loc from public.locations where id=m.site;
 today:=(now() at time zone coalesce(loc.timezone,'America/Chicago'))::date;
 p_week:=coalesce(p_week,today-extract(dow from today)::int);
 if extract(dow from p_week)<>0 then raise exception 'Select a Sunday'; end if;
 select * into live from schedule where site=m.site and week=p_week for share;
 if p_action='availability' then
   if jsonb_typeof(p_data->'hours') is distinct from 'array' or jsonb_array_length(p_data->'hours')<>7 or exists(
    select from jsonb_array_elements(p_data->'hours') a where a<>'null' and (
      jsonb_typeof(a)<>'array' or jsonb_array_length(a)<>2 or coalesce(a->>0,'') !~ '^[0-9]{1,4}$'
      or coalesce(a->>1,'') !~ '^[0-9]{1,4}$' or (a->>0)::int>=(a->>1)::int or (a->>1)::int>1440))
   then raise exception 'Invalid availability'; end if;
   update members set availability=p_data->'hours' where employee=m.employee returning * into m;
 elsif p_action='ack' then
   if live.revision is null or live.revision is distinct from (p_data->>'revision')::int then raise exception 'Reload schedule'; end if;
   insert into ack values(m.site,p_week,m.employee,live.revision,now()) on conflict do nothing;
 elsif p_action='request' then
   if idx not between 0 and 6 or idx is null or p_week+idx<today or p_week+idx>today+365
     or kind_name not in ('Cover','Swap','Time off','Change') or kind_name is null
     or (partner_id is not null)<>(kind_name in ('Cover','Swap'))
     or (kind_name<>'Time off' and (live.revision is null or live.revision is distinct from (p_data->>'revision')::int))
   then raise exception 'Check date or schedule'; end if;
   own:=crew_private.times(live.shifts,idx,m.employee);
   other:=crew_private.times(live.shifts,idx,partner_id);
   if (kind_name<>'Time off' and own='[]'::jsonb)
     or (partner_id is not null and (partner_id=m.employee or not exists(select from members x join public.employees e
      on x.employee=e.id and x.site=e.location_id and e.is_active where x.employee=partner_id and x.site=m.site)
      or (kind_name='Cover' and other<>'[]'::jsonb) or (kind_name='Swap' and (other='[]'::jsonb or other=own))))
   then raise exception 'Invalid exchange'; end if;
   if exists(select from requests where employee=m.employee and week=p_week and day=idx and status in ('Offered','Pending'))
   then raise exception 'Existing request'; end if;
   insert into requests(site,week,employee,partner,day,kind,note,status,original)
   values(m.site,p_week,m.employee,partner_id,idx,kind_name,left(coalesce(p_data->>'note',''),400),
     case when partner_id is null then 'Pending' else 'Offered' end,jsonb_build_array(own,other));
 elsif p_action in ('accept','reject','cancel') then
   update requests set status=case p_action when 'accept' then 'Pending' when 'reject' then 'Declined' else 'Cancelled' end
   where site=m.site and week=p_week and id=(p_data->>'id')::uuid and
    ((p_action='cancel' and employee=m.employee and status in ('Offered','Pending')) or
     (p_action<>'cancel' and partner=m.employee and status='Offered'));
   if not found then raise exception 'Request changed'; end if;
 elsif p_action is distinct from 'read' then raise exception 'Unknown action'; end if;
 return jsonb_build_object('week',p_week,'today',today,'id',m.employee,'availability',m.availability,
  'location',jsonb_build_object('name',loc.name,'code',loc.site_code,'timezone',loc.timezone,'operating_hours_override',loc.operating_hours_override),
  'network',(select value from public.app_settings where key='operating_hours'),
  'revision',live.revision,'published',live.published_at,'shifts',crew_private.project(m.site,live.shifts),
  'ack',exists(select from ack where site=m.site and week=p_week and employee=m.employee and revision=live.revision),
  'team',(select jsonb_agg(jsonb_build_object('id',e.id,'name',e.name,'linked',x.employee is not null) order by e.name)
   from public.employees e left join members x on e.id=x.employee and x.site=m.site where e.location_id=m.site and e.is_active),
  'requests',coalesce((select jsonb_agg(to_jsonb(r)-'reviewed_by' order by created_at desc) from requests r
    where site=m.site and week=p_week and m.employee in (employee,partner)),'[]'));
end $$;
revoke all on function public.crew_access(text,uuid,date,text,jsonb) from public,anon,authenticated;
grant execute on function public.crew_access(text,uuid,date,text,jsonb) to service_role;
commit;
