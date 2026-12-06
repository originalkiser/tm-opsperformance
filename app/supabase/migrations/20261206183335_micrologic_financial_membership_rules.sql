begin;
set local lock_timeout='3s';

-- Historical financial documents omitted Avg Price. These rows are supported
-- by original workbooks whose file hash, site, ordinal and saved row match.
create table pos_import_private.mla_verified_blank_signup_prices (
  file_sha256 text not null check(file_sha256 ~ '^[0-9a-f]{64}$'),
  site_code text not null check(site_code ~ '^[0-9]{4}$'),
  source_ordinal integer not null check(source_ordinal>0),
  quantity integer not null check(quantity>0),
  amount_cents bigint not null,
  unit_price_cents integer not null check(unit_price_cents=4000),
  primary key(file_sha256,site_code,source_ordinal)
);
alter table pos_import_private.mla_verified_blank_signup_prices enable row level security;
revoke all on pos_import_private.mla_verified_blank_signup_prices from public,anon,authenticated,service_role;

insert into pos_import_private.mla_verified_blank_signup_prices values
 ('5a2000ad5fc2bac6fe836534634c559fd5a9d5085799b71eb227f60d944a7ec7','1528',1,1,4000,4000),
 ('5a2000ad5fc2bac6fe836534634c559fd5a9d5085799b71eb227f60d944a7ec7','1512',1,1,4000,4000),
 ('6e68c77c76197061d976fa83aa69807b5ba0ebe4d6735a1fd4a33c3860390054','1528',1,1,4000,4000),
 ('6e68c77c76197061d976fa83aa69807b5ba0ebe4d6735a1fd4a33c3860390054','1512',1,1,4000,4000),
 ('663e44f91df4399e73979106ff042a53bf1d1d7faeaa504c585e26793dc145d7','1529',1,1,4000,4000),
 ('a19c3b590c5a4256e37940ff81181fee60f9183d56f9cecf6d6f94cff374f490','1528',1,1,4000,4000),
 ('c2db1f558d0e7a47b7483885112470c9f64c59e380849bf292e70dc862a8ef9e','1512',1,1,4000,4000),
 ('4c28c75bce1d37c41d761c5e8a3dbba8464ab582c5c753ecaa93e5e24cc7ec24','1529',1,1,4000,4000),
 ('1ab72aee0381acb698cb2a8902b9b550a31bd34b6cfc68af76c1f4e17080787e','1529',1,1,4000,4000),
 ('a6761eccae929859ec25723c1562d83ffe53384622beba661e90c3995017a12a','1529',1,1,4000,4000);

create function membership_private.is_beaches_house_account(p_product text)
returns boolean language sql immutable set search_path='' as $$
  select coalesce(lower(regexp_replace(btrim(p_product),'[[:space:]]+',' ','g'))='beaches usa house acct',false);
$$;

