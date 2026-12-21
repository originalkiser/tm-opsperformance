begin;

-- Keep supplemental rows separate so a later DVT can take precedence without
-- changing published fingerprints, review occurrences or rollback data.
create function dvt_private.review_key(platform text, author text, body text)
returns bytea immutable language sql set search_path='' as $$
  select sha256(convert_to(jsonb_build_array(lower(btrim(platform)),lower(btrim(author)),
    case when lower(btrim(author)) in ('','anonymous','a google user','google user','[deleted]')
      then regexp_replace(btrim(body),'[[:space:]]+',' ','g') end)::text,'UTF8'))
$$;

create table dvt_private.activity_reviews (
  id bigint generated always as identity primary key,
  site_code text not null, review_date date not null, source text not null,
  reviewer text not null, rating smallint not null check (rating between 1 and 5),
  message text not null, public_response text not null,
  imported_at timestamptz not null default now(), imported_by uuid not null
);
create unique index activity_one_review on dvt_private.activity_reviews
  (site_code,review_date,dvt_private.review_key(source,reviewer,message),md5(message));
create table dvt_private.activity_days (
  site_code text not null, review_date date not null, counts jsonb not null,
  primary key(site_code,review_date)
);
alter table dvt_private.activity_reviews enable row level security;
alter table dvt_private.activity_days enable row level security;

-- IDs below zero occupy a separate range in the existing paged history.
create view dvt_private.combined_customer_reviews as
  select id,site_code,review_date,source,reviewer,rating,message,public_response
  from dvt_private.customer_reviews
  union all
  select -a.id,a.site_code,a.review_date,a.source,a.reviewer,a.rating,a.message,a.public_response
  from dvt_private.activity_reviews a
  where not exists (select from dvt_private.customer_reviews d
    where d.site_code=a.site_code and d.review_date=a.review_date
      and dvt_private.review_key(d.source,d.reviewer,d.message)=dvt_private.review_key(a.source,a.reviewer,a.message));

create function dvt_private.refresh_activity_days() returns void language plpgsql set search_path='' as $$
begin
  delete from dvt_private.activity_reviews where review_date < (now() at time zone 'America/New_York')::date-90;
  insert into dvt_private.activity_days
  select site_code,review_date,jsonb_build_array(count(*) filter(where rating=1),count(*) filter(where rating=2),
    count(*) filter(where rating=3),count(*) filter(where rating=4),count(*) filter(where rating=5))
  from dvt_private.combined_customer_reviews
  join (select distinct site_code,review_date from dvt_private.activity_reviews) a using(site_code,review_date)
  group by site_code,review_date
  on conflict(site_code,review_date) do update set counts=excluded.counts
    where activity_days.counts<>excluded.counts;
end
$$;

create function public.import_activity_reviews(p_rows jsonb,p_token text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  today date := (now() at time zone 'America/New_York')::date;
  snapshot uuid;
  summary jsonb;
  additions jsonb;
  token text;
begin
  if not coalesce(configuration_private.is_super_admin(actor),false) then
    raise insufficient_privilege using message='Super Admin access is required';
  end if;
  perform pg_advisory_xact_lock(98351171);
  select h.snapshot_id into snapshot from dvt_private.publication_history h order by h.id desc limit 1;
  if snapshot is null then raise exception 'Import Full DVT first.'; end if;
  if exists(select from dvt_private.review_detail_jobs j join dvt_private.snapshots s on s.id=j.snapshot_id
            where s.status='published' and not j.complete) then
    raise exception 'Finish processing DVT review details first.';
  end if;
  if p_rows is null or jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows) not between 1 and 8000
    or exists(select from jsonb_to_recordset(p_rows) r(code text,date date,source text,reviewer text,rating numeric,message text,response text)
      where r.date is null or r.date>today or r.rating is null or r.rating not in (1,2,3,4,5)
        or coalesce(length(btrim(source)),0) not between 1 and 120 or reviewer is null or length(reviewer)>500
        or message is null or length(message)>16000 or response is null or length(response)>16000
        or not exists(select from dvt_private.snapshot_sites x join public.locations l on x.location_id=l.id
          where x.snapshot_id=snapshot and x.site_code=r.code and x.site_code<>'1509' and l.exclude_from_reporting is not true))
    then raise exception 'Check Activity Report sites, review dates, stars and text lengths.'; end if;

  with incoming as (
    select n+9 as feed_row,r.*,dvt_private.review_key(source,reviewer,message) as identity_key,
      regexp_replace(btrim(message),'[[:space:]]+',' ','g') as body
    from jsonb_array_elements(p_rows) with ordinality j(v,n)
    cross join lateral jsonb_to_record(v) r(code text,date date,source text,reviewer text,rating smallint,message text,response text)
  ), ranked as (
    select *,row_number() over(partition by code,date,identity_key,body order by (response=''),feed_row) as seq,
      min(rating) over w <> max(rating) over w as conflict
    from incoming window w as (partition by code,date,identity_key,body)
  ), known as materialized (
    select site_code,review_date,dvt_private.review_key(source,reviewer,message) as identity_key,
      regexp_replace(btrim(message),'[[:space:]]+',' ','g') as body,rating
    from dvt_private.combined_customer_reviews where review_date>=today-90
  ), incomplete_days as (
    -- Older snapshots can have daily totals without the underlying review
    -- text. Never guess which reviews belong to that missing history.
    select days.code,days.date
    from (select distinct code,date from incoming) days
    join dvt_private.review_feeds f on f.snapshot_id=snapshot
    left join (select site_code,review_date,count(*) n from dvt_private.customer_reviews
               where review_date>=today-90 group by site_code,review_date) d
      on d.site_code=days.code and d.review_date=days.date
    where (select sum(v::int) from jsonb_array_elements_text(f.sites->days.code->(days.date::text)) a(v))>coalesce(d.n,0)
  ), classified as (
    select r.*,case when r.date<today-90 then 'expired'
      when conflict then 'held' when seq>1 then 'repeated'
      when matched.rating is not null then 'existing' when person.identity_key is not null or gap.code is not null then 'held'
      else 'new' end as decision
    from ranked r
    left join incomplete_days gap on gap.code=r.code and gap.date=r.date
    left join (select distinct site_code,review_date,identity_key from known) person
      on person.site_code=r.code and person.review_date=r.date and person.identity_key=r.identity_key
    left join (select distinct * from known) matched
      on matched.site_code=r.code and matched.review_date=r.date and matched.identity_key=r.identity_key
        and matched.body=r.body and matched.rating=r.rating
  )
  select jsonb_build_object('total',count(*),'first_day',min(date),'last_day',max(date),
    'new_count',count(*) filter(where decision='new'),'existing',count(*) filter(where decision='existing'),
    'expired',count(*) filter(where decision='expired'),'held',count(*) filter(where decision='held'),
    'repeated',count(*) filter(where decision='repeated'),
    'skipped_rows',coalesce(jsonb_agg(feed_row order by feed_row) filter(where decision in ('repeated','held')),'[]')),
    coalesce(jsonb_agg(feed_row-10 order by feed_row) filter(where decision='new'),'[]')
    into summary,additions from classified;

  token:=encode(sha256(convert_to(jsonb_build_array(actor,snapshot,p_rows,summary,additions)::text,'UTF8')),'hex');
  if p_token is not null then
    if token<>p_token then raise exception 'Review data changed. Choose the report again to refresh the preview.'; end if;
    insert into dvt_private.activity_reviews(site_code,review_date,source,reviewer,rating,message,public_response,imported_by)
      select code,date,source,reviewer,rating,message,response,actor from jsonb_array_elements_text(additions) j(idx)
      cross join lateral jsonb_to_record(p_rows->(idx::int)) r(code text,date date,source text,reviewer text,rating smallint,message text,response text);
    perform dvt_private.refresh_activity_days();
  end if;
  return summary || jsonb_build_object('token',token,'applied',p_token is not null);
