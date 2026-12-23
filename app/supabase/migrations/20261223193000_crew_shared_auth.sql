begin;
set local lock_timeout='3s';

-- The JWT role is deliberately NOT a Postgres role. No SET ROLE, no membership
-- in authenticated, and no inherited public RPC or Storage rights.
do $$
begin
 if exists(select from pg_roles where rolname='crew_employee') or
    exists(select from crew_private.members where identity_id is not null) or
    not exists(select from pg_trigger where tgrelid='auth.users'::regclass
      and tgname='on_auth_user_created' and tgfoid='public.handle_new_user()'::regprocedure
      and tgtype=5 and tgenabled='O' and tgqual is null)
 then raise exception 'Review existing roles, onboarding or bound identities first'; end if;
end $$;

-- One immutable employee identity per issuer/subject. Employee UUIDs remain
-- authoritative for schedules. A later provider must be explicitly bound.
create table crew_private.identities(
 issuer text not null, subject uuid not null, employee uuid not null references public.employees(id),
 primary key(issuer,subject), unique(issuer,employee)
);
alter table crew_private.identities enable row level security;
revoke all on crew_private.identities from public,anon,authenticated;

-- GoTrue admin creation sets role and app metadata AFTER the initial INSERT.
-- Check the final row before commit. Never act on the original trigger snapshot.
create function crew_private.finish_account() returns trigger language plpgsql
security definer set search_path='' as $$
declare u auth.users; target uuid;
begin
 select * into strict u from auth.users where id=new.id;
 perform pg_advisory_xact_lock(hashtextextended(lower(trim(u.email)),19));
 if u.role='crew_employee' then
   select m.employee into target from crew_private.members m join public.employees e
     on e.id=m.employee and e.location_id=m.site and e.is_active
     where m.email=lower(trim(u.email)) and m.employee::text=u.raw_app_meta_data->>'crew_employee_id'
     for update of m;
   if target is null or exists(select from public.user_profiles where id=u.id)
     or exists(select from pg_roles where rolname='crew_employee')
   then raise insufficient_privilege; end if;
   insert into crew_private.identities values('tm-ops',u.id,target);
 else
   -- Trust only Auth admin invitations and server-controlled provisioning.
   if u.role is distinct from 'authenticated' or u.email is null
     or (u.invited_at is null and u.raw_app_meta_data->>'tm_ops_managed' is distinct from 'true')
     or u.raw_app_meta_data ? 'crew_employee_id'
     or exists(select from crew_private.members where email=lower(trim(u.email)))
   then raise insufficient_privilege; end if;
   -- Preserve the existing Store default for managed Operations users only.
   insert into public.user_profiles(id,name,role,email)
     values(u.id,coalesce(u.raw_user_meta_data->>'name',split_part(u.email,'@',1)),'store',u.email)
     on conflict(id) do update set email=excluded.email;
 end if;
 return null;
end $$;
drop trigger on_auth_user_created on auth.users;
create constraint trigger crew_finish_account after insert on auth.users
 deferrable initially deferred for each row execute function crew_private.finish_account();

create function crew_private.guard_account() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if old.id is distinct from new.id then raise insufficient_privilege; end if;
 if exists(select from crew_private.identities where issuer='tm-ops' and subject=old.id) then
   if (old.role,old.email,old.raw_app_meta_data->>'crew_employee_id')
       is distinct from (new.role,new.email,new.raw_app_meta_data->>'crew_employee_id')
   then raise insufficient_privilege; end if;
 elsif exists(select from public.user_profiles where id=old.id) then
   if new.role='crew_employee' or new.raw_app_meta_data ? 'crew_employee_id' then raise insufficient_privilege; end if;
   if new.email is distinct from old.email then
     perform pg_advisory_xact_lock(hashtextextended(lower(trim(new.email)),19));
     if exists(select from crew_private.members where email=lower(trim(new.email))) then raise insufficient_privilege; end if;
   end if;
 end if;
 return new;
end $$;
create trigger crew_account_guard before update of email,role,raw_app_meta_data,id on auth.users
 for each row execute function crew_private.guard_account();

create function crew_private.guard_profile() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 if exists(select from auth.users where id=new.id and role='crew_employee')
    or exists(select from crew_private.identities where subject=new.id and issuer='tm-ops')
 then raise insufficient_privilege; end if;
 return new;