-- Reprocess for reporting from the immutable original document. New imports
-- already apply the signup rule and include the printed unit-price field.
create function pos_import_private.mla_financial_projection(p_document jsonb,p_sha text,p_site text)
returns jsonb language plpgsql stable set search_path='' as $$
declare
  result jsonb := p_document;
  m jsonb := p_document->'metrics';
  signup jsonb := p_document#>'{sources,memberships}';
  redeem jsonb := p_document#>'{sources,report,unclassifiedRedemptions}';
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
  if m is not distinct from p_document->'metrics' then return p_document; end if;
  result:=jsonb_set(result,'{metrics}',m,false);
  if jsonb_typeof(p_document->'warnings')='array' then
    result:=jsonb_set(result,'{warnings}',(select coalesce(jsonb_agg(w order by position),'[]'::jsonb)
      from jsonb_array_elements(p_document->'warnings') with ordinality x(w,position)
      where not (house_sales>0 and membership_private.is_beaches_house_account(regexp_replace(w#>>'{}','^Unclassified new membership: ','')))
        and not (best_sales>0 and sold_unknown=0 and w#>>'{}'='Unclassified new membership: (blank item)')
        and not (house_redemptions>0 and (m->>'unclassifiedRedeemed')::integer=0
          and w#>>'{}'='Redemption tier mix is incomplete or unclassified.')),false);
  end if;
  return result;
end;
$$;
revoke all on function pos_import_private.mla_financial_projection(jsonb,text,text),
  membership_private.is_beaches_house_account(text) from public,anon,authenticated,service_role;

create or replace function membership_private.credit_block(system text,item jsonb) returns text
language sql immutable set search_path='' as $$
 select case
  when item->>'activity' is distinct from 'new' then 'no-credit'
  when system='DRB' then case when membership_private.drb_activity(item->>'identifier')<>'new' then 'no-credit'
    when membership_private.name_key(item->>'legalName')='' then 'name-conflict' end
  when system='Micrologic' then case
    when membership_private.is_beaches_house_account(item->>'product') then 'no-credit'
    when lower(btrim(item->>'product')) ~ '^employee([^[:alnum:]_]|$)' then 'employee-plan'
    when coalesce(btrim(item->>'greeter'),'')='' then 'blank'
    when lower(btrim(item->>'greeter')) ~ '^kiosk[123]?$' then 'kiosk' end
  else 'no-credit' end;
$$;
create or replace function membership_private.commission_status(username text, product text)
returns text language sql immutable set search_path='' as $$
  select case
    when membership_private.is_beaches_house_account(product) then 'house-account'
    when username ~ '^kiosk[123]?$' then 'kiosk'
    when lower(product) ~ '^employee([^[:alnum:]_]|$)' then 'employee-plan'
    -- The validated signup category supplies the activity classification.
    -- These explicit source labels carry quantity but no verified product tier.
    when lower(btrim(product)) ='10 % discount sign up' then 'eligible-unknown-tier'
    when membership_private.tier('Micrologic',product) is null then 'unknown-product'
    else 'eligible' end;
$$;
create or replace function public.pos_membership_commissions(p_action text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare loc uuid; first_day date; last_day date; checksum text; details jsonb; active_only boolean;
 existing membership_private.commission_reports; prior membership_private.commission_reports; result jsonb; saved uuid;
begin
 if p_action is null or p_action not in ('preview','commit') or reconciliation_private.allowed() is distinct from true then
  raise exception 'Authorized sales reviewer required' using errcode='42501';end if;
 loc:=membership_private.site('Micrologic',p_payload->>'site');
 first_day:=(p_payload->>'start')::date; last_day:=(p_payload->>'end')::date;
 checksum:=p_payload->>'sha'; details:=p_payload->'details'; active_only:=(p_payload->>'activeOnly')::boolean;
 if loc is null or first_day is null or last_day is null or last_day-first_day not between 0 and 366
   or coalesce(checksum,'') !~ '^[0-9a-f]{64}$' or jsonb_typeof(details) is distinct from 'array'
   or jsonb_typeof(p_payload->'activeOnly') is distinct from 'boolean'
   or p_payload-array['site','start','end','sha','details','activeOnly','expectedReport']<>'{}'::jsonb
   or pg_column_size(p_payload)>2000000
 then raise exception 'Invalid commission report scope';end if;

 if exists(select from jsonb_array_elements(details) x where jsonb_typeof(x) is distinct from 'object'
   or not x ?& array['username','product','quantity'] or x-array['username','product','quantity','refund_quantity']<>'{}'::jsonb
   or jsonb_typeof(x->'username') is distinct from 'string' or x->>'username' !~ '^[[:alnum:]][[:alnum:]_. @-]{0,79}$'
   or x->>'username'<>lower(btrim(x->>'username'))
   or jsonb_typeof(x->'product') is distinct from 'string' or length(x->>'product')>150
   or jsonb_typeof(x->'quantity') is distinct from 'number' or x->>'quantity' !~ '^(0|[1-9][0-9]{0,5})$'
   or (x ? 'refund_quantity' and (jsonb_typeof(x->'refund_quantity') is distinct from 'number'
     or x->>'refund_quantity' !~ '^(0|[1-9][0-9]{0,5})$'))
   or (x->>'quantity'='0' and coalesce(x->>'refund_quantity','0')='0'))
   or exists(select from jsonb_array_elements(details) x group by x->>'username',x->>'product' having count(*)>1)
 then raise exception 'Invalid or duplicate commission detail';end if;

 if p_action='commit' then
  if current_setting('transaction_isolation')<>'read committed' then raise exception 'Use read committed for commission imports'; end if;
  perform pg_advisory_xact_lock(761241,1);
  perform 1 from public.user_profiles where id=auth.uid() for share;
  perform 1 from reconciliation_private.reviewers where user_id=auth.uid() for share;
  if reconciliation_private.allowed() is distinct from true then raise exception 'Reviewer access changed' using errcode='42501';end if;
 end if;
 select * into existing from membership_private.commission_reports r where r.location_id=loc
  and r.starts=first_day and r.ends=last_day and r.sha=checksum;
 if existing.id is null then
  select * into prior from membership_private.commission_reports r where r.location_id=loc
    and r.starts=first_day and r.ends<=last_day
    and not exists(select from membership_private.commission_reports newer where newer.supersedes=r.id);
  if exists(select from membership_private.commission_reports r where r.location_id=loc
    and r.id is distinct from prior.id and daterange(r.starts,r.ends,'[]') && daterange(first_day,last_day,'[]')
    and not exists(select from membership_private.commission_reports newer where newer.supersedes=r.id))
  then raise exception 'Commission scope overlaps a saved report. Use a nonoverlapping period or extend the matching start date.';end if;
  if p_action='commit' and (p_payload->>'expectedReport')::uuid is distinct from prior.id then
    raise exception 'Saved commission report changed. Preview again.' using errcode='PT409';end if;
 end if;
 if existing.id is not null and (existing.active_only is distinct from active_only or
   (select coalesce(jsonb_agg(to_jsonb(d)-'report_id' order by d.username,d.product),'[]')
    from membership_private.commission_signups d where d.report_id=existing.id)
   is distinct from (select coalesce(jsonb_agg(x||jsonb_build_object('refund_quantity',coalesce(x->'refund_quantity','0'::jsonb))
       order by x->>'username',x->>'product'),'[]') from jsonb_array_elements(details) x))
 then raise exception 'Same workbook checksum has different commission details';end if;

 select coalesce(jsonb_agg(to_jsonb(q) order by q.username),'[]') into result from (
  select d.username,sum(d.quantity-coalesce(d.refund_quantity,0)) reported,
   sum(d.quantity) gross, coalesce(sum(d.refund_quantity),0) refunds,
   coalesce(sum(net_quantity) filter(where status in ('eligible','eligible-unknown-tier')),0) eligible,
   coalesce(sum(net_quantity) filter(where status in ('eligible','eligible-unknown-tier') and employee is not null),0) credited,
   coalesce(sum(net_quantity) filter(where status='unknown-product'),0) unknown_product,
   coalesce(sum(net_quantity) filter(where status='eligible-unknown-tier'),0) unknown_tier,
   coalesce(sum(net_quantity) filter(where status in ('employee-plan','kiosk','house-account')),0) excluded
  from jsonb_to_recordset(details) d(username text,product text,quantity integer,refund_quantity integer)
  cross join lateral (select greatest(d.quantity-coalesce(d.refund_quantity,0),0) net_quantity,
   membership_private.commission_status(d.username,d.product) status,
   membership_private.commission_employee(loc,d.username,first_day,last_day) employee) f
  group by d.username
 ) q;

 if p_action='commit' and existing.id is null then
  insert into membership_private.commission_reports(location_id,starts,ends,sha,active_only,actor,supersedes)
   values(loc,first_day,last_day,checksum,active_only,auth.uid(),prior.id) returning id into saved;
  insert into membership_private.commission_signups(report_id,username,product,quantity,refund_quantity)
   select saved,d.username,d.product,d.quantity,coalesce(d.refund_quantity,0) from jsonb_to_recordset(details) d(username text,product text,quantity integer,refund_quantity integer);
 end if;
 return jsonb_build_object('repeat',existing.id is not null,'report',coalesce(existing.id,saved),'replaces',prior.id,'users',result);
end;
$$;
create or replace function public.pos_daily_report(p_start date, p_end date, p_offset integer default 0)
returns table(location_id uuid,business_date date,revision integer,system text,validation text,financial_status text,document jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform pos_import_private.require_admin();
  if p_start is null or p_end is null or p_start < date '2026-11-01' or p_end < p_start
    or p_end-p_start>366 or p_offset is null or p_offset<0 then raise exception 'Select a date range of up to 367 days.'; end if;
  return query select r.location_id,r.business_date,r.revision,b.system,case when corrected.document is distinct from r.document then pos_import_private.validation(corrected.document) else r.validation end,
      r.financial_status,corrected.document
    from pos_import_private.current_records c
    join pos_import_private.revisions r using(location_id,business_date,revision)
    join pos_import_private.batches b on b.id=r.batch_id join public.locations l on l.id=r.location_id
    cross join lateral (select case when b.system='Micrologic'
      then pos_import_private.mla_financial_projection(r.document,b.file_sha256,split_part(l.site_code,'-',1))
      else r.document end as document) corrected
    where r.business_date between p_start and p_end and l.exclude_from_reporting is not true and split_part(l.site_code,'-',1)<>'1509'
    order by r.business_date,r.location_id limit 100 offset p_offset;
end;
$$;
create or replace function public.pos_mtd_report(p_start date,p_end date,p_locations uuid[],p_history boolean default false)
returns table(batch_id bigint,location_id uuid,system text,month_start date,period_end date,status text,period_kind text,
  document jsonb,file_name text,confirmable boolean)
language plpgsql stable security definer set search_path = '' as $$
declare reporting_role text; assigned_location uuid;
begin
  select role, user_profiles.location_id into reporting_role,assigned_location from public.user_profiles
    where id=auth.uid() and is_active=true and deleted_at is null;
  if reporting_role is null or reporting_role not in ('admin','area_manager','store')
    or (p_history and reporting_role <> 'admin') then raise exception 'Reporting access required.' using errcode='42501'; end if;
  if p_start is null or p_end is null or p_end<p_start or p_end-p_start>366
    or coalesce(cardinality(p_locations),0)>1000 then raise exception 'Invalid MTD reporting range.'; end if;

  return query
    with available as (
      select b.id,c.location_id,b.system,b.month_start,b.period_end,c.status,b.period_kind,
        case when b.system='Micrologic' then pos_import_private.mla_financial_projection(c.document,b.file_sha256,split_part(l.site_code,'-',1)) else c.document end as document, b.file_name,c.incomplete_evidence,
        row_number() over(partition by c.location_id,b.month_start,b.period_kind,c.status,case when b.period_kind='daily' then b.period_end end
          order by b.period_end desc,b.id desc) as rank
      from pos_import_private.mtd_checkpoints c
      join pos_import_private.mtd_batches b on b.id=c.batch_id
      join public.locations l on l.id=c.location_id
      where l.exclude_from_reporting is not true and c.location_id=any(p_locations)
        and b.month_start>=date_trunc('month',p_start)::date and b.period_end between p_start and p_end
        and (reporting_role<>'area_manager' or exists(select 1 from public.manager_locations ml
          where ml.manager_id=auth.uid() and ml.location_id=c.location_id))
    ), source_rows as (
      select a.id,a.location_id,a.system,a.month_start,a.period_end,a.status,a.period_kind,a.document,a.file_name,a.incomplete_evidence
      from available a where a.rank=1
      union all
      select null::bigint,d.location_id,b.system,date_trunc('month',d.business_date)::date,
        d.business_date,'daily','daily',case when b.system='Micrologic' then
          pos_import_private.mla_financial_projection(r.document,b.file_sha256,split_part(l.site_code,'-',1)) else r.document end,null::text,false
      from pos_import_private.current_records d
      join pos_import_private.revisions r on r.location_id=d.location_id and r.business_date=d.business_date and r.revision=d.revision
      join pos_import_private.batches b on b.id=r.batch_id
      join public.locations l on l.id=d.location_id
      where not p_history and d.business_date between date_trunc('month',p_start)::date and p_end
        and d.business_date<(statement_timestamp() at time zone coalesce(nullif(btrim(l.timezone),''),'America/Chicago'))::date
        and exists(select 1 from available a where a.rank=1 and a.location_id=d.location_id and b.system=a.system
          and d.business_date>=a.month_start and d.business_date<(a.month_start+interval '1 month')::date)
    )
    select a.id,a.location_id,a.system,a.month_start,a.period_end,a.status,a.period_kind,
      jsonb_build_object('metrics', (
        select jsonb_object_agg(key,value) from jsonb_each(a.document->'metrics')
        where key in ('total','member','retail','washes','redemptions','overrides','opportunities','memberships',
          'basicSold','goodSold','betterSold','bestSold','premiumSold','unclassifiedSold','eligibleRetail',
          'premiumRetail','premiumRedeemed','unclassifiedRedeemed')
          and (key not in ('total','member','retail') or reporting_role<>'store' or assigned_location=a.location_id)),
        'quality',coalesce(a.document->'quality',jsonb_build_object('revenueStatus',case when
          (a.document->>'provisionalFinancial')::boolean then 'provisional' else 'supported' end)),
        'sources',jsonb_build_object('memberships',case when a.document#>'{sources,memberships,0}' is not null
          then '[true]'::jsonb else '[]'::jsonb end)),
      case when p_history then a.file_name end,
      p_history and a.status='provisional' and not a.incomplete_evidence
    from source_rows a
    order by a.month_start,a.period_end,a.id,a.location_id;
end;
$$;
create or replace function public.pos_membership_report(p_sites uuid[],p_start date,p_end date)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if p_start is null or p_end is null or p_end-p_start not between 0 and 366 or coalesce(cardinality(p_sites),0)>100
   then raise exception 'Invalid membership report range';end if;
 if not exists(select 1 from public.user_profiles where id=auth.uid() and role in ('admin','store') and is_active and deleted_at is null)
   or exists(select 1 from unnest(p_sites) s where not public.can_propose_employee_mapping(s))
   then raise exception 'Location access required' using errcode='42501';end if;
 return (with latest as (
  select e.location_id,e.system,r.* from membership_private.events e
  join lateral (select * from membership_private.revisions where event_id=e.id order by revision desc limit 1) r on true
  where e.location_id=any(p_sites) and r.business_date between p_start and p_end
 ), scopes as (
  select r.*, r.starts>=p_start and r.ends<=p_end as included
  from membership_private.commission_reports r where r.location_id=any(p_sites)
   and r.starts<=p_end and r.ends>=p_start
   and not exists(select from membership_private.commission_reports newer where newer.supersedes=r.id)
 ), commission as (
  select r.id,r.location_id,r.starts,r.ends,r.included,d.username,d.quantity as gross,d.refund_quantity,
    greatest(d.quantity-d.refund_quantity,0) as quantity,
    membership_private.tier('Micrologic',d.product) tier,
    membership_private.commission_status(d.username,d.product) status,
    membership_private.commission_employee(r.location_id,d.username,r.starts,r.ends) employee_id
  from scopes r join membership_private.commission_signups d on d.report_id=r.id
 ), detailed_people as (
  select location_id,employee_id,min(employee_name) name,count(*) credited,
   count(*) filter(where source->>'tier' in ('better','best')) premium,
   count(*) filter(where source->>'tier' in ('basic','good','better','best')) tiered,
   count(*) filter(where source->>'tier' is null) unknown
  from latest v
  where v.employee_id is not null and v.attribution='matched'
    and membership_private.credit_block(v.system,v.source) is null
    and exists(select 1 from membership_private.aliases a where a.id=v.alias_id and a.employee_id=v.employee_id
      and a.location_id=v.location_id and v.business_date between a.starts and coalesce(a.ends,'infinity'::date)
      and (v.system='Micrologic' and a.kind='username' and a.identifier=lower(btrim(v.source->>'greeter'))
        or v.system='DRB' and a.kind='adp' and membership_private.name_key(a.legal_name)=membership_private.name_key(v.source->>'legalName')
          and ltrim(a.identifier,'0')=ltrim(regexp_replace(v.source->>'identifier','[^0-9]','','g'),'0')
          and exists(select 1 from membership_private.batches b where b.id=v.batch_id and b.externally_validated)))
    and not exists(select from commission c where v.system='Micrologic' and c.included
      and c.location_id=v.location_id and v.business_date between c.starts and c.ends
      and c.gross>0 and c.status in ('eligible','eligible-unknown-tier') and c.employee_id is not null
      and (c.employee_id=v.employee_id or c.username=lower(btrim(v.source->>'greeter'))))
  group by location_id,employee_id
 ), commission_people as (
  select c.location_id,c.employee_id,min(e.name) name,sum(quantity) credited,
    coalesce(sum(quantity) filter(where tier in ('better','best')),0) premium,
    coalesce(sum(quantity) filter(where tier in ('basic','good','better','best')),0) tiered,
    coalesce(sum(quantity) filter(where c.status='eligible-unknown-tier'),0) unknown
  from commission c join public.employees e on e.id=c.employee_id
  where c.included and c.quantity>0 and c.status in ('eligible','eligible-unknown-tier')
  group by c.location_id,c.employee_id
 ), people as (
  select location_id,employee_id,min(name) name,sum(credited) credited,sum(premium) premium,sum(tiered) tiered,sum(unknown) unknown
  from (select * from detailed_people union all select * from commission_people) combined
  group by location_id,employee_id
 ), dates as (
  select distinct loc, p_start+i as day_date from unnest(p_sites) loc cross join generate_series(0,p_end-p_start) i
 ), comparison as (
  select d.loc,d.day_date,
   (corrected.document#>>'{metrics,memberships}')::int gsr,
   (select aggregate.eligible_total from scopes s cross join lateral (select coalesce(sum(c.quantity),0) eligible_total
   from commission c where c.id=s.id and c.status<>'house-account') aggregate where s.location_id=d.loc and s.starts=d.day_date and s.ends=d.day_date) as commission_daily_observed,
   exists(select from scopes s where s.location_id=d.loc and d.day_date between s.starts and s.ends
      and (s.starts<>s.ends or s.active_only or exists(select from commission c where c.id=s.id
        and (c.status='unknown-product' or (c.status in ('eligible','eligible-unknown-tier') and c.employee_id is null)))))
      as commission_provisional,
   (select count(*) from latest e where e.location_id=d.loc and e.business_date=d.day_date
    and e.source->>'activity'='new' and not (e.system='Micrologic' and membership_private.is_beaches_house_account(e.source->>'product'))) observed,
   (select count(*) from latest e where e.location_id=d.loc and e.business_date=d.day_date
    and (e.attribution in ('unmatched','ambiguous','name-conflict') or e.source->>'activity'='unresolved')) unresolved,
   exists(select 1 from membership_private.batches b where d.day_date between b.starts and b.ends and exists(
    select 1 from membership_private.observations o join membership_private.events e on e.id=o.event_id
    where o.batch_id=b.id and e.location_id=d.loc
   )) or exists(select from scopes s where s.included and s.location_id=d.loc and d.day_date between s.starts and s.ends) imported
  from dates d left join pos_import_private.current_records c on (c.location_id,c.business_date)=(d.loc,d.day_date)
  left join pos_import_private.revisions r on (r.location_id,r.business_date,r.revision)=(c.location_id,c.business_date,c.revision)
  left join pos_import_private.batches b on b.id=r.batch_id
  join public.locations l on l.id=d.loc
  cross join lateral (select case when b.system='Micrologic'
    then pos_import_private.mla_financial_projection(r.document,b.file_sha256,split_part(l.site_code,'-',1))
    else r.document end as document) corrected
 )
 select jsonb_build_object('people',coalesce((select jsonb_agg(to_jsonb(p)) from people p),'[]'),
 'coverage',coalesce((select jsonb_agg(to_jsonb(c) order by c.day_date,c.loc) from comparison c),'[]'),
 'commissionScopes',coalesce((select jsonb_agg(to_jsonb(t) order by t.starts,t.location_id) from (
   select s.location_id,s.starts,s.ends,s.included,s.active_only,
    (select coalesce(sum(c.gross-c.refund_quantity),0) from commission c where c.id=s.id) reported,
    (select coalesce(sum(c.gross),0) from commission c where c.id=s.id) gross,
    (select coalesce(sum(c.refund_quantity),0) from commission c where c.id=s.id) refunds,
    (select coalesce(sum(c.quantity),0) from commission c where c.id=s.id
      and (c.status='unknown-product' or (c.status in ('eligible','eligible-unknown-tier') and c.employee_id is null))) unresolved
   from scopes s) t),'[]')));
end;
$$;
create or replace function public.pos_import_center_coverage_report(p_start date,p_end date,p_offset bigint default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  report jsonb; closures jsonb; gsr_sales jsonb; drb_sales jsonb; new_sales jsonb;
  drb_receipts jsonb; commission_periods jsonb; tracked_from jsonb; mla_zero jsonb;
begin
  report:=public.pos_import_center_report(p_start,p_end,p_offset);

  select coalesce(jsonb_agg(jsonb_build_object('day',business_date,'location_id',location_id,'reason',reason)
    order by business_date,location_id),'[]')
  into closures
  from configuration_private.operating_closures where business_date between p_start and p_end;

  if (report->>'reviewer')::boolean then
    select jsonb_agg(jsonb_build_object('day',c.business_date,'location_id',c.location_id,
      'sales',corrected.document#>'{metrics,memberships}'))
    into gsr_sales
    from pos_import_private.current_records c join pos_import_private.revisions r using(location_id,business_date,revision)
    join pos_import_private.batches b on b.id=r.batch_id
    join public.locations l on l.id=c.location_id
    cross join lateral (select case when b.system='Micrologic'
      then pos_import_private.mla_financial_projection(r.document,b.file_sha256,split_part(l.site_code,'-',1))
      else r.document end as document) corrected
    where c.business_date between p_start and p_end
      and jsonb_typeof(corrected.document#>'{metrics,memberships}')='number';

    -- Retain the existing new_sales contract for older clients during rollout.
    select jsonb_agg(to_jsonb(d)-'has_new'),
      jsonb_agg(jsonb_build_object('location_id',d.location_id,'day',d.day)) filter(where d.has_new)
    into drb_sales,new_sales from (
      select e.location_id,r.business_date as day,count(*) as saved,
        bool_or(r.source->>'activity'='new') as has_new
      from membership_private.events e
      cross join lateral (
        select v.business_date,v.source from membership_private.revisions v
        where v.event_id=e.id order by v.revision desc limit 1
      ) r
      where e.system='DRB' and r.business_date between p_start and p_end
      group by e.location_id,r.business_date
    ) d;

    select jsonb_agg(to_jsonb(d)) into drb_receipts from (
      select distinct on (r.location_id,r.business_date) r.location_id,r.business_date as day,
        r.source_rows
      from pos_import_private.drb_report_receipts r
      where r.business_date between p_start and p_end
      order by r.location_id,r.business_date,r.receipt_order desc
    ) d;

    select jsonb_agg(to_jsonb(d) order by d.starts) into commission_periods from (
      select r.location_id,r.starts,r.ends,
        totals.units,totals.gross,totals.refunds
      from membership_private.commission_reports r
      cross join lateral (
        select coalesce(sum(quantity-refund_quantity),0) units,coalesce(sum(quantity),0) gross,
          coalesce(sum(refund_quantity),0) refunds from membership_private.commission_signups where report_id=r.id and not membership_private.is_beaches_house_account(product)
      ) totals
      where r.starts<=p_end and r.ends>=p_start
        and not exists(select 1 from membership_private.commission_reports n where n.supersedes=r.id)
    ) d;

    select jsonb_agg(jsonb_build_object('location_id',z.location_id,'day',z.business_date,
      'evidence',z.evidence,'recorded_at',z.recorded_at,
      'superseded',pos_import_private.mla_activity_exists(z.location_id,z.business_date))
      order by z.business_date,z.location_id)
    into mla_zero from pos_import_private.mla_zero_activity z where z.business_date between p_start and p_end;

    -- The installation day can have legitimate imports from either workflow.
    select jsonb_object_agg(l.id, (o.installed_at at time zone l.timezone)::date+1) into tracked_from
    from public.locations l join pg_catalog.pg_timezone_names z on z.name=l.timezone
    cross join pos_import_private.drb_coverage_rollout o
    where membership_private.site('DRB',split_part(l.site_code,'-',1))=l.id;
  end if;

  return report||jsonb_build_object('closures',closures,'gsr_sales',coalesce(gsr_sales,'[]'),
    'new_sales',coalesce(new_sales,'[]'),'drb_sales',coalesce(drb_sales,'[]'),'drb_receipts',coalesce(drb_receipts,'[]'),
    'mla_zero',coalesce(mla_zero,'[]'),'commission_periods',coalesce(commission_periods,'[]'),'drb_tracked_from',coalesce(tracked_from,'{}'));
end;
$$;

notify pgrst,'reload schema';
commit;
