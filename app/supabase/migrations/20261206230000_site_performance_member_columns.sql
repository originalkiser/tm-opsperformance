begin;

-- Extend the existing layout allowlist. Keep the stored layout and function grants.
create or replace function public.site_performance_company_layout(p_layout jsonb default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  allowed boolean;
  result jsonb;
  keys text[] := array['name','tw','mw','ms','opp','gr','p_mix','conversion','nm','rank','revenue','members',
    'revenuePct','planPct','growth','expectedGrowth','rating','score','retailRevenue','memberRevenue','target','comparison','rpc','retailMix','redeemMix','seller',
    'netNewDaily','memberGrowthPct'];
begin
  if not exists(select 1 from public.user_profiles p where p.id=actor and p.is_active and p.deleted_at is null
    and p.role in ('admin','store','area_manager')) then
    raise exception 'Active reporting access required' using errcode='42501';
  end if;
  allowed := configuration_private.is_super_admin(actor);
  if p_layout is not null then
    if not allowed then raise exception 'Super Admin required' using errcode='42501'; end if;
    perform 1 from configuration_private.super_admins where user_id=actor for share;
    if not configuration_private.is_super_admin(actor) then raise exception 'Super Admin required' using errcode='42501'; end if;
    if jsonb_typeof(p_layout) is distinct from 'object' or octet_length(p_layout::text)>4000
      or p_layout-array['order','hidden','sort'] <> '{}'::jsonb
      or jsonb_typeof(p_layout->'order') is distinct from 'array'
      or jsonb_typeof(p_layout->'hidden') is distinct from 'array'
      or jsonb_typeof(p_layout->'sort') is distinct from 'object'
      or (p_layout->'sort')-array['col','dir'] <> '{}'::jsonb
      or coalesce(p_layout#>>'{sort,dir}','') not in ('asc','desc')
      or not coalesce((p_layout#>>'{sort,col}')=any(keys),false)
      or p_layout->'order'->>0 is distinct from 'name'
      or p_layout->'hidden' ? 'name' then raise exception 'Invalid Site Performance layout'; end if;
    if jsonb_array_length(p_layout->'order')>cardinality(keys)
      or jsonb_array_length(p_layout->'hidden')>=cardinality(keys)
      or exists(select 1 from jsonb_array_elements_text((p_layout->'order')||(p_layout->'hidden')) as entry(key)
        where key is null or not key=any(keys)) then raise exception 'Invalid Site Performance columns'; end if;
    update configuration_private.site_performance_layout set layout=p_layout,updated_at=statement_timestamp(),updated_by=actor;
  end if;
  select layout into result from configuration_private.site_performance_layout where singleton;
  return jsonb_build_object('layout',result,'can_set',allowed);
end;
$$;

commit;
