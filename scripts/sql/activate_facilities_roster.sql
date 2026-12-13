-- Operator-only, one-time activation after both migrations. Never included in the client.
-- Match the approved sign-ins by SHA-256 of lowercase email, then bind grants to user IDs.
-- Stop on any mismatch. Do not revoke or change other users.
do $roster$
declare
  approved text[] := array[
    'ee221e8dc92b22a613bdd5a4c3735e91c427130cc93c885c8fa63ce0f6775990',
    'abdcfe0a4c9379778c63050e25be8cdcfa536a777d2b950779cb456e0ecf5afd',
    '722b2abef16b9cc364c82fa9c7a0b8e4d1b52ef6a5d4eeed740b250790e5179e',
    'fe4ff18f37e432eb2736191aea3d9ae311b6c163a76cee1c389d7cb597705740',
    'cd18ab80aeb3b9d2386031dace40d181be40e0aee241128d036ebc3061ec2028',
    '1107349dc1311e0ef5f25a89ac498e5deb9685770d7d1d2d41147c877efe6f3a'
  ];
  admins uuid[];
  manager uuid;
begin
  perform 1 from auth.users u join public.user_profiles p on p.id=u.id
    where encode(sha256(convert_to(lower(u.email),'UTF8')),'hex')=any(approved) for update of u,p;
  with matches as (
    select encode(sha256(convert_to(lower(u.email),'UTF8')),'hex') digest,p.id from auth.users u join public.user_profiles p on p.id=u.id
    where u.deleted_at is null and u.email_confirmed_at is not null and (u.banned_until is null or u.banned_until<now())
      and p.is_active and p.deleted_at is null and lower(p.email)=lower(u.email) and p.role in ('admin','store')
  )
  select array_agg(distinct id) filter(where digest=any(approved[1:5])),
    (select id from matches where digest=approved[6])
    into admins,manager from matches;
  if cardinality(admins) is distinct from 5 or manager is null or manager=any(admins) then
    raise exception 'Six distinct active confirmed sign-ins with matching profiles are required';
  end if;
  if exists(select from configuration_private.super_admins where not (user_id=any(admins))) then
    raise exception 'Unexpected existing Super Admin. Review membership before continuing';
  end if;
  update public.user_profiles set role='admin' where id=any(admins) and role<>'admin';
  insert into configuration_private.super_admins(user_id) select unnest(admins) on conflict do nothing;
  insert into configuration_private.leadership_super_scope(user_id) select unnest(admins) on conflict do nothing;
  insert into facilities_private.managers(user_id) values(manager) on conflict do nothing;
  if exists(select from unnest(admins) a where not configuration_private.is_super_admin(a))
    or not public.pm_service_enabled() then raise exception 'Access validation failed'; end if;
end $roster$;
