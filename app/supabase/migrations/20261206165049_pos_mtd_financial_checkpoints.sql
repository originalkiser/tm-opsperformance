begin;

create table pos_import_private.mtd_batches (
  id bigint generated always as identity primary key,
  file_sha256 text not null unique check (file_sha256 ~ '^[0-9a-f]{64}$'),
  file_name text not null check (length(file_name) between 1 and 255),
  system text not null check (system in ('DRB','Micrologic')),
  period_kind text not null check (period_kind in ('daily','mtd')),
  month_start date not null,
  period_end date not null,
  source_period jsonb not null,
  imported_by uuid not null,
  imported_at timestamptz not null default statement_timestamp(),
  check (month_start >= date '2026-11-01' and month_start = date_trunc('month', period_end)::date
    and period_end >= month_start)
);

create table pos_import_private.mtd_checkpoints (
  batch_id bigint not null references pos_import_private.mtd_batches(id),
  location_id uuid not null references public.locations(id),
  document jsonb not null,
  status text not null check (status in ('completed','provisional')),
  incomplete_evidence boolean not null,
  confirmed_by uuid,
  confirmed_at timestamptz,
  primary key (batch_id, location_id)
);
create index on pos_import_private.mtd_checkpoints(location_id, batch_id desc);
alter table pos_import_private.mtd_batches enable row level security;
alter table pos_import_private.mtd_checkpoints enable row level security;
revoke all on pos_import_private.mtd_batches,pos_import_private.mtd_checkpoints from public,anon,authenticated;

create function public.pos_mtd_save(p_filename text, p_sha text, p_system text, p_period jsonb, p_rows jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  start_day date := (p_period->>'start')::date;
  end_day date := (p_period->>'end')::date;
  generated_day date := (p_period->>'generatedDate')::date;
  period_kind text := p_period->>'kind';
  local_day date;
  evidence boolean;
  saved_batch bigint;
  item jsonb;
  site uuid;
  doc jsonb;
  provisional_count integer := 0;
begin
  perform pos_import_private.require_admin();
  if coalesce(p_system,'') not in ('DRB','Micrologic') or start_day is null or end_day is null
    or start_day < date '2026-11-01' or coalesce(period_kind,'') not in ('daily','mtd')
    or (period_kind='mtd' and (start_day <> date_trunc('month',end_day)::date or end_day <= start_day))
    or (period_kind='daily' and start_day<>end_day) or octet_length(p_period::text)>2000
    or coalesce(p_sha,'') !~ '^[0-9a-f]{64}$' or coalesce(length(p_filename),0) not between 1 and 255
    or jsonb_typeof(p_rows) is distinct from 'array' or octet_length(p_rows::text)>2000000 then
    raise exception 'Invalid MTD workbook.';
  end if;
  if jsonb_array_length(p_rows) not between 1 and 30 then raise exception 'Invalid MTD workbook location count.'; end if;
  evidence := case when p_system='DRB' then
    coalesce(p_period->>'requestedStart','') ~* ' [0-9]{1,2}:[0-9]{2}'
      and coalesce(p_period->>'requestedStart','') !~* ' (12:00(:00)? AM|00:00(:00)?)$'
    or coalesce(p_period->>'requestedEnd','') ~* ' [0-9]{1,2}:[0-9]{2}'
      and coalesce(p_period->>'requestedEnd','') !~* ' (11:59(:59)? PM|23:59(:59)?)$'
    else coalesce(generated_day <= end_day,false) end;

  insert into pos_import_private.mtd_batches(file_sha256,file_name,system,period_kind,month_start,period_end,source_period,imported_by)
    values(p_sha,p_filename,p_system,period_kind,date_trunc('month',end_day)::date,end_day,p_period,auth.uid())
    on conflict(file_sha256) do nothing returning id into saved_batch;
  if saved_batch is null then return jsonb_build_object('status','Already imported'); end if;

  for item in select value from jsonb_array_elements(p_rows) loop
    site := (item->>'locationId')::uuid;
    doc := item->'document';
    select (statement_timestamp() at time zone coalesce(nullif(btrim(l.timezone),''),'America/Chicago'))::date
      into local_day from public.locations l where l.id=site and l.exclude_from_reporting is not true
      and split_part(l.site_code,'-',1)=pos_import_private.site_code(p_system,item->>'sourceId');
    if not found or end_day>local_day then raise exception 'MTD cutoff or source location is invalid.'; end if;
    perform pos_import_private.validate_document(doc,p_system);
    if doc#>>'{metrics,total}' is null and doc#>>'{metrics,washes}' is null and doc#>>'{metrics,memberships}' is null then
      raise exception 'No usable MTD results.';
    end if;
    insert into pos_import_private.mtd_checkpoints(batch_id,location_id,document,status,incomplete_evidence)
      values(saved_batch,site,doc,case when end_day<local_day and not evidence then 'completed' else 'provisional' end,evidence);
    if end_day=local_day or evidence then provisional_count := provisional_count+1; end if;
  end loop;
  return jsonb_build_object('status',case when provisional_count>0 then 'Saved provisional' else 'Saved completed' end,
    'results',jsonb_build_object('Locations',jsonb_array_length(p_rows),'Provisional',provisional_count));
end;
$$;

create function public.pos_mtd_seen(p_sha text)
returns boolean language plpgsql stable security definer set search_path = '' as $$
begin
  perform pos_import_private.require_admin();
  return exists(select 1 from pos_import_private.mtd_batches where file_sha256=p_sha);
end;
$$;

create function public.pos_mtd_confirm(p_batch bigint)
returns integer language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  perform pos_import_private.require_admin();
  update pos_import_private.mtd_checkpoints set status='completed',confirmed_by=auth.uid(),confirmed_at=statement_timestamp()
    where batch_id=p_batch and status='provisional' and not incomplete_evidence
      and not exists (
        select 1 from pos_import_private.mtd_batches old, pos_import_private.mtd_batches newer
        join pos_import_private.mtd_checkpoints c on c.batch_id=newer.id
        where old.id=p_batch and newer.month_start=old.month_start and newer.period_kind=old.period_kind
          and (old.period_kind='mtd' or newer.period_end=old.period_end)
          and c.location_id=mtd_checkpoints.location_id and
          (newer.period_end>old.period_end or newer.period_end=old.period_end and newer.id>old.id)
      );
  get diagnostics changed = row_count;
  return changed;
end;
$$;

create function public.pos_mtd_report(p_start date,p_end date,p_locations uuid[],p_history boolean default false)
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
      select b.id,c.location_id,b.system,b.month_start,b.period_end,c.status,b.period_kind,c.document,b.file_name,c.incomplete_evidence,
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
        d.business_date,'daily','daily',r.document,null::text,false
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

revoke all on function public.pos_mtd_save(text,text,text,jsonb,jsonb),public.pos_mtd_confirm(bigint),public.pos_mtd_seen(text),
  public.pos_mtd_report(date,date,uuid[],boolean) from public,anon,authenticated,service_role;
grant execute on function public.pos_mtd_save(text,text,text,jsonb,jsonb),public.pos_mtd_confirm(bigint),public.pos_mtd_seen(text),
  public.pos_mtd_report(date,date,uuid[],boolean) to authenticated;
notify pgrst,'reload schema';
commit;
