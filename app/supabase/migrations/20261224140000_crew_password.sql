begin;
set local lock_timeout='3s';

-- No pilot sites by default. Only the database operator can change this list.
create table crew_private.password_sites(
 site uuid primary key references public.locations(id),
 origin text not null check(origin ~ '^https://[a-z0-9.-]+$'),
 email_ready boolean not null default false
);
create table crew_private.passwords(
 employee uuid primary key references crew_private.members(employee) on delete cascade,
 username text unique not null,
 subject uuid unique not null default gen_random_uuid(),
 version uuid not null default gen_random_uuid(),
 verifier text not null, salt text, temporary_until timestamptz,
 attempts int not null default 0, window_start timestamptz not null default now(),
 session_hash text unique, expires timestamptz,
 check ((salt is null) = (temporary_until is not null))
);
create table crew_private.password_events(
 employee uuid not null, manager uuid not null, site uuid not null,
 operation text not null, occurred_at timestamptz not null default now()
);
alter table crew_private.password_sites enable row level security;
alter table crew_private.passwords enable row level security;
alter table crew_private.password_events enable row level security;
revoke all on crew_private.password_sites,crew_private.passwords,crew_private.password_events
 from public,anon,authenticated,service_role;

-- Internal, non-deliverable member key. No Auth user, Ops profile or email claim.
-- The existing Crew dispatcher rechecks active employment and site on every call.
create function public.crew_credentials(p_site uuid,p_action text,p_employee uuid default null,p_email text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare cfg crew_private.password_sites; c crew_private.passwords; secret text; address text;
begin
 if auth.uid() is null or labor_planner_private.site_role(p_site) is null
    or public.can_maintain_employee_roster(p_site) is not true then raise insufficient_privilege; end if;
 select * into cfg from crew_private.password_sites where site=p_site for share;
 if p_action='status' then
   return jsonb_build_object('url',cfg.origin,'emailReady',cfg.email_ready,'accounts',
     coalesce((select jsonb_object_agg(m.employee,jsonb_build_object('username',p.username,
       'temporary',p.salt is null,'expired',coalesce(p.temporary_until<=now(),false)))
       from crew_private.members m join crew_private.passwords p using(employee) where m.site=p_site),'{}'));
 end if;
 if cfg.site is null or not exists(select from public.employees where id=p_employee
   and is_active and location_id=p_site for share) then raise insufficient_privilege; end if;
 perform 1 from crew_private.members where employee=p_employee for update;
 select * into c from crew_private.passwords where employee=p_employee for update;
 if p_action='issue' then
   if exists(select from crew_private.identities where employee=p_employee) then raise insufficient_privilege; end if;
   insert into crew_private.members(employee,site,email,invited_by)
     values(p_employee,p_site,'crew:'||p_employee,auth.uid());
 elsif c.employee is null or not exists(select from crew_private.members where employee=p_employee
       and site=p_site and email='crew:'||p_employee) then raise insufficient_privilege;
 end if;
 insert into crew_private.password_events values(p_employee,auth.uid(),p_site,p_action,now());
 if p_action='email' and cfg.email_ready then
   address:=lower(trim(p_email));
   if address is null or length(address)>254 or address !~ '^[^ @]+@[^ @]+\.[^ @]+$' then raise insufficient_privilege; end if;
   -- The existing reserve_address trigger rejects collisions. Roll back both
   -- operations on failure. The employee and all scheduling rows stay in place.
   update crew_private.members set email=address,identity_id=null,invited_by=auth.uid(),invited_at=now()
     where employee=p_employee;
   delete from crew_private.passwords where employee=p_employee;
   return jsonb_build_object('linked',true);
 end if;
 if p_action not in ('issue','reset') then raise insufficient_privilege; end if;
 secret:=replace(gen_random_uuid()::text,'-','');
 insert into crew_private.passwords(employee,username,verifier,temporary_until)
   values(p_employee,'tm'||left(replace(gen_random_uuid()::text,'-',''),10),
     encode(sha256(convert_to(secret,'UTF8')),'hex'),now()+interval '24 hours')
 on conflict(employee) do update set verifier=excluded.verifier,temporary_until=excluded.temporary_until,
   salt=null,version=gen_random_uuid(),session_hash=null,expires=null,attempts=0,window_start=now()
 returning * into c;
 return jsonb_build_object('username',c.username,'temporary',secret,'until',c.temporary_until);
end $$;
revoke all on function public.crew_credentials(uuid,text,uuid,text) from public,anon,authenticated;
grant execute on function public.crew_credentials(uuid,text,uuid,text) to authenticated;

-- Only the Edge Function may reserve a password attempt, finish a verified
-- attempt or exchange the digest of an opaque session for a schedule operation.
create function public.crew_password_gateway(p_origin text,p_op text,p_args jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c crew_private.passwords; m crew_private.members; emp uuid;
begin
 select p.employee into emp from crew_private.passwords p
 where case when p_op='session' then p.session_hash=p_args->>'digest'
            else p.username=p_args->>'username' end;
 select x.* into m from crew_private.members x join crew_private.password_sites s on s.site=x.site
 join public.employees e on x.employee=e.id and x.site=e.location_id and e.is_active
 where x.employee=emp and x.email='crew:'||emp and s.origin=p_origin for update of x;
 if not found then return null; end if;
 select * into c from crew_private.passwords where employee=emp for update;
 if not found then return null; end if;
 if p_op='session' then
   if c.salt is null or c.session_hash is null or c.session_hash is distinct from p_args->>'digest'
      or c.expires is null or c.expires<=now() then return null; end if;
   if p_args->>'action'='logout' then
     update crew_private.passwords set expires=null,session_hash=null where employee=emp;
     return 'true'::jsonb;
   end if;
   return crew_private.crew_access(m.email,c.subject,(p_args->>'week')::date,p_args->>'action',p_args->'data');
 end if;
 if c.temporary_until<=now() then return null; end if;
 if p_op='attempt' then
   if c.window_start<=now()-interval '15 minutes' then c.attempts:=0; c.window_start:=now(); end if;
   if c.attempts>=5 then return null; end if;
   update crew_private.passwords set attempts=c.attempts+1,window_start=c.window_start where employee=emp;
   return jsonb_build_object('version',c.version,'salt',c.salt,'verifier',c.verifier);
 end if;
 if p_op is distinct from 'finish' or c.version::text is distinct from p_args->>'version'
   or coalesce(p_args->>'digest','') !~ '^[a-f0-9]{64}$' then return null; end if;
 if c.salt is null then
   if coalesce(p_args->>'salt','') !~ '^[a-f0-9]{32}$' or coalesce(p_args->>'verifier','') !~ '^[a-f0-9]{64}$'
     then return null; end if;
   c.salt:=p_args->>'salt'; c.verifier:=p_args->>'verifier';
 end if;
 update crew_private.passwords set attempts=0,temporary_until=null,salt=c.salt,verifier=c.verifier,
   version=gen_random_uuid(),session_hash=p_args->>'digest',expires=now()+interval '12 hours' where employee=emp;
 update crew_private.members set identity_id=c.subject where employee=emp;
 return 'true'::jsonb;
end $$;
revoke all on function public.crew_password_gateway(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.crew_password_gateway(text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;