end
$$;

-- Use one set of daily buckets, never add two overlapping totals. Keep the
-- snapshot on ties or if some historical detail is unavailable.
create function dvt_private.activity_overlay(code text,prior jsonb,lo date,hi date)
returns jsonb stable language sql set search_path='' as $$
  select coalesce(prior,'{}') || coalesce(jsonb_object_agg(review_date::text,counts),'{}')
  from dvt_private.activity_days
  where site_code=code and review_date between lo and hi
    and (select sum(n::int) from jsonb_array_elements_text(counts) v(n)) >
      coalesce((select sum(n::int) from jsonb_array_elements_text(prior->(review_date::text)) v(n)),0)
$$;

do $patch$
declare
  history text:=pg_get_functiondef('public.customer_review_history(jsonb,jsonb,boolean,integer)'::regprocedure);
  metrics text:=pg_get_functiondef('dvt_private.report_official_metrics(uuid[],date,date,boolean,boolean)'::regprocedure);
  drain text:=pg_get_functiondef('dvt_private.drain_review_details()'::regprocedure);
begin
  if history not like '%join dvt_private.customer_reviews r%' or history not like '%(select detected_at from dvt_private.review_detail_state)%'
    or metrics not like '%jsonb_each(rf.sites->x.site_code)%' or metrics not like '%least(rf.last_day, publication.source_date - 1)%'
    or drain not like '%update dvt_private.review_detail_jobs set complete=true%' then
    raise exception 'Unexpected DVT review definitions';
  end if;
  history:=replace(history,'dvt_private.customer_reviews','dvt_private.combined_customer_reviews');
  execute replace(history,'(select detected_at from dvt_private.review_detail_state)',
    'greatest((select detected_at from dvt_private.review_detail_state),(select max(imported_at) from dvt_private.activity_reviews))');
  metrics:=replace(metrics,'jsonb_each(rf.sites->x.site_code)',
    'jsonb_each(dvt_private.activity_overlay(x.site_code,rf.sites->x.site_code,p_start,p_end))');
  metrics:=replace(metrics,'select rf.last_day from','select greatest(rf.last_day,(select max(review_date) from dvt_private.activity_days)) from');
  metrics:=replace(metrics,'rf.first_day,','least(rf.first_day,(select min(review_date) from dvt_private.activity_days where site_code=x.site_code)),');
  execute replace(metrics,'least(rf.last_day, publication.source_date - 1)',
    'least(greatest(rf.last_day,(select max(review_date) from dvt_private.activity_days where site_code=x.site_code)), publication.source_date - 1)');
  drain:=replace(drain,'update dvt_private.review_detail_jobs set complete=true',
    'perform dvt_private.refresh_activity_days(); update dvt_private.review_detail_jobs set complete=true');
  execute replace(drain,'delete from dvt_private.customer_reviews r where r.id in',
    'delete from dvt_private.activity_reviews where review_date<earliest; delete from dvt_private.customer_reviews r where r.id in');
end
$patch$;
revoke all on dvt_private.activity_reviews,dvt_private.activity_days,dvt_private.combined_customer_reviews from public,anon,authenticated;
revoke all on function dvt_private.review_key(text,text,text),dvt_private.refresh_activity_days(),
  dvt_private.activity_overlay(text,jsonb,date,date),public.import_activity_reviews(jsonb,text) from public,anon,authenticated;
grant execute on function public.import_activity_reviews(jsonb,text) to authenticated;
commit;
