create role anon;
create role authenticated;
create schema auth;
create schema configuration_private;
create function auth.uid() returns uuid language sql as $$ select 'eeeeeeee-0000-4444-aaaa-000000000000'::uuid $$;
create table public.locations(id uuid primary key, site_code text,name text,market text,exclude_from_reporting boolean,timezone text);
create table public.user_profiles(id uuid primary key,role text,is_active boolean,deleted_at timestamptz, location_id uuid);
create table public.manager_locations(manager_id uuid,location_id uuid);
create function configuration_private.is_super_admin(uuid) returns boolean language sql as $$ select coalesce(current_setting('fixture.admin',true),'yes')='yes' and not exists(select from public.user_profiles where role='store') $$;
