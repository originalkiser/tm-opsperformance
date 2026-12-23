begin;
set local lock_timeout = '3s';

-- The menu capability and board, save and group operations share this gate.
-- Keep the separate facilities roster intact for routing and payroll scope.
create or replace function facilities_private.allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_profiles p
    where p.id = auth.uid() and p.is_active and p.deleted_at is null
      and (p.role = 'admin' or (p.role = 'store' and exists (
        select 1 from facilities_private.managers m where m.user_id = p.id
      )))
  )
$$;
revoke all on function facilities_private.allowed() from public, anon, authenticated;

commit;
