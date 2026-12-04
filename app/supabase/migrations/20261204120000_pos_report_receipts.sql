begin;

create table pos_import_private.drb_coverage_rollout (
  installed_at timestamptz primary key
);
insert into pos_import_private.drb_coverage_rollout values (now());

create table pos_import_private.drb_report_receipts (
  location_id uuid not null references public.locations(id),
  business_date date not null,
  batch_id uuid not null references membership_private.batches(id),
  receipt_order bigint generated always as identity,
  source_rows integer not null check (source_rows >= 0),
  primary key (location_id,business_date,batch_id)
);
alter table pos_import_private.drb_report_receipts enable row level security;
alter table pos_import_private.drb_coverage_rollout enable row level security;
revoke all on pos_import_private.drb_report_receipts, pos_import_private.drb_coverage_rollout
  from public, anon, authenticated, service_role;

-- Commit transactions and the reviewer's site/day attestation together.
create function public.pos_import_center_save_drb(p_file_name text,p_payload jsonb,p_sites text[])
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  first_day date; last_day date; locs uuid[]; result jsonb; batch uuid;
  summary jsonb; state text; conflict boolean:=false; written integer;
begin
  perform pos_import_private.require_admin();
  if reconciliation_private.allowed() is distinct from true then
    raise exception 'Authorized sales reviewer required' using errcode='42501';
  end if;
  first_day:=(p_payload->>'start')::date;
  last_day:=(p_payload->>'end')::date;
  if coalesce(length(btrim(p_file_name)),0) not between 1 and 255
    or p_payload->>'system' is distinct from 'DRB'
    or p_payload->'externallyValidated' is distinct from 'true'::jsonb
    or coalesce(first_day >= date '2026-11-01' and isfinite(first_day) and isfinite(last_day)
      and last_day-first_day between 0 and 92,false) is false
    or coalesce(cardinality(p_sites),0) not between 1 and 20
    or jsonb_typeof(p_payload->'events') is distinct from 'array'
    or p_payload->'snapshots' is distinct from '[]'::jsonb
  then raise exception 'Invalid DRB receipt scope' using errcode='22023'; end if;

  select array_agg(distinct membership_private.site('DRB',code)) into locs from unnest(p_sites) code;
  if array_position(locs,null) is not null or cardinality(locs)<>cardinality(p_sites)
    or exists(select from jsonb_array_elements(p_payload->'events') x
      where (x->>'site'=any(p_sites)) is distinct from true)
  then raise exception 'DRB source rows must belong to the selected locations' using errcode='22023'; end if;

  begin
    result:=public.pos_membership_import('commit',p_payload);
    batch:=(result->>'batch')::uuid;
    if batch is not null then
      insert into pos_import_private.drb_report_receipts(location_id,business_date,batch_id,source_rows)
      select membership_private.site('DRB',s.code),first_day+d.offset_days,batch,coalesce(n.source_rows,0)
      from unnest(p_sites) s(code)
      cross join generate_series(0,last_day-first_day) d(offset_days)
      left join (
        select x->>'site' code,(x->>'date')::date business_date,count(*) source_rows
        from jsonb_array_elements(p_payload->'events') x group by 1,2
      ) n on n.code=s.code and n.business_date=first_day+d.offset_days;
      get diagnostics written=row_count;
    end if;
    state:=case when batch is null then 'Already imported' else 'Saved' end;
    summary:=jsonb_build_object('transactions',coalesce(jsonb_array_length(result->'rows'),0),
      'site-days confirmed',coalesce(written,0));
  exception
    when insufficient_privilege then raise;
    when raise_exception or integrity_constraint_violation or data_exception or sqlstate 'PT409' then
      batch:=null;
      state:='Import Failed';
      conflict:=sqlstate='PT409' or sqlerrm ilike '%preview again%';
      summary:=jsonb_build_object('code',sqlstate);
  end;
  insert into pos_import_private.center_attempts(kind,file_name,locations,starts,ends,state,source_id,results,actor)
  values ('drb-membership',btrim(p_file_name),locs,first_day,last_day,state,batch,summary,auth.uid());
  return jsonb_build_object('status',state,'results',summary,'conflict',conflict);
end;
$$;

revoke all on function public.pos_import_center_save_drb(text,jsonb,text[]) from public, anon, authenticated, service_role;
grant execute on function public.pos_import_center_save_drb(text,jsonb,text[]) to authenticated;

create or replace function public.pos_import_center_coverage_report(p_start date,p_end date,p_offset bigint default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  report jsonb; closures jsonb; gsr_sales jsonb; drb_sales jsonb; new_sales jsonb;
  drb_receipts jsonb; commission_periods jsonb; tracked_from jsonb;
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
        (select coalesce(sum(quantity),0) from membership_private.commission_signups where report_id=r.id) as units
      from membership_private.commission_reports r
      where r.starts<=p_end and r.ends>=p_start
        and not exists(select 1 from membership_private.commission_reports n where n.supersedes=r.id)
    ) d;

    -- The installation day can have legitimate imports from either workflow.
    select jsonb_object_agg(l.id, (o.installed_at at time zone l.timezone)::date+1) into tracked_from
    from public.locations l join pg_catalog.pg_timezone_names z on z.name=l.timezone
    cross join pos_import_private.drb_coverage_rollout o
    where membership_private.site('DRB',split_part(l.site_code,'-',1))=l.id;
  end if;

  return report||jsonb_build_object('closures',closures,'gsr_sales',coalesce(gsr_sales,'[]'),
    'new_sales',coalesce(new_sales,'[]'),'drb_sales',coalesce(drb_sales,'[]'),'drb_receipts',coalesce(drb_receipts,'[]'),
    'commission_periods',coalesce(commission_periods,'[]'),'drb_tracked_from',coalesce(tracked_from,'{}'));
end;
$$;

notify pgrst,'reload schema';
commit;
