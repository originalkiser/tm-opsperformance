begin;
set local lock_timeout='3s';

create table membership_private.product_catalog (
 system text not null check (system in ('DRB','Micrologic')),
 product text not null check (length(product) between 1 and 150 and product=lower(btrim(product))),
 tier text not null check (tier in ('basic','good','better','best','non-tier')),
 classified_by uuid,
 classified_at timestamptz not null default now(),
 primary key (system,product)
);
alter table membership_private.product_catalog enable row level security;
revoke all on membership_private.product_catalog from public, anon, authenticated, service_role;

-- Enumerate every label accepted by the original finite classifiers. Keep the
-- old classifier for historical commission reports, which resolve tiers at read time.
with tiers(tier) as (values ('basic'),('good'),('better'),('best')),
approved(system,product) as (
 select 'DRB','unl. '||tier||suffix||' sld' from tiers cross join unnest(array['',' w$',' int']) suffix
 union all select 'Micrologic',tier||suffix from tiers cross join unnest(array[
  ' wash unlimited',' wash unlimited sign up',' wash unlimited sign up -promo',' - rinsed - 50% off 3 months updated'
 ]) suffix
 union all values ('DRB','unl police special'),('DRB','unl best 3mo sld'),('DRB','unl better 3mo sld'),('DRB','unl. military sld'),
  ('Micrologic','zbetter blue vet unlimited bogo'),('Micrologic','employee best uwc')
)
insert into membership_private.product_catalog(system,product,tier)
select system,product,membership_private.tier(system,product) from approved;

create function membership_private.catalog_tier(p_system text,p_product text) returns text
language sql stable set search_path='' as $$
 select c.tier from membership_private.product_catalog c
 where c.system=p_system and c.product=lower(btrim(p_product));
$$;
revoke all on function membership_private.catalog_tier(text,text) from public, anon, authenticated, service_role;

create function public.pos_membership_product_tiers(p_system text,p_products text[]) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
 if not reconciliation_private.allowed() then raise exception 'Authorized sales reviewer required' using errcode='42501'; end if;
 if coalesce(p_system,'') not in ('DRB','Micrologic') or p_products is null or cardinality(p_products)>500
  or exists(select from unnest(p_products) p where p is null or length(p)>150) then
  raise exception 'Invalid membership product lookup' using errcode='22023';
 end if;
 return (select coalesce(jsonb_object_agg(product,tier),'{}') from membership_private.product_catalog
  where system=p_system and product in (select lower(btrim(p)) from unnest(p_products) p));
end;
$$;

create function public.pos_membership_set_product_tier(p_system text,p_product text,p_tier text) returns void
language plpgsql security definer set search_path='' as $$
begin
 perform pos_import_private.require_admin();
 if coalesce(p_system,'') not in ('DRB','Micrologic') or coalesce(length(btrim(p_product)),0) not between 1 and 150
  or coalesce(p_tier,'') not in ('basic','good','better','best','non-tier') then
  raise exception 'Choose a valid POS product and tier' using errcode='22023';
 end if;
 perform pg_advisory_xact_lock(761241,1);
 insert into membership_private.product_catalog(system,product,tier,classified_by)
 values(p_system,lower(btrim(p_product)),p_tier,auth.uid())
 on conflict(system,product) do update set tier=excluded.tier,classified_by=excluded.classified_by,classified_at=now();
end;
$$;
revoke all on function public.pos_membership_product_tiers(text,text[]),
 public.pos_membership_set_product_tier(text,text,text) from public, anon, authenticated, service_role;
grant execute on function public.pos_membership_product_tiers(text,text[]),
 public.pos_membership_set_product_tier(text,text,text) to authenticated;

