-- Allow saving the new column without replacing personal or company layouts.
do $patch$
declare
  definition text := pg_get_functiondef('public.site_performance_company_layout(jsonb)'::regprocedure);
begin
  if position('''netNewDaily'',''memberGrowthPct''' in definition)=0 then
    raise exception 'Unexpected site layout allowlist';
  end if;
  execute replace(definition,'''netNewDaily'',''memberGrowthPct''','''startingMembers'',''netNewDaily'',''memberGrowthPct''');
end
$patch$;

-- Weekly Google-only aggregates. No reviewer names, messages or replies.
create function public.bloom_google_week(p_sites uuid[], p_end date)
returns table(location_id uuid, reviews bigint, stars bigint)
language plpgsql stable security definer set search_path='' as $$
begin
  if not exists(select from public.user_profiles p where p.id=auth.uid() and p.role='admin'
    and p.is_active and p.deleted_at is null) then raise insufficient_privilege; end if;
  if p_end is null or extract(dow from p_end)<>6 or p_end-6 < (now() at time zone 'America/New_York')::date-90
    or coalesce(cardinality(p_sites),0) not between 1 and 60 then return; end if;
  return query
    select l.id, count(r.id), sum(r.rating)
    from dvt_private.snapshot_sites x join public.locations l on l.id=x.location_id
    left join dvt_private.combined_customer_reviews r on r.site_code=x.site_code
      and r.review_date between p_end-6 and p_end and lower(btrim(r.source))='google'
    where x.snapshot_id=(select s.id from dvt_private.snapshots s where s.status='published' order by s.source_at desc limit 1)
      and l.id=any(p_sites) and l.exclude_from_reporting is not true and x.site_code<>'1509'
    group by l.id;
end;
$$;
revoke all on function public.bloom_google_week(uuid[],date) from public,anon,authenticated;
grant execute on function public.bloom_google_week(uuid[],date) to authenticated;
