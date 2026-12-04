begin;

-- Keep positive source units and refund units independently, including when they offset.
alter table membership_private.commission_signups
  drop constraint commission_signups_quantity_check,
  add column refund_quantity integer not null default 0,
  add constraint commission_signups_quantity_check check (
    quantity between 0 and 999999 and refund_quantity between 0 and 999999
    and quantity+refund_quantity>0
  );

create table pos_import_private.mla_zero_activity (
  location_id uuid not null references public.locations(id),
  business_date date not null,
  evidence text not null check (length(btrim(evidence)) between 1 and 300),
  actor uuid not null,
  recorded_at timestamptz not null default now(),
  primary key(location_id,business_date)
);
alter table pos_import_private.mla_zero_activity enable row level security;
revoke all on pos_import_private.mla_zero_activity from public, anon, authenticated, service_role;

create function pos_import_private.mla_activity_exists(p_location uuid,p_date date)
returns boolean language sql stable set search_path='' as $$
  select exists(
    select from membership_private.events e
    cross join lateral (select r.business_date from membership_private.revisions r
      where r.event_id=e.id order by r.revision desc limit 1) latest
    where e.system='Micrologic' and e.location_id=p_location and latest.business_date=p_date
  ) or exists(
    select from membership_private.snapshots s where s.location_id=p_location and s.business_date=p_date
  );
$$;
revoke all on function pos_import_private.mla_activity_exists(uuid,date) from public, anon, authenticated, service_role;

create function public.pos_import_center_confirm_mla_zero(p_location uuid,p_date date,p_evidence text)
returns boolean language plpgsql security definer set search_path='' as $$
declare site_timezone text;
begin
  perform pos_import_private.require_admin();
  if reconciliation_private.allowed() is distinct from true then
    raise exception 'Authorized sales reviewer required' using errcode='42501';
  end if;
  -- Serialize with membership commits and hold the existing access checks through the write.
  perform 1 from public.user_profiles where id=auth.uid() for share;
  perform 1 from reconciliation_private.reviewers where user_id=auth.uid() for share;
  perform pos_import_private.require_admin();
  if reconciliation_private.allowed() is distinct from true then
    raise exception 'Authorized sales reviewer required' using errcode='42501';
  end if;
  select z.name into site_timezone from public.locations l
  join pg_catalog.pg_timezone_names z on z.name=l.timezone
  where l.id=p_location and membership_private.site('Micrologic',split_part(l.site_code,'-',1))=l.id;
  if site_timezone is null or p_date is null or not isfinite(p_date) or p_date<date '2026-11-01'
    or p_date >= (now() at time zone site_timezone)::date
    or coalesce(length(btrim(p_evidence)),0) not between 1 and 300
  then raise exception 'Choose a completed Micrologic business date and provide source evidence' using errcode='22023'; end if;

  if current_setting('transaction_isolation')<>'read committed' then
    raise exception 'Use read committed for zero activity confirmations';
  end if;
  perform pg_advisory_xact_lock(761241,1);
  if pos_import_private.mla_activity_exists(p_location,p_date) then
    raise exception 'Saved Unlimited Detailed activity exists for this location and date' using errcode='22023';
  end if;
  insert into pos_import_private.mla_zero_activity(location_id,business_date,evidence,actor)
    values(p_location,p_date,btrim(p_evidence),auth.uid())
    on conflict(location_id,business_date) do nothing;
  return found;
end;
$$;
revoke all on function public.pos_import_center_confirm_mla_zero(uuid,date,text) from public, anon, authenticated, service_role;
grant execute on function public.pos_import_center_confirm_mla_zero(uuid,date,text) to authenticated;


