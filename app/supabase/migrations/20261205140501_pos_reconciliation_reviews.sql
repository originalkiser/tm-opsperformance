begin;

create table pos_import_private.reconciliation_reviews (
  id bigint generated always as identity primary key,
  location_id uuid not null references public.locations(id),
  kind text not null check (kind in ('drb-membership','mla-activity','mla-commissions')),
  starts date not null,
  ends date not null check (ends - starts between 0 and 92),
  source_fingerprint text not null,
  observed jsonb not null,
  decision text not null check (decision in ('source_difference','excluded_types','correction')),
  evidence text not null check (length(btrim(evidence)) between 1 and 1000),
  corrected_count integer check (corrected_count >= 0),
  reviewer uuid not null,
  recorded_at timestamptz not null default clock_timestamp(),
  check ((decision = 'correction') = (corrected_count is not null))
);
alter table pos_import_private.reconciliation_reviews enable row level security;
revoke all on pos_import_private.reconciliation_reviews from public, anon, authenticated, service_role;
create index reconciliation_reviews_scope on pos_import_private.reconciliation_reviews(location_id,kind,starts,ends,id desc);

create function public.pos_reconciliation_review(
  p_location uuid, p_kind text, p_start date, p_end date,
  p_fingerprint text default null, p_decision text default null,
  p_evidence text default null, p_corrected_count integer default null
)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  report jsonb; source_ids jsonb; observed jsonb; fingerprint text; history jsonb;
  expected integer; saved integer; receipt integer; gsr_days integer;
begin
  perform pos_import_private.require_admin();
  if not reconciliation_private.allowed() then
    raise exception 'Authorized reconciliation reviewer required' using errcode='42501';
  end if;
  if p_location is null or p_kind is null or p_kind not in ('drb-membership','mla-activity','mla-commissions')
    or p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
    or p_end-p_start not between 0 and 92 or (p_kind <> 'mla-commissions' and p_end <> p_start)
    or not exists(select from public.locations l where l.id=p_location and l.exclude_from_reporting is not true)
  then raise exception 'Invalid reconciliation scope' using errcode='22023'; end if;

  -- Use identities as well as amounts so equal-count replacements reopen review.
  select public.pos_import_center_coverage_report(p_start,p_end), jsonb_build_object(
    'gsr', (select jsonb_agg(jsonb_build_array(c.business_date,c.revision) order by c.business_date)
      from pos_import_private.current_records c where c.location_id=p_location and c.business_date between p_start and p_end),
    'membership', (select jsonb_agg(jsonb_build_array(e.id,r.revision) order by e.id)
      from membership_private.events e
      cross join lateral (select v.revision,v.business_date from membership_private.revisions v
        where v.event_id=e.id order by v.revision desc limit 1) r
      where p_kind='drb-membership' and e.system='DRB' and e.location_id=p_location and r.business_date=p_start),
    'receipt', (select max(r.receipt_order) from pos_import_private.drb_report_receipts r
      where p_kind='drb-membership' and r.location_id=p_location and r.business_date=p_start),
    'commission', (select r.id from membership_private.commission_reports r where p_kind='mla-commissions'
      and r.location_id=p_location and r.starts=p_start and r.ends=p_end
      and not exists(select from membership_private.commission_reports n where n.supersedes=r.id)),
    'zero', (select z.recorded_at from pos_import_private.mla_zero_activity z
      where p_kind='mla-activity' and z.location_id=p_location and z.business_date=p_start)
  ) into report, source_ids;
  select sum((r->>'sales')::integer), count(*) into expected,gsr_days
    from jsonb_array_elements(report->'gsr_sales') r where r->>'location_id'=p_location::text;
  if p_kind='drb-membership' then
    saved := coalesce((select (r->>'saved')::integer from jsonb_array_elements(report->'drb_sales') r where r->>'location_id'=p_location::text),0);
    receipt := (select (r->>'source_rows')::integer from jsonb_array_elements(report->'drb_receipts') r where r->>'location_id'=p_location::text);
  elsif p_kind='mla-activity' then
    select 0 into saved from jsonb_array_elements(report->'mla_zero') r
      where r->>'location_id'=p_location::text and not (r->>'superseded')::boolean and expected>0;
  else
    select (r->>'units')::integer into saved from jsonb_array_elements(report->'commission_periods') r
      where r->>'location_id'=p_location::text and r->>'starts'=p_start::text and r->>'ends'=p_end::text;
    if gsr_days <> p_end-p_start+1-(select count(*) from generate_series(0,p_end-p_start) as d(n)
      where exists (select from jsonb_array_elements(report->'closures') r
        where r->>'day'=(p_start+d.n)::text and (r->>'location_id' is null or r->>'location_id'=p_location::text))
      and not exists(select from jsonb_array_elements(report->'gsr_sales') r
        where r->>'day'=(p_start+d.n)::text and r->>'location_id'=p_location::text))
    then expected:=null; else expected:=coalesce(expected,0); end if;
  end if;

  observed := jsonb_build_object('expected',expected,'saved',saved,'receipt',receipt);
  fingerprint := encode(sha256(convert_to((source_ids||observed)::text,'UTF8')),'hex');

  if p_decision is not null then
    if p_fingerprint is distinct from fingerprint or saved is null
      or not (coalesce(expected<>saved,false) or coalesce(receipt<>saved,false))
    then raise exception 'Sources changed or no discrepancy remains. Reload before reviewing.' using errcode='22023'; end if;
    insert into pos_import_private.reconciliation_reviews
      (location_id,kind,starts,ends,source_fingerprint,observed,decision,evidence,corrected_count,reviewer)
    values (p_location,p_kind,p_start,p_end,fingerprint,observed,p_decision,btrim(p_evidence),p_corrected_count,auth.uid());
  end if;

  select coalesce(jsonb_agg(to_jsonb(r)-'location_id'-'kind'-'starts'-'ends' order by r.id desc),'[]')
    into history from pos_import_private.reconciliation_reviews r
    where (r.location_id,r.kind,r.starts,r.ends)=(p_location,p_kind,p_start,p_end);
  return jsonb_build_object('fingerprint',fingerprint,'observed',observed,'history',history,
    'discrepancy',saved is not null and (coalesce(expected<>saved,false) or coalesce(receipt<>saved,false)));
end;
$$;

revoke all on function public.pos_reconciliation_review(uuid,text,date,date,text,text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.pos_reconciliation_review(uuid,text,date,date,text,text,text,integer) to authenticated;
notify pgrst,'reload schema';
commit;
