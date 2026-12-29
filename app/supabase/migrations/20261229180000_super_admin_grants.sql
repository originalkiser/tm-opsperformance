begin;
set local lock_timeout='3s';
-- Lets a Super Admin give an existing active Admin the Super Admin capability.
-- Rows without granted_by were provisioned directly by a database operator.
alter table configuration_private.super_admins
 add column granted_by uuid references public.user_profiles(id) on delete set null;

create function public.super_admin_accounts() returns setof uuid
language plpgsql stable security definer set search_path='' as $$
begin
 if not configuration_private.is_super_admin(auth.uid()) then
  raise exception 'Super Admin required' using errcode='42501';
 end if;
 return query select user_id from configuration_private.super_admins;
end;
$$;

create function public.grant_super_admin(p_target uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 -- While impersonating, auth.uid() is the target account, so the grant would be
 -- recorded against someone who did not make it.
 if nullif(current_setting('request.headers',true),'')::jsonb ? 'x-tm-impersonation' then
  raise exception 'Stop impersonating before adding a Super Admin' using errcode='42501';
 end if;
 if not configuration_private.is_super_admin(auth.uid()) then
  raise exception 'Super Admin required' using errcode='42501';
 end if;
 -- Hold the profile so it cannot be demoted or deactivated during the grant.
 perform 1 from public.user_profiles
  where id=p_target and role='admin' and is_active=true and deleted_at is null for share;
 if not found then
  raise exception 'Only an active Admin can become a Super Admin' using errcode='22023';
 end if;
 insert into configuration_private.super_admins(user_id,granted_by) values(p_target,auth.uid())
  on conflict (user_id) do nothing;
end;
$$;

revoke all on function public.super_admin_accounts(),public.grant_super_admin(uuid)
 from public,anon,authenticated,service_role;
grant execute on function public.super_admin_accounts(),public.grant_super_admin(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
