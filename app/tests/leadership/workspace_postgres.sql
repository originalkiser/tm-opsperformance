-- Isolated PostgreSQL fixture. Do not run against a deployed project.
create role anon;
create role authenticated;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid
$$;
grant usage on schema auth to authenticated;
create schema configuration_private;
create function configuration_private.is_super_admin(p_actor uuid) returns boolean language sql stable as $$
  select p_actor='00000000-0000-4000-8000-000000000001'::uuid
$$;
create table public.locations (
  id uuid primary key, name text not null, market text, site_code text, timezone text,
  show_budget_tracking boolean, show_ownership_tools boolean, exclude_from_reporting boolean
);
create table public.user_profiles (id uuid primary key, role text, name text, is_active boolean, deleted_at timestamptz, location_id uuid);
create table public.manager_locations (manager_id uuid, location_id uuid);
insert into public.locations values
 ('10000000-0000-4000-8000-000000000001','North Site','North','1001','America/Chicago',true,true,false),
 ('10000000-0000-4000-8000-000000000002','South Site','South','1002','America/Chicago',true,true,false),
 ('10000000-0000-4000-8000-000000000003','North Site 2','North','1003','America/Chicago',true,true,false);
insert into public.user_profiles values
 ('00000000-0000-4000-8000-000000000001','admin','Network leader',true,null,null),
 ('00000000-0000-4000-8000-000000000002','admin','North site leader',true,null,null),
 ('00000000-0000-4000-8000-000000000003','admin','North market leader',true,null,null),
 ('00000000-0000-4000-8000-000000000004','store','North GM',true,null,'10000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000005','store','South GM',true,null,'10000000-0000-4000-8000-000000000002'),
 ('00000000-0000-4000-8000-000000000006','store','North GM 2',true,null,'10000000-0000-4000-8000-000000000003'),
 ('00000000-0000-4000-8000-000000000007','admin','Unassigned Admin',true,null,null);
insert into public.manager_locations values
 ('00000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000001'),
 ('00000000-0000-4000-8000-000000000003','10000000-0000-4000-8000-000000000003');
