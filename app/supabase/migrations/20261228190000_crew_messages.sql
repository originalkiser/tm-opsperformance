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
 partner uuid:=crew_private.peer(loc);
 actor text:=coalesce(emp::text,'managers:'||loc::text);
 thread_site uuid;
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
 -- Derive the audience from current roster membership, never the selected
 -- schedule, the requested week or a caller-supplied location. Cross-site
 -- threads use the same pair namespace in either direction.
 with directory(k,label,home,participant) as (
   select 'team','Site team',loc,'team'
   union all select 'shared:'||least(loc,partner)||':'||greatest(loc,partner),
     'Shared team · '||string_agg(left(l.site_code,4),' + ' order by l.site_code),partner,'shared'
     from public.locations l where l.id in (loc,partner) having partner is not null and count(*)=2
   union all select case when l.id=loc then 'managers' else 'managers:'||l.id end,
     case when partner is null then 'Site managers' else l.site_code||' managers' end,
     l.id,'managers:'||l.id
     from public.locations l where l.id in (loc,partner) and (emp is not null or l.id<>loc)
   union all select e.id::text,e.name||case when partner is null then '' else ' ['||left(l.site_code,4)||']' end,
     m.site,e.id::text
     from members m join public.employees e on e.id=m.employee and e.location_id=m.site
     join public.locations l on l.id=m.site
     where m.site in (loc,partner) and e.is_active and e.id is distinct from emp
 ), routes as (
   select *,case when home=loc then '' else 'pair/'||least(loc,home)||'/'||greatest(loc,home)||'/' end prefix
   from directory
 )
 select jsonb_object_agg(k,jsonb_build_object('name',label,'site',least(loc,home),'key',
   prefix||case when participant in ('team','shared') then participant
     else least(actor,participant)||'/'||greatest(actor,participant) end))
 into contacts from routes;
 channel_key:=contacts->target->>'key';
 thread_site:=(contacts->target->>'site')::uuid;
 if channel_key is null then raise insufficient_privilege; end if;
 if args ? 'body' then
   if jsonb_typeof(args->'body')<>'string' or coalesce(content,'')='' then raise exception 'Invalid message'; end if;
   perform pg_advisory_xact_lock(hashtext('crew inbox'),hashtext(writer::text));
   if (select count(*) from messages where author=writer and sent>now()-interval '1 minute')>=20 then
     raise exception 'Too many messages';
   end if;
   insert into messages(site,channel,sender,author,body) values(thread_site,channel_key,actor,writer,content);
 end if;
 if args ? 'seen' then
   insert into message_reads as r(site,channel,reader,through_id)
   select thread_site,channel_key,reader_key,id from messages
    where site=thread_site and channel=channel_key and id=(args->>'seen')::bigint and sent>=floor_time
   on conflict(site,channel,reader) do update set through_id=greatest(r.through_id,excluded.through_id);
 end if;
 return jsonb_build_object('site',(select site_code from public.locations where id=loc),
   'contacts',(select jsonb_agg(jsonb_build_object('id',c.key,'name',c.value->>'name','latest',
     (select max(x.id)::text from messages x where x.site=(c.value->>'site')::uuid and x.channel=c.value->>'key' and x.sender<>actor and x.sent>=floor_time),'unread',
     exists(select from messages x where x.site=(c.value->>'site')::uuid and x.channel=c.value->>'key' and x.sender<>actor
       and x.sent>=floor_time and x.id>coalesce(r.through_id,0))) order by c.key<>'team',c.key not like 'shared:%',c.key not like 'managers%',c.value->>'name')
     from jsonb_each(contacts) c left join message_reads r on r.site=(c.value->>'site')::uuid and r.channel=c.value->>'key' and r.reader=reader_key),
   'items',case when args->>'summary'='true' then '[]'::jsonb else coalesce((
     select jsonb_agg(jsonb_build_object('id',x.id::text,'body',x.body,'sent',x.sent,'mine',x.sender=actor,
      'name',case when x.sender='managers:'||loc then 'Site managers' else coalesce(contacts->x.sender->>'name','Former teammate') end)
      order by x.id)
     from (select * from messages where site=thread_site and channel=channel_key and sent>=floor_time order by id desc limit 100) x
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
