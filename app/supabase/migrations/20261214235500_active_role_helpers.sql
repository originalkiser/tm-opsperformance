begin;
set local lock_timeout='3s';
-- Preserve role and site semantics for active accounts. A stale assignment
-- must never be sufficient for an inactive or deleted profile.
create or replace function public.get_user_role() returns text
language sql stable security definer set search_path='' as $$
  select role from public.user_profiles
  where id=auth.uid() and tm_ops_authorization.active_account()
$$;
create or replace function public.current_user_role() returns text
language sql volatile security definer set search_path='' as $$
  select public.get_user_role()
$$;
create or replace function public.user_manages_location(loc_id uuid) returns boolean
language sql volatile security definer set search_path='' as $$
  select tm_ops_authorization.active_account() and (
    exists(select from public.user_profiles where id=auth.uid() and location_id=loc_id)
    or exists(select from public.manager_locations where manager_id=auth.uid() and location_id=loc_id))
$$;
create or replace function public.user_can_edit_location(loc_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select tm_ops_authorization.active_account() and (
    exists(select from public.user_profiles where id=auth.uid() and (role='admin' or location_id=loc_id))
    or exists(select from public.manager_locations where manager_id=auth.uid() and location_id=loc_id))
$$;
create or replace function public.user_can_manage_location(loc_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select tm_ops_authorization.active_account() and (
    exists(select from public.user_profiles where id=auth.uid() and role='admin')
    or exists(select from public.manager_locations where manager_id=auth.uid() and location_id=loc_id))
$$;
do $$
declare f regprocedure;
begin
  foreach f in array array['public.get_user_role()','public.current_user_role()','public.user_manages_location(uuid)','public.user_can_edit_location(uuid)','public.user_can_manage_location(uuid)']::regprocedure[] loop
    if has_function_privilege('anon',f,'execute') or not has_function_privilege('authenticated',f,'execute') then
      raise exception 'Review existing grants on %',f;
    end if;
  end loop;
end $$;
commit;