create or replace function membership_private.commission_status(username text, product text)
returns text language sql immutable set search_path='' as $$
  select case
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
   coalesce(sum(net_quantity) filter(where status in ('employee-plan','kiosk')),0) excluded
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
   (r.document#>>'{metrics,memberships}')::int gsr,
   (select aggregate.eligible_total from scopes s cross join lateral (select coalesce(sum(c.quantity),0) eligible_total
   from commission c where c.id=s.id) aggregate where s.location_id=d.loc and s.starts=d.day_date and s.ends=d.day_date) as commission_daily_observed,
   exists(select from scopes s where s.location_id=d.loc and d.day_date between s.starts and s.ends
      and (s.starts<>s.ends or s.active_only or exists(select from commission c where c.id=s.id
        and (c.status='unknown-product' or (c.status in ('eligible','eligible-unknown-tier') and c.employee_id is null)))))
      as commission_provisional,
   (select count(*) from latest e where e.location_id=d.loc and e.business_date=d.day_date
    and e.source->>'activity'='new') observed,
   (select count(*) from latest e where e.location_id=d.loc and e.business_date=d.day_date
    and (e.attribution in ('unmatched','ambiguous','name-conflict') or e.source->>'activity'='unresolved')) unresolved,
   exists(select 1 from membership_private.batches b where d.day_date between b.starts and b.ends and exists(
    select 1 from membership_private.observations o join membership_private.events e on e.id=o.event_id
    where o.batch_id=b.id and e.location_id=d.loc
   )) or exists(select from scopes s where s.included and s.location_id=d.loc and d.day_date between s.starts and s.ends) imported
  from dates d left join pos_import_private.current_records c on (c.location_id,c.business_date)=(d.loc,d.day_date)
  left join pos_import_private.revisions r on (r.location_id,r.business_date,r.revision)=(c.location_id,c.business_date,c.revision)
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

create or replace function public.pos_import_center_save(p_kind text, p_file_name text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  first_day date; last_day date; locs uuid[]; system_code text; result jsonb;
  summary jsonb; failed_scope jsonb; source_id uuid; state text; conflict boolean:=false;
begin
  perform pos_import_private.require_admin();
  if p_kind is null or p_kind not in ('gsr','drb-membership','mla-activity','mla-commissions')
    or coalesce(length(btrim(p_file_name)),0) not between 1 and 255
    or coalesce(jsonb_typeof(p_payload),'') <> 'object'
    or pg_column_size(p_payload)>10000000 then
    raise exception 'Invalid POS workbook metadata' using errcode='22023';
  end if;
  if p_kind<>'gsr' and reconciliation_private.allowed() is distinct from true then
    raise exception 'Authorized sales reviewer required' using errcode='42501';
  end if;
  if p_kind='gsr' then
    first_day:=(p_payload->>'p_day')::date; last_day:=first_day;
    select array_agg(distinct l.id) into locs
    from jsonb_array_elements(p_payload->'p_rows') x
    join public.locations l on l.id=(x->>'locationId')::uuid
      and split_part(l.site_code,'-',1)=pos_import_private.site_code(p_payload->>'p_system',x->>'sourceId')
      and l.exclude_from_reporting is not true;
  else
    system_code:=case when p_kind='drb-membership' then 'DRB' else 'Micrologic' end;
    first_day:=(p_payload->>'start')::date; last_day:=(p_payload->>'end')::date;
    if p_kind='mla-commissions' then
      locs:=array[membership_private.site(system_code,p_payload->>'site')];
    else
      if p_payload->>'system' is distinct from system_code then
        raise exception 'Invalid POS workbook type' using errcode='22023';
      end if;
      select array_agg(distinct loc) into locs from (
        select membership_private.site(system_code,x->>'site') loc
        from jsonb_array_elements(coalesce(p_payload->'events','[]')||coalesce(p_payload->'snapshots','[]')) x
      ) locations where loc is not null;
    end if;
  end if;
  if first_day is null or last_day is null or not isfinite(first_day) or not isfinite(last_day)
     or last_day-first_day not between 0 and 366 or coalesce(cardinality(locs),0)=0 or array_position(locs,null) is not null then
    raise exception 'Invalid POS workbook scope' using errcode='22023';
  end if;

  begin
    if p_kind='gsr' then
      result:=public.pos_daily_commit(btrim(p_file_name),p_payload->>'p_sha',p_payload->>'p_parser',
        p_payload->>'p_system',first_day,p_payload->'p_rows');
      source_id:=(result->>'batchId')::uuid;
      summary:=result-array['batchId','fileDuplicate'];
    elsif p_kind='mla-commissions' then
      result:=public.pos_membership_commissions('commit',p_payload);
      source_id:=case when not coalesce((result->>'repeat')::boolean,false) then (result->>'report')::uuid end;
      summary:=jsonb_build_object(
        'signup units',(select coalesce(sum((x->>'reported')::int),0) from jsonb_array_elements(result->'users') x),
        'gross signup units',(select coalesce(sum((x->>'gross')::int),0) from jsonb_array_elements(result->'users') x),
        'refund units',(select coalesce(sum((x->>'refunds')::int),0) from jsonb_array_elements(result->'users') x),
        'credited',(select coalesce(sum((x->>'credited')::int),0) from jsonb_array_elements(result->'users') x),
        'superseded prior report',result->>'replaces' is not null);
    else
      result:=public.pos_membership_import('commit',p_payload);
      source_id:=(result->>'batch')::uuid;
      summary:=jsonb_build_object('transactions',coalesce(jsonb_array_length(result->'rows'),0),
        'snapshot groups',coalesce(jsonb_array_length(result->'snapshots'),0));
    end if;
    state:=case when source_id is null then 'Already imported' else 'Saved' end;
  exception
    when insufficient_privilege then raise;
    when raise_exception or integrity_constraint_violation or data_exception or sqlstate 'PT409' then
      -- The subtransaction rolls back all source writes on a rejected import.
      -- Do not persist source payloads, identifiers, or database error details.
      state:='Import Failed';
      source_id:=null;
      conflict:=sqlstate='PT409' or sqlerrm ilike '%preview again%';
      summary:=jsonb_build_object('code',sqlstate);
  end;
  if state='Import Failed' and p_kind in ('drb-membership','mla-activity') then
    select coalesce(jsonb_agg(jsonb_build_object('kind',p_kind,'locations',array[loc],'start',business_day,'end',business_day)),'[]') into failed_scope
    from (
      select distinct membership_private.site(system_code,x->>'site') loc,x->>'date' as business_day
      from jsonb_array_elements(coalesce(p_payload->'events','[]')||coalesce(p_payload->'snapshots','[]')) x
      where x->>'date' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    ) scope where loc is not null;
  end if;
  insert into pos_import_private.center_attempts(kind,file_name,locations,starts,ends,state,source_id,results,failure_scope,actor)
  values (p_kind,btrim(p_file_name),locs,first_day,last_day,state,source_id,summary,failed_scope,auth.uid());
  return jsonb_build_object('status',state,'results',summary,'conflict',conflict);
end;
$$;

create or replace function public.pos_import_center_report(p_start date,p_end date,p_offset bigint default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare report jsonb; reviewer boolean;
begin
  perform pos_import_private.require_admin();
  reviewer:=reconciliation_private.allowed() is true;
  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
    or p_end-p_start not between 0 and 92 then
    raise exception 'Choose a coverage window up to 93 calendar days' using errcode='22023';
  end if;
  with sites as materialized (
    select l.id,l.site_code,l.name,l.timezone,case when membership_private.site('DRB',split_part(l.site_code,'-',1))=l.id
      then 'DRB' else 'Micrologic' end as system
    from public.locations l where l.exclude_from_reporting is not true and l.id in
      (membership_private.site('DRB',split_part(l.site_code,'-',1)),membership_private.site('Micrologic',split_part(l.site_code,'-',1)))
  ), expected as (
    select s.*,t.kind from sites s
    cross join lateral (select 'gsr' kind
      union all select 'drb-membership' where reviewer and s.system='DRB'
      union all select 'mla-activity' where reviewer and s.system='Micrologic'
      union all select 'mla-commissions' where reviewer and s.system='Micrologic') t
  ), active_commissions as materialized (
    select r.* from membership_private.commission_reports r where reviewer
      and not exists(select 1 from membership_private.commission_reports newer where newer.supersedes=r.id)
  ), last_observation as (
    select o.event_id,o.revision,max(b.created_at) observed_at
    from membership_private.observations o join membership_private.batches b on b.id=o.batch_id
    where reviewer group by o.event_id,o.revision
  ), intervals as (
    select c.location_id,'gsr' kind,c.business_date starts,c.business_date ends,
      b.imported_at
    from pos_import_private.current_records c
    join pos_import_private.revisions r using(location_id,business_date,revision)
    join pos_import_private.batches b on b.id=r.batch_id
    union all
    select e.location_id,case e.system when 'DRB' then 'drb-membership' else 'mla-activity' end,
      r.business_date,r.business_date,greatest(b.created_at,o.observed_at)
    from membership_private.events e
    join lateral (select v.business_date,v.batch_id,v.revision from membership_private.revisions v where v.event_id=e.id order by revision desc limit 1) r on true
    join membership_private.batches b on b.id=r.batch_id
    left join last_observation o on o.event_id=e.id and o.revision=r.revision where reviewer
    union all
    select s.location_id,'mla-activity',s.business_date,s.business_date,b.created_at
    from membership_private.snapshots s join membership_private.batches b on b.id=s.batch_id
    where reviewer and b.system='Micrologic'
    union all
    select location_id,'mla-commissions',starts,ends,received_at from active_commissions
  ), coverage as (
    select e.id location_id,e.site_code,e.name,e.timezone,e.kind,
      max(i.ends) latest,max(i.imported_at) last_import,
      range_agg(daterange(greatest(i.starts,p_start),least(i.ends,p_end),'[]'))
        filter (where i.ends>=p_start and i.starts<=p_end) ranges
    from expected e left join intervals i on i.location_id=e.id and i.kind=e.kind
    group by e.id,e.site_code,e.name,e.timezone,e.kind
  ), membership_batches as (
    select b.id,b.starts,b.ends,b.system,b.created_at,
      coalesce((select array_agg(distinct location_id) from (
        select e.location_id from membership_private.observations o join membership_private.events e on e.id=o.event_id where o.batch_id=b.id
        union select s.location_id from membership_private.snapshots s where s.batch_id=b.id
      ) scoped),'{}'::uuid[]) locations,
      (select count(*) from membership_private.observations o where o.batch_id=b.id) observations,
      (select count(*) from membership_private.snapshots s where s.batch_id=b.id) snapshots
    from membership_private.batches b where reviewer and b.ends>=p_start and b.starts<=p_end
  ), history as (
    select 'attempt-'||a.id id,a.attempted_at,a.kind,a.file_name,a.locations,a.starts,a.ends,
      case when a.kind='mla-commissions' and a.state='Saved' and exists(
        select 1 from membership_private.commission_reports r where r.supersedes=a.source_id) then 'Superseded' else a.state end state,
      a.results
    from pos_import_private.center_attempts a
    where (reviewer or a.kind='gsr') and a.ends>=p_start and a.starts<=p_end
    union all
    select b.id::text,b.imported_at,'gsr',b.file_name,array_agg(distinct r.location_id),b.business_date,b.business_date,
      'Saved',jsonb_build_object('location records',count(*))
    from pos_import_private.batches b join pos_import_private.revisions r on r.batch_id=b.id
    where b.business_date between p_start and p_end and not exists (
      select 1 from pos_import_private.center_attempts a where a.kind='gsr' and a.source_id=b.id)
    group by b.id
    union all
    select b.id::text,b.created_at,case b.system when 'DRB' then 'drb-membership' else 'mla-activity' end,null,
      b.locations,b.starts,b.ends,'Saved',jsonb_build_object('transactions',b.observations,'snapshot groups',b.snapshots)
    from membership_batches b where not exists (
      select 1 from pos_import_private.center_attempts a where a.kind in ('drb-membership','mla-activity') and a.source_id=b.id)
    union all
    select r.id::text,r.received_at,'mla-commissions',null,array[r.location_id],r.starts,r.ends,
      case when exists(select 1 from active_commissions a where a.id=r.id) then 'Saved' else 'Superseded' end,
      (select jsonb_build_object('signup units',coalesce(sum(quantity-refund_quantity),0),
      'gross signup units',coalesce(sum(quantity),0),'refund units',coalesce(sum(refund_quantity),0))
      from membership_private.commission_signups where report_id=r.id)
    from membership_private.commission_reports r where reviewer and r.ends>=p_start and r.starts<=p_end and not exists (
      select 1 from pos_import_private.center_attempts a where a.kind='mla-commissions' and a.source_id=r.id)
  ), page as (
    select * from history order by attempted_at desc,id desc limit 101 offset greatest(coalesce(p_offset,0),0)
  )
  select jsonb_build_object(
    'reviewer',reviewer,
    'coverage',coalesce((select jsonb_agg((to_jsonb(c)-'ranges')||jsonb_build_object('ranges',
      coalesce((select jsonb_agg(jsonb_build_object('start',lower(r),'end',upper(r)-1) order by lower(r)) from unnest(c.ranges) r),'[]')))
      from coverage c),'[]'),
    'failures',coalesce((select jsonb_agg(f.scope)
      from pos_import_private.center_attempts a
      cross join lateral jsonb_array_elements(coalesce(a.failure_scope,
        jsonb_build_array(jsonb_build_object('kind',a.kind,'locations',a.locations,'start',a.starts,'end',a.ends)))) f(scope)
      where a.state='Import Failed' and (reviewer or a.kind='gsr')
      and a.ends>=p_start and a.starts<=p_end),'[]'),
    'history',coalesce((select jsonb_agg(to_jsonb(p) order by attempted_at desc,id desc)
      from (select * from page limit 100) p),'[]'),
    'has_more',(select count(*)>100 from page)
  ) into report;
  return report;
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
      'sales',r.document#>'{metrics,memberships}'))
    into gsr_sales
    from pos_import_private.current_records c join pos_import_private.revisions r using(location_id,business_date,revision)
    where c.business_date between p_start and p_end
      and jsonb_typeof(r.document#>'{metrics,memberships}')='number';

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
          coalesce(sum(refund_quantity),0) refunds from membership_private.commission_signups where report_id=r.id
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
