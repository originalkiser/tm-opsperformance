begin;
-- Only install on a project with no competing Data API hook.
do $$
begin
 if exists (select from pg_db_role_setting s, unnest(s.setconfig) c
   where s.setrole in (0,'authenticator'::regrole) and c like 'pgrst.db_pre_request=%')
 then raise exception 'Review existing PostgREST pre-request hook before installation'; end if;
end $$;

create table configuration_private.impersonation_owner (
 singleton boolean primary key default true check (singleton),
 user_id uuid not null references auth.users(id) on delete cascade
);
create table configuration_private.impersonations (
 id uuid primary key default gen_random_uuid(),
 actor uuid not null, target uuid not null check (target <> actor),
 login uuid not null, started_at timestamptz not null default now(),
 expires_at timestamptz not null default now() + interval '30 minutes',
 ended_at timestamptz
);
create table configuration_private.impersonation_requests (
 impersonation_id uuid not null references configuration_private.impersonations,
 requested_at timestamptz not null default clock_timestamp(),
 method text not null, endpoint text not null
);
alter table configuration_private.impersonation_owner enable row level security;
alter table configuration_private.impersonations enable row level security;
alter table configuration_private.impersonation_requests enable row level security;
revoke all on configuration_private.impersonation_owner, configuration_private.impersonations,
 configuration_private.impersonation_requests from public, anon, authenticated, service_role;

-- Preserve the existing checks and prevent another administrator taking
-- control of the owner's login via a password reset or email change.
create or replace function public.authorize_admin_user_action(p_target uuid) returns boolean
language sql security definer set search_path='' as $$
 select configuration_private.authorize_admin_user_action(p_target)
   and not exists (select from configuration_private.impersonation_owner
     where user_id=p_target and user_id is distinct from auth.uid())
$$;
revoke all on function public.authorize_admin_user_action(uuid) from public,anon,service_role;
grant execute on function public.authorize_admin_user_action(uuid) to authenticated;

create function public.can_impersonate() returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
   select from configuration_private.impersonation_owner o
   join auth.users u on u.id=o.user_id
   join auth.sessions s on s.user_id=o.user_id
   join public.user_profiles p on p.id=o.user_id
   where o.user_id=auth.uid() and s.id::text=auth.jwt()->>'session_id'
     and (s.not_after is null or s.not_after>now())
     and u.deleted_at is null and u.email_confirmed_at is not null
     and (u.banned_until is null or u.banned_until<=now())
     and p.role='admin' and p.is_active and p.deleted_at is null
 )
$$;

create function configuration_private.valid_target(candidate uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (select from public.user_profiles p join auth.users u on u.id=p.id
  where p.id=candidate and p.id<>auth.uid() and p.is_active and p.deleted_at is null
    and p.role in ('store','admin') and u.deleted_at is null
    and (u.banned_until is null or u.banned_until<=now()))
$$;

create function public.start_impersonation(candidate uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 if not public.can_impersonate() or not configuration_private.valid_target(candidate) then
   raise insufficient_privilege using message='Impersonation unavailable';
 end if;
 insert into configuration_private.impersonations(actor,target,login)
 values(auth.uid(),candidate,(auth.jwt()->>'session_id')::uuid)
 returning jsonb_build_object('id',id,'target',target,'expires',expires_at) into result;
 return result;
end $$;

create function public.stop_impersonation(ticket uuid) returns void
language sql security definer set search_path='' as $$
 update configuration_private.impersonations set ended_at=now()
 where id=ticket and actor=auth.uid() and login::text=auth.jwt()->>'session_id' and ended_at is null
$$;

create function configuration_private.resolve_impersonation(ticket uuid, method text, endpoint text)
returns uuid language plpgsql security definer set search_path='' as $$
declare candidate uuid;
begin
 select target into candidate from configuration_private.impersonations
 where id=ticket and actor=auth.uid() and login::text=auth.jwt()->>'session_id'
   and ended_at is null and expires_at>now();
 if candidate is null or not public.can_impersonate() or not configuration_private.valid_target(candidate) then
   raise insufficient_privilege using message='Impersonation expired or unavailable. Stop impersonating.';
 end if;
 -- Stable RPCs can also run in read-only transactions. Record mutation-capable requests without bodies.
 if current_setting('transaction_read_only')='off' and method not in ('GET','HEAD','OPTIONS') then
   insert into configuration_private.impersonation_requests values(ticket,clock_timestamp(),method,left(endpoint,180));
 end if;
 return candidate;
end $$;

-- Only this transaction sees the target. Do not copy the owner's metadata, email or assurance level.
create function public.impersonation_pre_request() returns void
language plpgsql security definer set search_path='' as $$
declare
 marker text := nullif(current_setting('request.headers',true),'')::jsonb->>'x-tm-impersonation';
 candidate uuid;
begin
 if marker is null then return; end if;
 candidate := configuration_private.resolve_impersonation(marker::uuid,
   current_setting('request.method'),current_setting('request.path'));
 perform set_config('request.jwt.claims',jsonb_build_object('sub',candidate,'role','authenticated',
   'aal','aal1','is_anonymous',false)::text,true);
 perform set_config('request.jwt.claim.sub',candidate::text,true);
end $$;

-- A startup probe must see the effective ID before mounting any account screens.
create function public.impersonation_identity() returns uuid
language sql stable security invoker set search_path='' as $$ select auth.uid() $$;

-- The checklist Edge Function authenticates the original JWT and resolves its own action.
create function public.impersonated_checklist_actor(ticket uuid, action text) returns uuid
language sql security definer set search_path='' as $$
 select configuration_private.resolve_impersonation(ticket,'POST','checklist-access/' || action)
$$;
revoke all on function configuration_private.valid_target(uuid),
 configuration_private.resolve_impersonation(uuid,text,text),public.impersonation_pre_request(),
 public.can_impersonate(),public.start_impersonation(uuid),public.stop_impersonation(uuid),
 public.impersonation_identity(),public.impersonated_checklist_actor(uuid,text)
 from public,anon,authenticated,service_role;
grant execute on function public.impersonation_pre_request() to anon,authenticated,service_role;
grant execute on function public.can_impersonate(),public.start_impersonation(uuid),public.stop_impersonation(uuid),
 public.impersonation_identity(),public.impersonated_checklist_actor(uuid,text) to authenticated;
alter role authenticator set pgrst.db_pre_request = 'public.impersonation_pre_request';
notify pgrst,'reload config';
notify pgrst,'reload schema';
commit;
