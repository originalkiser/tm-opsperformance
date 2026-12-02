begin;

-- A business-calendar exception shared by reporting workflows.
create table configuration_private.operating_closures (
  business_date date not null check (isfinite(business_date)),
  location_id uuid references public.locations(id),
  reason text not null check (length(btrim(reason)) between 1 and 200),
  recorded_by uuid,
  recorded_at timestamptz not null default now(),
  unique nulls not distinct (business_date, location_id)
);
alter table configuration_private.operating_closures enable row level security;
revoke all on configuration_private.operating_closures from public, anon, authenticated, service_role;

insert into configuration_private.operating_closures (business_date, reason)
values ('2026-11-26', 'Thanksgiving');

create function public.pos_import_center_set_closure(p_date date, p_location uuid, p_reason text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform pos_import_private.require_admin();
  if p_date is null or not isfinite(p_date)
     or (p_location is not null and not exists (select 1 from public.locations where id=p_location))
     or (p_reason is not null and length(btrim(p_reason)) not between 1 and 200) then
    raise exception 'Choose a valid closure date, location and reason' using errcode='22023';
  end if;

  if p_reason is null then
    delete from configuration_private.operating_closures
    where business_date=p_date and location_id is not distinct from p_location;
  else
    insert into configuration_private.operating_closures (business_date,location_id,reason,recorded_by)
    values (p_date,p_location,btrim(p_reason),auth.uid())
    on conflict (business_date,location_id) do update
    set reason=excluded.reason,recorded_by=excluded.recorded_by,recorded_at=excluded.recorded_at;
  end if;
  return true;
end;
$$;

create function public.pos_import_center_coverage_report(p_start date,p_end date,p_offset bigint default 0)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  report jsonb;
  closures jsonb;
  gsr_sales jsonb;
  new_sales jsonb;
begin
  -- The existing report enforces active Admin access and the date window.
  report := public.pos_import_center_report(p_start,p_end,p_offset);

  select coalesce(jsonb_agg(jsonb_build_object(
    'day',business_date,'location_id',location_id,'reason',reason)
    order by business_date,location_id),'[]')
  into closures
  from configuration_private.operating_closures where business_date between p_start and p_end;

  if (report->>'reviewer')::boolean then
    select coalesce(jsonb_agg(jsonb_build_object(
      'day',c.business_date,'location_id',c.location_id,'sales',r.document#>'{metrics,memberships}')),'[]')
    into gsr_sales
    from pos_import_private.current_records c
    join pos_import_private.revisions r using (location_id,business_date,revision)
    where c.business_date between p_start and p_end
      and jsonb_typeof(r.document#>'{metrics,memberships}')='number';

    -- Use the latest revision, so reclassifications and re-observations count once.
    select coalesce(jsonb_agg(to_jsonb(d)),'[]') into new_sales
    from (
      select distinct e.location_id,r.business_date as day
      from membership_private.events e
      cross join lateral (
        select v.business_date,v.source
        from membership_private.revisions v where v.event_id=e.id
        order by v.revision desc limit 1
      ) r
      where e.system='DRB' and r.business_date between p_start and p_end and r.source->>'activity'='new'
    ) d;
  end if;

  return report||jsonb_build_object('closures',closures,'gsr_sales',coalesce(gsr_sales,'[]'),
    'new_sales',coalesce(new_sales,'[]'));
end;
$$;

revoke all on function public.pos_import_center_set_closure(date,uuid,text),
  public.pos_import_center_coverage_report(date,date,bigint) from public, anon, authenticated, service_role;
grant execute on function public.pos_import_center_set_closure(date,uuid,text),
  public.pos_import_center_coverage_report(date,date,bigint) to authenticated;

commit;