end $$;
create trigger crew_no_ops_profile before insert or update of id on public.user_profiles
 for each row execute function crew_private.guard_profile();

create function crew_private.reserve_address() returns trigger language plpgsql
security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended(new.email,19));
 if exists(select from auth.users u where lower(trim(u.email))=new.email and
   (u.role is distinct from 'crew_employee' or not exists(select from crew_private.identities i
     where i.issuer='tm-ops' and i.employee=new.employee and i.subject=u.id)))
   or exists(select from crew_private.identities i join auth.users u on i.subject=u.id
     where i.issuer='tm-ops' and i.employee=new.employee and lower(trim(u.email))<>new.email)
 then raise exception 'Address or employee already assigned. Contact an administrator.'; end if;
 return new;
end $$;
create trigger crew_reserve before insert or update of employee,email on crew_private.members
 for each row execute function crew_private.reserve_address();

-- A manager may provision only a previously linked employee at the home wash.
create function public.crew_provision_target(p_site uuid,p_employee uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if labor_planner_private.site_role(p_site) is null or public.can_maintain_employee_roster(p_site) is not true
 then raise insufficient_privilege; end if;
 select jsonb_build_object('email',m.email,'employee',m.employee,'ready',i.subject is not null)
 into result from crew_private.members m join public.employees e on e.id=m.employee
 left join crew_private.identities i on i.employee=m.employee and i.issuer='tm-ops'
 where m.employee=p_employee and m.site=p_site and e.location_id=m.site and e.is_active;
 if result is null then raise insufficient_privilege; end if;
 return result;
end $$;
revoke all on function public.crew_provision_target(uuid,uuid) from public,anon,authenticated;
grant execute on function public.crew_provision_target(uuid,uuid) to authenticated;

-- Internal dispatch only. Don't expose roster membership in an anonymous RPC.
create function public.crew_code_route(p_email text) returns text
language sql stable security definer set search_path='' as $$
 select case when u.email_confirmed_at is null then 'confirm' else 'otp' end
 from crew_private.members m join public.employees e on m.employee=e.id and e.location_id=m.site and e.is_active
 join crew_private.identities i on i.employee=m.employee and i.issuer='tm-ops'
 join auth.users u on u.id=i.subject and lower(trim(u.email))=m.email
 where m.email=lower(trim(p_email)) and u.role='crew_employee' and u.deleted_at is null
 and (u.banned_until is null or u.banned_until<=now()) and u.is_anonymous is false
 and not exists(select from public.user_profiles where id=u.id)
$$;
revoke all on function public.crew_code_route(text) from public,anon,authenticated;
grant execute on function public.crew_code_route(text) to service_role;

-- Retire the email-first gateway. Keep all scheduling logic behind a private
-- function. The sole entry point checks verified account, session and binding.
alter function public.crew_access(text,uuid,date,text,jsonb) set schema crew_private;
revoke all on function crew_private.crew_access(text,uuid,date,text,jsonb) from public,anon,authenticated,service_role;
create function public.crew_session(p_identity uuid,p_session uuid,p_week date,p_action text,p_data jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare addr text;
begin
 if exists(select from pg_roles where rolname='crew_employee') then raise insufficient_privilege; end if;
 select m.email into addr from crew_private.members m
 join crew_private.identities i on i.issuer='tm-ops' and m.employee=i.employee
 join auth.users u on u.id=i.subject and lower(trim(u.email))=m.email
 join auth.sessions s on s.user_id=u.id and s.id=p_session and s.created_at>=m.invited_at
 where u.id=p_identity and u.role='crew_employee' and u.email_confirmed_at is not null
   and u.raw_app_meta_data->>'crew_employee_id'=m.employee::text
   and u.deleted_at is null and u.is_anonymous is false and (u.banned_until is null or u.banned_until<=now())
   and (s.not_after is null or s.not_after>now())
   and not exists(select from public.user_profiles p where p.id=u.id)
 for update of m;
 if not found then raise insufficient_privilege; end if;
 return crew_private.crew_access(addr,p_identity,p_week,p_action,p_data);
end $$;
revoke all on function public.crew_session(uuid,uuid,date,text,jsonb) from public,anon,authenticated;
grant execute on function public.crew_session(uuid,uuid,date,text,jsonb) to service_role;
revoke all on all functions in schema crew_private from public,anon,authenticated;
notify pgrst,'reload schema';
commit;