create or replace function public.pos_membership_import(p_action text,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare system_code text; workbook_sha text; first_day date; last_day date; reason text; batch uuid; item jsonb; fact jsonb;
 loc uuid; day_date date; event bigint; prev membership_private.revisions; attr record; results jsonb:='[]'; action text; rev int; snapshot jsonb;
 snapshot_results jsonb:='[]'; earlier_batch uuid; earlier_count int; collision record; event_day date;
begin
 if not reconciliation_private.allowed() then raise exception 'Authorized sales reviewer required' using errcode='42501';end if;
 if p_action='status' then return '{"reviewer":true}'::jsonb; end if;
 if p_action='queue' then
  return (select coalesce(jsonb_agg(to_jsonb(q)),'[]') from (
    select e.system,e.ticket,l.site_code,r.business_date,r.source->>'greeter' greeter,r.attribution,1 as quantity
    from membership_private.events e join lateral (select * from membership_private.revisions where event_id=e.id order by revision desc limit 1) r on true
    join public.locations l on l.id=e.location_id where r.attribution in ('unmatched','ambiguous','name-conflict')
    order by r.business_date desc,e.id limit 250
  ) q);
 end if;
 if coalesce(p_action,'') not in ('preview','commit') then raise exception 'Invalid import action';end if;
 if p_action='commit' then
   perform 1 from public.user_profiles where id=auth.uid() for share;
   perform 1 from reconciliation_private.reviewers where user_id=auth.uid() for share;
   if not reconciliation_private.allowed() then raise exception 'Reviewer access changed' using errcode='42501';end if;
 end if;
 system_code:=p_payload->>'system'; workbook_sha:=p_payload->>'sha'; first_day:=(p_payload->>'start')::date; last_day:=(p_payload->>'end')::date;
 reason:=nullif(btrim(p_payload->>'reason'),'');
 if coalesce(system_code,'') not in ('DRB','Micrologic') or coalesce(workbook_sha,'') !~ '^[0-9a-f]{64}$'
   or first_day is null or last_day is null or last_day<first_day or last_day-first_day>92
   or jsonb_typeof(p_payload->'events') is distinct from 'array' or jsonb_typeof(p_payload->'snapshots') is distinct from 'array'
   or (system_code='DRB' and p_payload->'externallyValidated' is distinct from 'true'::jsonb)
   or coalesce(length(reason),0)>500 or pg_column_size(p_payload)>5000000
   or p_payload - array['system','sha','start','end','events','snapshots','externallyValidated','reason'] <> '{}'::jsonb then raise exception 'Invalid workbook scope';end if;
 select x->>'site' as site,
   case when system_code='Micrologic' and lower(x->>'ticket')='wasignup' then lower(x->>'ticket') else x->>'ticket' end as ticket,
   string_agg(format('%s (%s)',x->>'date',x->>'activity'),', ' order by x->>'date',x->>'activity') as rows
 into collision
 from jsonb_array_elements(p_payload->'events') x
 group by 1,2,case when system_code='Micrologic' and lower(x->>'ticket')='wasignup' then x->>'date' end
 having count(*)>1 limit 1;
 if found then raise exception 'Duplicate membership ticket conflict at location %, ticket %: %. Review the source before saving.',
   collision.site,collision.ticket,collision.rows;end if;
 if exists(select 1 from jsonb_array_elements(p_payload->'snapshots') x
    group by x->>'site',x->>'date',x->>'activity',x->>'product' having count(*)>1)
 then raise exception 'Duplicate activity snapshot group';end if;
 perform pg_advisory_xact_lock(761241,1);
 if p_action='commit' then
   if exists(select 1 from membership_private.batches b where b.system=system_code and b.sha=workbook_sha and b.starts=first_day and b.ends=last_day)
     and reason is null then return '{"repeat":true}'::jsonb; end if;
   insert into membership_private.batches(system,sha,starts,ends,actor,reason,externally_validated,parser)
    values(system_code,workbook_sha,first_day,last_day,auth.uid(),reason,system_code='DRB',
      case when system_code='Micrologic' then 'membership-v4.1.0' else 'membership-v4.0.0' end) returning id into batch;
 end if;
 for item in select value from jsonb_array_elements(p_payload->'events') loop
  loc:=membership_private.site(system_code,item->>'site');day_date:=(item->>'date')::date;
  if jsonb_typeof(item) is distinct from 'object' or not item ?& array['site','date','ticket','product','tier','activity']
   or exists(select 1 from jsonb_each(item) f where f.key in ('site','date','ticket','product','tier','activity','greeter','cashier','identifier','legalName')
     and jsonb_typeof(f.value) not in ('string','null'))
   or loc is null or day_date is null or day_date not between first_day and last_day or coalesce(item->>'ticket','') !~ '^[A-Za-z0-9-]{1,30}$'
   or (system_code='DRB' and item->>'ticket' !~ '^[0-9]{1,30}$')
   or item->>'product' is null or length(item->>'product')>150
   or (item->>'product'='' and not (system_code='Micrologic' and item->>'activity'='regular'))
   or coalesce(length(item->>'legalName'),0)>150 or (item->>'cashier' is not null and btrim(item->>'cashier') !~ '^[[:alnum:]_. @-]{0,80}$')
   or (item->>'greeter' is not null and btrim(item->>'greeter') !~ '^[[:alnum:]_. @-]{0,80}$')
   or item - array['site','date','ticket','product','tier','activity','identifier','legalName','commission','greeter','cashier','eligible','expectedRevision'] <> '{}'::jsonb
   or (item->>'commission' is not null and (jsonb_typeof(item->'commission') <> 'number'
     or item->>'commission' !~ '^-?[0-9]{1,12}$'))
   or item->>'tier' is distinct from membership_private.catalog_tier(system_code,item->>'product')
   or (system_code='Micrologic' and (coalesce(item->>'activity','') not in ('new','regular','grace') or item->>'identifier' is not null
     or item->>'legalName' is not null or item->>'commission' is not null))
   or (system_code='DRB' and (item->>'greeter' is not null or item->>'cashier' is not null or
     (item->>'identifier' is not null and (length(item->>'identifier')>32 or
       item->>'identifier' !~ '^(?:[0-9]+|\([0-9]{2,4}\)[ .-]*[0-9]+)(?:[ .-]+[0-9]+)*$'))
     or item->>'activity' is distinct from membership_private.drb_activity(item->>'identifier')
     or (item->>'activity'<>'new' and item->>'legalName' is not null)))
   then raise exception 'Invalid sanitized membership event';end if;
  fact:=item-array['expectedRevision','eligible'];
  event_day:=case when system_code='Micrologic' and lower(item->>'ticket')='wasignup' then day_date end;
  if event_day is null then
   select id into event from membership_private.events
    where system=system_code and location_id=loc and identity_date is null and ticket=item->>'ticket';
  else
   select id into event from membership_private.events
    where system='Micrologic' and location_id=loc and identity_date=event_day and lower(ticket)='wasignup';
  end if;
  select * into prev from membership_private.revisions where event_id=event order by revision desc limit 1;
  -- Only a matching lower-priority observation can reuse a saved grace classification.
  if system_code='Micrologic' and prev.source->>'activity'='grace' and fact->>'activity'='new' then
   if (prev.source-'activity'-'ticket') is distinct from (fact-'activity'-'ticket') then
    raise exception 'Membership classification conflict at location %, % ticket %: saved grace, incoming new.',
     item->>'site',day_date,item->>'ticket';
   end if;
   fact:=prev.source;
  end if;
  -- Case variations of the generic source token are the same identity on this date.
  if event_day is not null and prev.revision is not null then
   fact:=jsonb_set(fact,'{ticket}',prev.source->'ticket');
  end if;
  -- A newly observed unknown product has no sales credit. Keep the previously
  -- approved Fort Mohave exception and any saved attribution on exact replays.
  if fact->>'tier' is null and not (system_code='Micrologic' and item->>'site'='1512'
      and lower(btrim(fact->>'product'))='$18 unlimited') then
   select null::uuid as employee,null::text as employee_name,null::bigint as alias,'no-credit'::text as status into attr;
  else
   select * into attr from membership_private.resolve(system_code,loc,day_date,fact);
  end if;
  -- A repeated observation preserves its original employee snapshot unless a reviewer explicitly corrects it.
  action:=case when prev.revision is null then 'new' when prev.source<>fact then 'correction'
    when prev.employee_id is null and attr.employee is not null then 'attribution' else 'duplicate' end;
  results:=results||jsonb_build_array(jsonb_build_object('site',item->>'site','ticket',item->>'ticket','date',day_date,'action',action,
    'previousActivity',prev.source->>'activity','activity',fact->>'activity',
    'expectedRevision',coalesce(prev.revision,0),'attribution',case when action='duplicate' then prev.attribution else attr.status end));
  if p_action='commit' then
   if (item->>'expectedRevision')::int is distinct from coalesce(prev.revision,0) then raise exception 'Membership revision changed. Preview again.';end if;
   if action in ('correction','attribution') and reason is null then raise exception 'An explicit correction reason is required.';end if;
   if event is null then insert into membership_private.events(system,location_id,ticket,identity_date) values(system_code,loc,item->>'ticket',event_day) returning id into event;end if;
   rev:=coalesce(prev.revision,0);
   if action<>'duplicate' then
    rev:=rev+1;
    insert into membership_private.revisions values(event,rev,batch,day_date,fact,attr.employee,attr.employee_name,attr.alias,attr.status,reason);
   end if;
   insert into membership_private.observations values(batch,event,rev);
  end if;
 end loop;
 for snapshot in select value from jsonb_array_elements(p_payload->'snapshots') loop
  loc:=membership_private.site(system_code,snapshot->>'site');day_date:=(snapshot->>'date')::date;
  if system_code<>'Micrologic' or loc is null or day_date is null or day_date not between first_day and last_day
    or coalesce(snapshot->>'activity','') not in ('cancel','decline') or coalesce(length(snapshot->>'product'),0) not between 1 and 150
    or coalesce(snapshot->>'count','') !~ '^[1-9][0-9]{0,5}$'
    or snapshot-array['site','date','activity','product','count','expectedBatch'] <> '{}'::jsonb
    then raise exception 'Invalid membership activity snapshot'; end if;
  select s.batch_id,s.quantity into earlier_batch,earlier_count
   from membership_private.snapshots s join membership_private.batches b on b.id=s.batch_id
   where s.location_id=loc and s.business_date=day_date and s.activity=snapshot->>'activity'
    and s.product=snapshot->>'product' and s.batch_id is distinct from batch
   order by b.created_at desc,b.id desc limit 1;
  snapshot_results:=snapshot_results||jsonb_build_array(jsonb_build_object(
    'site',snapshot->>'site','date',day_date,'activity',snapshot->>'activity','product',snapshot->>'product',
    'expectedBatch',earlier_batch,'previousQuantity',earlier_count,'quantity',(snapshot->>'count')::int,
    'correction',earlier_batch is not null and earlier_count<>(snapshot->>'count')::int));
  if p_action='commit' then
   if (snapshot->>'expectedBatch')::uuid is distinct from earlier_batch then raise exception 'Activity snapshot changed. Preview again.';end if;
   if earlier_batch is not null and earlier_count<>(snapshot->>'count')::int and reason is null
     then raise exception 'An explicit snapshot correction reason is required.';end if;
   insert into membership_private.snapshots values(batch,loc,day_date,snapshot->>'activity',snapshot->>'product',(snapshot->>'count')::int);
  end if;
 end loop;
 return jsonb_build_object('batch',batch,'rows',results,'snapshots',snapshot_results);
end;
$$;

commit;
