begin;
create table crew_private.messages(
 id bigint generated always as identity primary key,
 site uuid not null references public.locations(id),
 channel text not null, sender text not null, author uuid not null,
 body text not null check(char_length(body) between 1 and 500),
 sent timestamptz not null default clock_timestamp()
);
create index crew_thread on crew_private.messages(site,channel,id desc);
create index crew_rate on crew_private.messages(author,sent);
create table crew_private.message_reads(
 site uuid not null, channel text not null, reader text not null, through_id bigint not null,
 primary key(site,channel,reader)
);
alter table crew_private.messages enable row level security;
alter table crew_private.message_reads enable row level security;
revoke all on crew_private.messages,crew_private.message_reads from public,anon,authenticated,service_role;

-- Only the two authenticated entry points below supply the actor and site.
create function crew_private.inbox(loc uuid, emp uuid, args jsonb) returns jsonb
language plpgsql set search_path=crew_private,pg_catalog,pg_temp as $$
declare
 actor text:=coalesce(emp::text,'managers');
 writer uuid:=coalesce(emp,auth.uid());
 reader_key text:=coalesce(emp::text,'manager/'||auth.uid()::text);
 target text:=coalesce(args->>'to','team');
 content text:=regexp_replace(args->>'body','^\s+|\s+$','','g');
 channel_key text;
 contacts jsonb;
 floor_time timestamptz:='-infinity';
begin
 if writer is null then raise insufficient_privilege; end if;
 if emp is not null then
   select m.invited_at into strict floor_time from members m join public.employees e on e.id=m.employee
    where m.site=loc and m.employee=emp and e.is_active and e.location_id=loc;
 end if;
 select jsonb_object_agg(k,jsonb_build_object('name',label,'key',
   case when k='team' then k else least(actor,k)||'/'||greatest(actor,k) end))
 into contacts from (
   select 'team' k,'Site team' label
   union all select 'managers','Site managers' where emp is not null
   union all select e.id::text,e.name from members m join public.employees e on e.id=m.employee
    where m.site=loc and e.location_id=loc and e.is_active and m.identity_id is not null and e.id is distinct from emp
 ) people;
 channel_key:=contacts->target->>'key';
 if channel_key is null then raise insufficient_privilege; end if;
 if args ? 'body' then
   if jsonb_typeof(args->'body')<>'string' or coalesce(content,'')='' then raise exception 'Invalid message'; end if;
   perform pg_advisory_xact_lock(hashtext('crew inbox'),hashtext(writer::text));
   if (select count(*) from messages where author=writer and sent>now()-interval '1 minute')>=20 then
     raise exception 'Too many messages';
   end if;
   insert into messages(site,channel,sender,author,body) values(loc,channel_key,actor,writer,content);
 end if;
 if args ? 'seen' then
   insert into message_reads as r(site,channel,reader,through_id)
   select loc,channel_key,reader_key,id from messages
    where site=loc and channel=channel_key and id=(args->>'seen')::bigint and sent>=floor_time
   on conflict(site,channel,reader) do update set through_id=greatest(r.through_id,excluded.through_id);
 end if;
 return jsonb_build_object('site',(select site_code from public.locations where id=loc),
   'contacts',(select jsonb_agg(jsonb_build_object('id',c.key,'name',c.value->>'name','latest',
     (select max(x.id)::text from messages x where x.site=loc and x.channel=c.value->>'key' and x.sender<>actor and x.sent>=floor_time),'unread',
     exists(select from messages x where x.site=loc and x.channel=c.value->>'key' and x.sender<>actor
       and x.sent>=floor_time and x.id>coalesce(r.through_id,0))) order by c.key<>'team',c.key<>'managers',c.value->>'name')
     from jsonb_each(contacts) c left join message_reads r on r.site=loc and r.channel=c.value->>'key' and r.reader=reader_key),
   'items',case when args->>'summary'='true' then '[]'::jsonb else coalesce((
     select jsonb_agg(jsonb_build_object('id',x.id::text,'body',x.body,'sent',x.sent,'mine',x.sender=actor,
      'name',case when x.sender='managers' then 'Site managers' else coalesce(contacts->x.sender->>'name','Former teammate') end)
      order by x.id)
     from (select * from messages where site=loc and channel=channel_key and sent>=floor_time order by id desc limit 100) x
   ),'[]') end);
end $$;
revoke all on function crew_private.inbox(uuid,uuid,jsonb) from public,anon,authenticated,service_role;

create function public.crew_manager_messages(p_site uuid,p_data jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
 if labor_planner_private.site_role(p_site) is null then raise insufficient_privilege; end if;
 return crew_private.inbox(p_site,null,p_data);
end $$;
revoke all on function public.crew_manager_messages(uuid,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.crew_manager_messages(uuid,jsonb) to authenticated;

-- Keep both login paths and the existing active membership check. Bind chat to
-- the home site before any schedule-only partner switch.
do $migration$
declare
 original text:=pg_get_functiondef('crew_private.crew_access(text,uuid,date,text,jsonb)'::regprocedure);
 marker text:='if p_data->>''site'' is not null then';
begin
 if position(marker in original)=0 then raise exception 'Review Crew access changes'; end if;
 execute replace(original,marker,
   'if p_action=''messages'' then return crew_private.inbox(m.site,m.employee,p_data); end if; '||marker);
end $migration$;
notify pgrst,'reload schema';
commit;
