-- Keep the private classifier and its permissions; add two exact DRB aliases.
begin;
set local lock_timeout='3s';
do $$ begin
 if (select md5(prosrc) from pg_proc where oid=to_regprocedure('membership_private.tier(text,text)'))
     is distinct from '7b66246bd0997f54343fb0c625d6e47f' then
  raise exception 'Membership tier classifier differs from the reviewed baseline; stop for drift review';
 end if;
end $$;

create or replace function membership_private.tier(system text,product text) returns text
language sql immutable set search_path='' as $$
 select case system when 'DRB' then case lower(btrim(product))
    when 'unl best 3mo sld' then 'best' when 'unl better 3mo sld' then 'better'
    when 'unl police special' then 'non-tier' when 'unl. military sld' then 'best'
    else substring(lower(btrim(product)) from '^unl\. (basic|good|better|best)(?: w\$| int)? sld$') end
  when 'Micrologic' then case lower(btrim(product))
    when 'zbetter blue vet unlimited bogo' then 'best' when 'employee best uwc' then 'best'
    else substring(lower(btrim(product)) from '^(basic|good|better|best)(?: wash unlimited(?: sign up(?: -promo)?)?| - rinsed - 50% off 3 months updated)$') end
  end;
$$;

commit;
