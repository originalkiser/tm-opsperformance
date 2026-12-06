begin;

-- The current projection already validates the original site, saved row ordinal,
-- blank description, quantity, and extended amount before using the printed price.
insert into pos_import_private.mla_verified_blank_signup_prices values
 ('5a7a7fe43efab9adce358f862a5742d86aae8e683d884a479a886b348a51500f','1528',1,1,4000,4000),
 ('bdf4c4cd2886e4ae3f595e34a754675237677035498dcc0b15e5a32ef554acdb','1512',1,1,4000,4000);

-- Corrections replayed from the four SHA-verified Jackson originals. Store only
-- previously unavailable reporting metrics, leaving original revisions and checkpoints immutable.
create table pos_import_private.mla_verified_financial_corrections (
  file_sha256 text primary key check(file_sha256 ~ '^[0-9a-f]{64}$'),
  total_cents integer not null,
  wash_count jsonb,
  correction jsonb not null check(jsonb_typeof(correction)='object' and not correction ? 'total'),
  resolved_warnings text[] not null
);
alter table pos_import_private.mla_verified_financial_corrections enable row level security;
revoke all on pos_import_private.mla_verified_financial_corrections from public,anon,authenticated,service_role;

insert into pos_import_private.mla_verified_financial_corrections values
 -- Jackson 2026-11-29 daily
 ('c4cfddee0379e5c3a989750616e114e72ca28bb919d6cb6bb94498c31a3d5b41',191450,
  '{"source":"unavailable","reported":null,"calculated":null,"washSales":null,"signupCount":null,"redemptions":13,"confirmedZero":false,"summaryQuantity":13}',
  '{"member":191450,"retail":0,"washes":13,"opportunities":0,"overrides":0,"memberships":0,"basicSold":0,"goodSold":0,"betterSold":0,"bestSold":0,"premiumSold":0,"unclassifiedSold":0,"premiumRetail":0,"eligibleRetail":0}',
  array['Micrologic wash sales total: missing quantity.','New membership quantity is missing or differs from the signup subtotal.','Total Washes unavailable. Car Count Total and supported calculation inputs are missing or invalid.','Qualifying wash overrides are unavailable because source subtotals or detail are incomplete.','Incomplete unlimited signup source detail.','Retail purchase mix has incomplete or unverified source items.']),
 -- Jackson 2026-12-03 daily
 ('5a7a7fe43efab9adce358f862a5742d86aae8e683d884a479a886b348a51500f',334150,
  '{"source":"unavailable","reported":null,"calculated":null,"washSales":19,"signupCount":null,"redemptions":119,"confirmedZero":false,"summaryQuantity":138}',
  '{"member":303150,"retail":31000,"washes":138,"opportunities":18,"memberships":0,"basicSold":0,"goodSold":0,"betterSold":0,"bestSold":0,"premiumSold":0,"unclassifiedSold":0}',
  array['New membership quantity is missing or differs from the signup subtotal.','Total Washes unavailable. Car Count Total and supported calculation inputs are missing or invalid.','Incomplete unlimited signup source detail.']),
 -- Jackson 2026-12-04 daily
 ('bdf4c4cd2886e4ae3f595e34a754675237677035498dcc0b15e5a32ef554acdb',301800,
  null,
  '{"member":261800,"retail":40000}',
  array['Unclassified Micrologic refund or adjustment.']),
 -- Jackson 2026-12-06 MTD
 ('5a2000ad5fc2bac6fe836534634c559fd5a9d5085799b71eb227f60d944a7ec7',1704599,
  null,
  '{"member":1447999,"retail":256600}',
  array['Unclassified Micrologic refund or adjustment.']);

create or replace function pos_import_private.mla_financial_projection(p_document jsonb,p_sha text,p_site text)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  result jsonb := p_document;
  m jsonb := p_document->'metrics';
  signup jsonb := p_document#>'{sources,memberships}';
  redeem jsonb := p_document#>'{sources,report,unclassifiedRedemptions}';
  corrected jsonb;
  raw_count integer;
  house_sales integer := 0;
  best_sales integer := 0;
  house_redemptions integer := 0;
  sold_unknown integer := (m->>'unclassifiedSold')::integer;
  redeem_unknown integer := (m->>'unclassifiedRedeemed')::integer;
