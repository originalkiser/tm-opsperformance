-- Run with psql only against an empty disposable database.
\set ON_ERROR_STOP on
create role authenticator;
create role anon;
create role authenticated;
create role service_role;
create schema auth;
create schema configuration_private;
create function auth.jwt() returns jsonb language sql stable as $$ select current_setting('request.jwt.claims')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt()->>'sub')::uuid $$;
grant usage on schema auth to authenticated;
create table auth.users(id uuid primary key, deleted_at timestamptz,email_confirmed_at timestamptz default now(),banned_until timestamptz);
create table auth.sessions(id uuid primary key,user_id uuid,not_after timestamptz);
create table public.user_profiles(id uuid primary key,role text,is_active boolean default true,deleted_at timestamptz);
create function configuration_private.authorize_admin_user_action(uuid) returns boolean language sql as $$ select true $$;
\ir ../supabase/migrations/20261221140000_owner_impersonation.sql
begin;
insert into auth.users(id) select ('00000000-0000-0000-0000-00000000000'||n)::uuid from generate_series(1,3) n;
insert into auth.sessions(id,user_id) select id,id from auth.users;
insert into user_profiles(id,role) select id,case when right(id::text,1)='2' then 'store' else 'admin' end from auth.users;
insert into configuration_private.impersonation_owner(user_id) values('00000000-0000-0000-0000-000000000001');
create table evidence(owner_id uuid default auth.uid());
alter table evidence enable row level security;
create policy owned on evidence using(owner_id=auth.uid()) with check(owner_id=auth.uid());
grant select,insert on evidence to authenticated;
insert into evidence values ('00000000-0000-0000-0000-000000000001');
set local role authenticated;
set local request.jwt.claims='{"sub":"00000000-0000-0000-0000-000000000003","session_id":"00000000-0000-0000-0000-000000000003"}';
do $$
begin
 assert not public.can_impersonate();
 assert not public.authorize_admin_user_action('00000000-0000-0000-0000-000000000001');
 begin perform public.start_impersonation('00000000-0000-0000-0000-000000000002'); raise exception 'other admin'; exception when insufficient_privilege then null; end;
 begin delete from configuration_private.impersonation_owner; raise exception 'owner writable'; exception when insufficient_privilege then null; end;
end $$;
set local request.jwt.claims='{"sub":"00000000-0000-0000-0000-000000000001","session_id":"00000000-0000-0000-0000-000000000001"}';
do $$ begin
 assert public.can_impersonate();
 begin perform public.start_impersonation(auth.uid()); raise exception 'self'; exception when insufficient_privilege then null; end;
end $$;
select public.start_impersonation('00000000-0000-0000-0000-000000000002')->>'id' as ticket \gset
select set_config('request.headers',jsonb_build_object('x-tm-impersonation', :'ticket')::text,true);
set local request.method='POST';
set local request.path='/evidence';
create function pg_temp.must_deny() returns void language plpgsql as $$
begin perform public.impersonation_pre_request(); raise exception 'accepted invalid ticket'; exception when insufficient_privilege then null; end $$;
savepoint session;
set local request.jwt.claims='{"sub":"00000000-0000-0000-0000-000000000001","session_id":"00000000-0000-0000-0000-000000000003"}';
select pg_temp.must_deny();
rollback to session;
select public.stop_impersonation(:'ticket');
select pg_temp.must_deny();
rollback to session;
reset role;
update configuration_private.impersonations set expires_at=now();
set local role authenticated;
select pg_temp.must_deny();
rollback to session;
reset role;
update user_profiles set is_active=false where role='store';
set local role authenticated;
select pg_temp.must_deny();
rollback to session;
select public.impersonation_pre_request();
insert into evidence default values;
do $$ begin
 assert auth.uid()='00000000-0000-0000-0000-000000000002';
 assert not public.can_impersonate();
 assert (select count(*) from evidence)=1;
 begin insert into evidence values('00000000-0000-0000-0000-000000000001'); raise exception 'write outside scope'; exception when insufficient_privilege then null; end;
end $$;
reset role;
do $$ begin assert (select count(*) from configuration_private.impersonation_requests)=1; end $$;
rollback;
