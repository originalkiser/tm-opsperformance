begin;
set local lock_timeout='3s';
set local statement_timeout='15s';

-- Printed store codes are saved only as a hash, so they cannot be shown again.
-- Each store gets one extra code that signed-in managers can bring up on screen.
-- It opens the same grant as the printed code. It stops working when an Admin
-- replaces or disables the store's QR, because the generation no longer matches.
create table checklist_private.qr_display_codes (
 grant_id uuid primary key references checklist_private.qr_grants(id) on delete cascade,
 generation integer not null,
 token text not null check(token ~ '^[a-f0-9]{64}$'),
 token_hash text not null unique,
 created_at timestamptz not null default clock_timestamp()
);
alter table checklist_private.qr_display_codes enable row level security;
revoke all on checklist_private.qr_display_codes from public,anon,authenticated,service_role;

do $patch$
declare
  definition text := pg_get_functiondef('checklist_private.access_action(uuid,text,text,jsonb)'::regprocedure);
  needle constant text := 'where token_hash=p_hash and is_active for share;';
begin
  if array_length(string_to_array(definition,needle),1) is distinct from 2 then
    raise exception 'Review installed checklist access before adding on-screen store codes';
  end if;
  execute replace(definition,needle,$new$where (token_hash=p_hash or exists(
    select 1 from checklist_private.qr_display_codes d
    where d.grant_id=qr_grants.id and d.generation=qr_grants.generation and d.token_hash=p_hash)) and is_active for share;$new$);
end $patch$;

create function public.store_checklist_qr(p_location uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  g checklist_private.qr_grants;
  code text;
begin
  if not exists(select 1 from public.user_profiles p where p.id=auth.uid() and p.is_active
      and p.deleted_at is null and p.role in ('admin','store'))
     or checklist_private.assigned(p_location,auth.uid()) is not true then
    raise exception 'Assigned location required' using errcode='42501';
  end if;
  -- Serialize with replace, disable and other managers opening the code.
  select * into g from checklist_private.qr_grants where location_id=p_location for no key update;
  -- Only an Admin can turn QR access on, so a disabled store stays disabled.
  if g.id is null or not g.is_active then return jsonb_build_object('active',false); end if;
  select d.token into code from checklist_private.qr_display_codes d
    where d.grant_id=g.id and d.generation=g.generation;
  if code is null then
    code := replace(gen_random_uuid()::text||gen_random_uuid()::text,'-','');
    insert into checklist_private.qr_display_codes(grant_id,generation,token,token_hash)
      values(g.id,g.generation,code,encode(sha256(convert_to(code,'UTF8')),'hex'))
      on conflict(grant_id) do update set generation=excluded.generation,token=excluded.token,
        token_hash=excluded.token_hash,created_at=clock_timestamp();
  end if;
  return jsonb_build_object('active',true,'token',code);
end;
$$;
revoke all on function public.store_checklist_qr(uuid) from public,anon,authenticated,service_role;
grant execute on function public.store_checklist_qr(uuid) to authenticated;
notify pgrst,'reload schema';
commit;
