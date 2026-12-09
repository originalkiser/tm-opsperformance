begin;
do $$
declare
  day date := (now() at time zone 'America/New_York')::date;
  one uuid := '11111111-1111-4111-8111-111111111111';
  two uuid := '22222222-2222-4222-8222-222222222222';
  three uuid := '33333333-3333-4333-8333-333333333333';
  four uuid := '44444444-4444-4444-8444-444444444444';
  location uuid := 'aaaaaaaa-aaaa-4aaa-aaaa-aaaaaaaaaaaa';
  other_location uuid := 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  payload jsonb;
  detected timestamptz;
  a_review bigint;
begin
  insert into public.locations values(location,'9001-Demo',false),(other_location,'9002-Other',false);
  insert into public.user_profiles values(auth.uid(),'admin',true,null,null);
  insert into dvt_private.snapshots(id,actor,sha256,file_name,source_at,source_date,status,layout)
  select id,auth.uid(),repeat(idx::text,64),'fixture.xlsx',now()-(5-idx)*interval '1 minute',day,'staged','dvt-2026-12-v1'
  from (values(one,1),(two,2),(three,3),(four,4)) v(id,idx);
  insert into dvt_private.snapshot_sites
    select id,'9001',location,'9001-Demo','Fixture',day-110,day-1,false,1 from dvt_private.snapshots;
  payload := jsonb_build_array(
    jsonb_build_object('code','9001','date',day-7,'source','Google','reviewer','Single','rating',3,'message','Edited later','response','','occurrence',1),
    jsonb_build_object('code','9001','date',day-6,'source','Google','reviewer','Ambiguous','rating',4,'message','Same','response','','occurrence',1),
    jsonb_build_object('code','9001','date',day-6,'source','Google','reviewer','Ambiguous','rating',4,'message','Same','response','','occurrence',2),
    jsonb_build_object('code','9001','date',day-90,'source','Google','reviewer','Rolling off','rating',5,'message','','response','','occurrence',1));
  perform public.official_dvt_review_details('begin',jsonb_build_object('id',one,'fingerprint',repeat('a',64),'count',4));
  begin
    update dvt_private.snapshots set status='published',published_at=now() where id=one;
    raise exception 'Incomplete details were accepted';
  exception when raise_exception then
    if sqlerrm not like 'Review feed staging changed%' then raise; end if;
  end;
  perform public.official_dvt_review_details('batch',jsonb_build_object('id',one,'offset',0,'rows',payload));
  if (public.official_dvt_review_details('drain')->>'more')::boolean
    or exists(select from dvt_private.customer_reviews) then raise exception 'Draft details leaked'; end if;
  update dvt_private.snapshots set status='published',published_at=now()-interval '1 second' where id=one;
  for i in 1..10 loop exit when not (public.official_dvt_review_details('drain')->>'more')::boolean; end loop;
  select id into a_review from dvt_private.customer_reviews where reviewer='Single';
  select detected_at into detected from dvt_private.review_detail_state;
  if a_review is null or (select count(*) from dvt_private.customer_reviews)<>4
    or exists(select from dvt_private.review_detail_queue) then raise exception 'Initial publication incorrect'; end if;

  if (public.official_dvt_review_details('begin',jsonb_build_object('id',two,'fingerprint',repeat('a',64),'count',4))->>'needed')::boolean then
    raise exception 'Unchanged feed requested reviews';
  end if;
  update dvt_private.snapshots set status='published',published_at=now() where id=two;
  for i in 1..10 loop exit when not (public.official_dvt_review_details('drain')->>'more')::boolean; end loop;
  if (select detected_at from dvt_private.review_detail_state)<>detected then raise exception 'Unchanged feed moved detected date'; end if;

  payload := jsonb_build_array(
    (payload->0)||'{"rating":5,"response":"Updated reply"}',
    (payload->1)||'{"message":"Other text"}',
    payload->1,
    payload->2);
  perform public.official_dvt_review_details('begin',jsonb_build_object('id',three,'fingerprint',repeat('b',64),'count',4));
  perform public.official_dvt_review_details('batch',jsonb_build_object('id',three,'offset',0,'rows',payload));
  if not exists(select from dvt_private.customer_reviews where reviewer='Rolling off')
    or (select rating from dvt_private.customer_reviews where id=a_review)<>3
    then raise exception 'Staged change modified operational history'; end if;
  update dvt_private.snapshots set status='published',published_at=now()+interval '1 second' where id=three;
  for i in 1..10 loop exit when not (public.official_dvt_review_details('drain')->>'more')::boolean; end loop;
  if (select rating from dvt_private.customer_reviews where id=a_review)<>5
    or (select count(*) from dvt_private.customer_reviews where reviewer='Ambiguous')<>3
    or not exists(select from dvt_private.customer_reviews where reviewer='Rolling off')
    or (select detected_at from dvt_private.review_detail_state)<=detected
    then raise exception 'Confident edit, ambiguous multiplicity, or retention not preserved'; end if;

  -- Move only the fixture publication cutoff forward. Even an unchanged
  -- successful feed must prune; the day at the previous cutoff was retained.
  perform public.official_dvt_review_details('begin',jsonb_build_object('id',four,'fingerprint',repeat('b',64),'count',4));
  update dvt_private.snapshots set status='published',published_at=now()+interval '1 day' where id=four;
  for i in 1..10 loop exit when not (public.official_dvt_review_details('drain')->>'more')::boolean; end loop;
  if exists(select from dvt_private.customer_reviews where reviewer='Rolling off')
    or (select count(*) from dvt_private.snapshots where status='published')<>4 then raise exception 'Retention modified the wrong data'; end if;

  insert into dvt_private.customer_reviews(site_code,review_date,source,reviewer,rating,message,public_response,content_hash,occurrence)
  select '9001',day-91,'Fixture',i::text,5,'','',sha256(convert_to(i::text,'UTF8')),1 from generate_series(1,205) i;
  perform public.official_dvt_review_details('drain');
  if (select count(*) from dvt_private.customer_reviews where review_date=day-91)<>105 then
    raise exception 'Retention cleanup was not bounded to 100 rows';
  end if;
  for i in 1..10 loop exit when not (public.official_dvt_review_details('drain')->>'more')::boolean; end loop;
  if exists(select from dvt_private.customer_reviews where review_date=day-91) then raise exception 'Expired details survived cleanup'; end if;

  update public.user_profiles set role='store',location_id=location;
  if jsonb_array_length(public.customer_review_history(location)->'rows')<>4 then raise exception 'Assigned site is not readable'; end if;
  begin
    perform public.customer_review_history(other_location);
    raise exception 'Cross-site reviews were exposed';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.official_dvt_review_details('drain');
    raise exception 'Store account could mutate review details';
  exception when insufficient_privilege then null;
  end;
end;
$$;
rollback;