begin
  if jsonb_typeof(signup)='array'
    and (m->>'memberships')::integer = (p_document#>>'{sources,washCount,signupCount}')::integer
    and (m->>'bestSold') is not null
    and not exists(select 1 from jsonb_array_elements(signup) x where x ? 'unitPrice' or jsonb_typeof(x->'quantity') is distinct from 'number') then
    select coalesce(sum((x.item->>'quantity')::integer),0),
      coalesce(sum((x.item->>'quantity')::integer) filter(where membership_private.is_beaches_house_account(x.item->>'label')),0),
      coalesce(sum(e.quantity) filter(where nullif(btrim(x.item->>'label'),'') is null),0)
    into raw_count,house_sales,best_sales
    from jsonb_array_elements(signup) with ordinality x(item,position)
    left join pos_import_private.mla_verified_blank_signup_prices e on e.file_sha256=p_sha and e.site_code=p_site
      and e.source_ordinal=x.position and e.amount_cents=(x.item->>'amount')::bigint and e.quantity=(x.item->>'quantity')::integer;
    if raw_count=(m->>'memberships')::integer and house_sales>=0 and best_sales>=0
      and house_sales+best_sales between 1 and sold_unknown and house_sales<=(m->>'memberships')::integer then
      sold_unknown:=sold_unknown-house_sales-best_sales;
      m:=m||jsonb_build_object('memberships',(m->>'memberships')::integer-house_sales,
        'unclassifiedSold',sold_unknown,'bestSold',(m->>'bestSold')::integer+best_sales,
        'premiumSold',(m->>'premiumSold')::integer+best_sales);
    end if;
  end if;

  -- Largo was already a supported Non-Tier alias. Move only source rows
  -- explicitly stored as unclassified at another site.
  if jsonb_typeof(redeem)='array' and redeem_unknown>0 and p_document#>>'{quality,nonTierRedeemed}' is not null then
    select coalesce(sum((x->>'quantity')::integer),0) into house_redemptions from jsonb_array_elements(redeem) x
      where membership_private.is_beaches_house_account(x->>'label');
    if house_redemptions between 1 and redeem_unknown then
      m:=m||jsonb_build_object('unclassifiedRedeemed',redeem_unknown-house_redemptions);
      result:=jsonb_set(result,'{quality,nonTierRedeemed}',
        to_jsonb((p_document#>>'{quality,nonTierRedeemed}')::integer+house_redemptions),false);
    end if;
  end if;
  select e.correction into corrected
  from pos_import_private.mla_verified_financial_corrections e
  where p_site='1532' and e.file_sha256=p_sha and e.total_cents=(m->>'total')::integer
    and m->>'member' is null and m->>'retail' is null
    and (e.wash_count is null or e.wash_count=p_document#>'{sources,washCount}')
    and not exists(select 1 from jsonb_object_keys(e.correction) k where m->>k is not null);
  if corrected is not null then
    m:=m||corrected;
    if corrected ? 'memberships' then
      result:=jsonb_set(result,'{quality,nonTierSold}','0'::jsonb,false);
      result:=jsonb_set(result,'{sources,washCount}',(result#>'{sources,washCount}') ||
        jsonb_build_object('source','calculated','calculated',corrected->'washes',
          'washSales',(corrected->>'washes')::integer-(m->>'redemptions')::integer,'signupCount',0,'confirmedZero',true),false);
    end if;
    result:=jsonb_set(result,'{warnings}',(
      select coalesce(jsonb_agg(w order by position),'[]'::jsonb)
      from jsonb_array_elements(result->'warnings') with ordinality x(w,position)
      where not exists (select 1 from pos_import_private.mla_verified_financial_corrections e
        where e.file_sha256=p_sha and w#>>'{}'=any(e.resolved_warnings))
    ),false);
  end if;
  if m is not distinct from p_document->'metrics' then return p_document; end if;
  result:=jsonb_set(result,'{metrics}',m,false);
  if jsonb_typeof(p_document->'warnings')='array' then
    result:=jsonb_set(result,'{warnings}',(select coalesce(jsonb_agg(w order by position),'[]'::jsonb)
      from jsonb_array_elements(result->'warnings') with ordinality x(w,position)
      where not (house_sales>0 and membership_private.is_beaches_house_account(regexp_replace(w#>>'{}','^Unclassified new membership: ','')))
        and not (best_sales>0 and sold_unknown=0 and w#>>'{}'='Unclassified new membership: (blank item)')
        and not (house_redemptions>0 and (m->>'unclassifiedRedeemed')::integer=0
          and w#>>'{}'='Redemption tier mix is incomplete or unclassified.')),false);
  end if;
  return result;
end;
$$;

commit;
