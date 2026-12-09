begin;

-- Operational details are independent of immutable snapshot aggregates.
create table dvt_private.customer_reviews (
  id bigint generated always as identity primary key,
  site_code text not null,
  review_date date not null,
  source text not null,
  reviewer text not null,
  rating smallint not null check (rating between 1 and 5),
  message text not null,
  public_response text not null,
  content_hash bytea not null,
  occurrence integer not null,
  unique (site_code, review_date, source, reviewer, content_hash, occurrence)
);
create index customer_reviews_expiry on dvt_private.customer_reviews (review_date, id);
create index customer_reviews_site_page on dvt_private.customer_reviews (site_code, review_date desc, id desc);

create table dvt_private.review_detail_state (
  singleton boolean primary key check (singleton),
  fingerprint text not null,
  detected_at timestamptz not null
);
create table dvt_private.review_detail_jobs (
  snapshot_id uuid primary key references dvt_private.snapshots(id),
  fingerprint text not null,
  expected integer not null,
  uploaded integer not null default 0,
  complete boolean not null default false
);
create table dvt_private.review_detail_queue (
  snapshot_id uuid not null references dvt_private.review_detail_jobs(snapshot_id),
  sequence integer not null,
  site_code text not null,
  review_date date not null,
  source text not null,
  reviewer text not null,
  rating smallint not null,
  message text not null,
  public_response text not null,
  content_hash bytea not null,
  occurrence integer not null,
  applied boolean not null default false,
  primary key (snapshot_id, sequence),
  unique (snapshot_id, site_code, review_date, source, reviewer, content_hash, occurrence)
);
create index review_detail_pending on dvt_private.review_detail_queue(snapshot_id, sequence) where not applied;
alter table dvt_private.customer_reviews enable row level security;
alter table dvt_private.review_detail_state enable row level security;
alter table dvt_private.review_detail_jobs enable row level security;
alter table dvt_private.review_detail_queue enable row level security;
revoke all on dvt_private.customer_reviews, dvt_private.review_detail_state,
  dvt_private.review_detail_jobs, dvt_private.review_detail_queue from public, anon, authenticated;

create function dvt_private.require_complete_review_details()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from dvt_private.review_detail_jobs j where j.snapshot_id=new.id and
    (j.uploaded<>j.expected or (j.expected=0 and j.fingerprint is distinct from
      (select s.fingerprint from dvt_private.review_detail_state s)))) then
    raise exception 'Review feed staging changed. Select the workbook again before publishing.';
  end if;
  return new;
end;
$$;
create trigger require_complete_review_details before update of status on dvt_private.snapshots
  for each row when (new.status='published' and old.status is distinct from new.status)
  execute function dvt_private.require_complete_review_details();

create function dvt_private.drain_review_details()
returns boolean language plpgsql set search_path = '' as $$
declare
  job record;
  item dvt_private.review_detail_queue%rowtype;
  match_id bigint;
  earliest date;
  changed integer;
  batch_size constant integer := 100;
begin
  -- The publication date advances retention. Failed or abandoned staging
  -- cannot advance this cutoff and rollback leaves operational history alone.
  select (max(published_at) at time zone 'America/New_York')::date - 90 into earliest
    from dvt_private.snapshots where status='published';

  select j.*, s.status, s.published_at into job
    from dvt_private.review_detail_jobs j join dvt_private.snapshots s on s.id=j.snapshot_id
    where s.status in ('published','abandoned')
    order by (s.status='abandoned') desc, s.published_at, j.snapshot_id limit 1;
  if found then
    if job.status='abandoned' or job.complete or job.fingerprint =
      (select fingerprint from dvt_private.review_detail_state) then
      delete from dvt_private.review_detail_queue q where (q.snapshot_id,q.sequence) in (
        select snapshot_id,sequence from dvt_private.review_detail_queue
        where snapshot_id=job.snapshot_id order by sequence limit batch_size
      );
      get diagnostics changed = row_count;
      if changed=0 then
        delete from dvt_private.review_detail_jobs where snapshot_id=job.snapshot_id;
      end if;
      return true;
    end if;

    for item in select * from dvt_private.review_detail_queue
      where snapshot_id=job.snapshot_id and not applied order by sequence limit batch_size
    loop
      if item.review_date>=earliest then
        select r.id into match_id from dvt_private.customer_reviews r
          where (r.site_code,r.review_date,r.source,r.reviewer,r.content_hash,r.occurrence)=
            (item.site_code,item.review_date,item.source,item.reviewer,item.content_hash,item.occurrence);
        if not found then
          -- A changed row replaces a lone prior review only when the complete
          -- incoming feed has exactly one row for this identity.
          if lower(item.reviewer) not in ('','anonymous','a google user','google user','[deleted]')
            and (select count(*) from dvt_private.review_detail_queue q
            where (q.snapshot_id,q.site_code,q.review_date,q.source,q.reviewer)=
              (item.snapshot_id,item.site_code,item.review_date,item.source,item.reviewer))=1 then
            select case when count(*)=1 then min(r.id) end into match_id
              from dvt_private.customer_reviews r
              where (r.site_code,r.review_date,r.source,r.reviewer)=
                (item.site_code,item.review_date,item.source,item.reviewer);
          end if;
          if match_id is null then
            insert into dvt_private.customer_reviews
              (site_code,review_date,source,reviewer,rating,message,public_response,content_hash,occurrence)
            values (item.site_code,item.review_date,item.source,item.reviewer,item.rating,item.message,
              item.public_response,item.content_hash,item.occurrence);
          else
            update dvt_private.customer_reviews set rating=item.rating,message=item.message,
              public_response=item.public_response,content_hash=item.content_hash,occurrence=item.occurrence where id=match_id;
          end if;
        end if;
      end if;
      update dvt_private.review_detail_queue set applied=true
      where snapshot_id=item.snapshot_id and sequence=item.sequence;
    end loop;

    if not exists (select 1 from dvt_private.review_detail_queue where snapshot_id=job.snapshot_id and not applied) then
      insert into dvt_private.review_detail_state values (true,job.fingerprint,job.published_at)
      on conflict (singleton) do update set fingerprint=excluded.fingerprint,detected_at=excluded.detected_at;
      update dvt_private.review_detail_jobs set complete=true where snapshot_id=job.snapshot_id;
    end if;
    return true;
  end if;

  delete from dvt_private.customer_reviews r where r.id in (
    select id from dvt_private.customer_reviews where review_date<earliest order by review_date,id limit batch_size
  );
  get diagnostics changed = row_count;
  return changed>0;
end;
$$;

create function public.official_dvt_review_details(p_action text,p_request jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor_id uuid := auth.uid();
  target uuid := (p_request->>'id')::uuid;
  snap dvt_private.snapshots%rowtype;
  job dvt_private.review_detail_jobs%rowtype;
  fingerprint_arg text := p_request->>'fingerprint';
  expected_arg integer := (p_request->>'count')::integer;
  offset_arg integer := (p_request->>'offset')::integer;
  length_arg integer;
begin
  if not coalesce(configuration_private.is_super_admin(actor_id),false) then
    raise exception 'Super Admin access is required' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(98351171);
  if p_action='drain' then
    return jsonb_build_object('more',dvt_private.drain_review_details());
  end if;
  select * into snap from dvt_private.snapshots where id=target and status='staged' and snapshots.actor=actor_id;
  if not found then raise exception 'Review details require your staged DVT workbook' using errcode='42501'; end if;
  if p_action='begin' then
    if fingerprint_arg is null or fingerprint_arg !~ '^[0-9a-f]{64}$'
      or expected_arg is null or expected_arg not between 1 and 8000 then raise exception 'Invalid review feed manifest'; end if;
    if fingerprint_arg=(select fingerprint from dvt_private.review_detail_state) then expected_arg:=0; end if;
    insert into dvt_private.review_detail_jobs(snapshot_id,fingerprint,expected)
      values (target,fingerprint_arg,expected_arg) on conflict (snapshot_id) do nothing;
    select * into job from dvt_private.review_detail_jobs where snapshot_id=target;
    if job.fingerprint<>fingerprint_arg then raise exception 'Review feed changed during staging'; end if;
    return jsonb_build_object('needed',job.expected>0,'uploaded',job.uploaded);
  end if;
  if p_action<>'batch' then raise exception 'Unsupported review detail action'; end if;
  select * into job from dvt_private.review_detail_jobs where snapshot_id=target;
  if not found or offset_arg is distinct from job.uploaded
    or jsonb_typeof(p_request->'rows') is distinct from 'array' then raise exception 'Invalid review detail batch'; end if;
  length_arg:=jsonb_array_length(p_request->'rows');
  if length_arg not between 1 and 100 or offset_arg+length_arg>job.expected then raise exception 'Invalid review detail batch size'; end if;
  if exists (select from jsonb_to_recordset(p_request->'rows') as r(code text,date date,source text,reviewer text,
       rating integer,message text,response text,occurrence integer)
    where r.date is null or r.date>snap.source_date or r.source is null or length(r.source) not between 1 and 100
      or r.reviewer is null or length(r.reviewer)>250 or r.rating is null or r.rating not between 1 and 5
      or r.message is null or length(r.message)>16000 or r.response is null or length(r.response)>16000
      or r.occurrence is null or r.occurrence not between 1 and 8000
      or not exists(select 1 from dvt_private.snapshot_sites s where s.snapshot_id=target and s.site_code=r.code))
    then raise exception 'Invalid customer review details'; end if;
  insert into dvt_private.review_detail_queue
    (snapshot_id,sequence,site_code,review_date,source,reviewer,rating,message,public_response,content_hash,occurrence)
  select target,offset_arg+e.ordinality,e.row->>'code',(e.row->>'date')::date,e.row->>'source',e.row->>'reviewer',
    (e.row->>'rating')::smallint,e.row->>'message',e.row->>'response',
    sha256(convert_to(jsonb_build_array(e.row->'rating',e.row->>'message',e.row->>'response')::text,'UTF8')),
    (e.row->>'occurrence')::integer
  from jsonb_array_elements(p_request->'rows') with ordinality as e(row,ordinality);
  update dvt_private.review_detail_jobs set uploaded=uploaded+length_arg where snapshot_id=target;
  return jsonb_build_object('uploaded',offset_arg+length_arg);
end;
$$;

create function public.customer_review_history(
  p_filters jsonb default '{}'::jsonb,
  p_cursor jsonb default null,
  p_include_summary boolean default true,
  p_limit integer default 50
) returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  viewer_role text;
  assigned uuid;
  site uuid := (p_filters->>'location')::uuid;
  market_arg text := nullif(p_filters->>'market','');
  start_date date := (p_filters->>'start')::date;
  end_date date := (p_filters->>'end')::date;
  stars text := coalesce(p_filters->>'stars','all');
  search_arg text := lower(btrim(coalesce(p_filters->>'search','')));
  comments_only boolean := coalesce((p_filters->>'comments_only')::boolean,false);
  sort_arg text := coalesce(p_filters->>'sort','newest');
  cursor_date date := (p_cursor->>'review_date')::date;
  cursor_id bigint := (p_cursor->>'id')::bigint;
  cursor_rating integer := (p_cursor->>'rating')::integer;
  cutoff date := (now() at time zone 'America/New_York')::date - 90;
  source_snapshot uuid;
begin
  select p.role,p.location_id into viewer_role,assigned from public.user_profiles p
    where p.id=auth.uid() and p.is_active and p.deleted_at is null;
  if viewer_role is null or viewer_role not in ('admin','store')
    or (viewer_role='store' and (assigned is null or market_arg is not null or (site is not null and site<>assigned)))
    then raise exception 'Location access denied' using errcode='42501'; end if;
  if viewer_role='store' then site:=assigned; end if;
  if p_limit is null or p_limit not between 1 and 200 or length(search_arg)>200
    or stars not in ('all','negative','1','2','3','4','5') or sort_arg not in ('newest','lowest')
    or start_date>end_date or (site is not null and market_arg is not null)
    or (p_cursor is not null and (cursor_date is null or cursor_id is null
      or (sort_arg='lowest' and (cursor_rating is null or cursor_rating not between 1 and 5))))
    then raise exception 'Invalid customer review filters'; end if;

  -- Use the latest successful import's location mapping, independent of reporting rollback.
  select id into source_snapshot from dvt_private.snapshots
    where status='published' order by source_at desc limit 1;
  return (
    with scoped_sites as (
      select x.site_code,l.name from dvt_private.snapshot_sites x
      join public.locations l on l.id=x.location_id
      where x.snapshot_id=source_snapshot and (site is null or l.id=site)
        and (market_arg is null or l.market=market_arg)
    ), filtered as not materialized (
      select r.id,r.review_date,r.source,r.reviewer,r.rating,r.message,r.public_response,s.name as site_name
      from scoped_sites s join dvt_private.customer_reviews r using(site_code)
      where r.review_date>=greatest(cutoff,start_date)
        and (end_date is null or r.review_date<=end_date)
        and (stars='all' or (stars='negative' and r.rating<=3) or r.rating::text=stars)
        and (not comments_only or r.message<>'')
        and (search_arg='' or strpos(lower(r.message),search_arg)>0 or strpos(lower(r.reviewer),search_arg)>0)
    ), page as (
      select * from filtered f where cursor_id is null
        or (sort_arg='lowest' and f.rating>cursor_rating)
        or ((sort_arg='newest' or f.rating=cursor_rating) and (f.review_date,f.id)<(cursor_date,cursor_id))
      order by case when sort_arg='lowest' then rating end,review_date desc,id desc
      limit p_limit+1
    )
    select jsonb_build_object(
      'detected_at',(select detected_at from dvt_private.review_detail_state),
      'latest_review_date',(select max(review_date) from dvt_private.customer_reviews where review_date>=cutoff),
      'summary',case when p_include_summary then (
        select jsonb_build_object('count',count(*),'average',round(avg(rating),2),'distribution',
          jsonb_build_array(count(*) filter(where rating=1),count(*) filter(where rating=2),
            count(*) filter(where rating=3),count(*) filter(where rating=4),count(*) filter(where rating=5)))
        from filtered
      ) end,
      'rows',coalesce((select jsonb_agg(to_jsonb(p) order by case when sort_arg='lowest' then rating end,review_date desc,id desc)
        from page p),'[]'::jsonb)
    )
  );
end;
$$;

revoke all on function dvt_private.require_complete_review_details(), dvt_private.drain_review_details(),
  public.official_dvt_review_details(text,jsonb), public.customer_review_history(jsonb,jsonb,boolean,integer) from public, anon, authenticated;
grant execute on function public.official_dvt_review_details(text,jsonb),public.customer_review_history(jsonb,jsonb,boolean,integer) to authenticated;

commit;
