begin;
set local lock_timeout='4s';
alter table leadership_private.actions
  add column assigned_by uuid references public.user_profiles(id),
  add column assigned_site uuid references public.locations(id),
  add column priority text not null default 'Normal' check(priority in ('Low','Normal','High')),
  add column disposition text check(disposition in ('excused','canceled')),
  add column started boolean not null default false;

-- Historical market assignments have no reliable site after a transfer.
update leadership_private.actions a set assigned_by=e.reviewer_id,
  assigned_site=coalesce(e.location_id,(select r.location_id from leadership_private.recipients r
    where r.entry_id=e.id and r.gm_id=a.owner_id limit 1))
from leadership_private.entries e where e.id=a.entry_id;

create table leadership_private.action_events(
  id bigint generated always as identity primary key,
  action_id uuid not null references leadership_private.actions(id),
  actor uuid not null, occurred timestamptz not null default clock_timestamp(),
  operation text not null, note text, evidence text
);
alter table leadership_private.action_events enable row level security;
revoke all on leadership_private.action_events from public,anon,authenticated;
create index action_events_history on leadership_private.action_events(action_id,id);
insert into leadership_private.action_events(action_id,actor,occurred,operation)
select id,coalesce(completed_by,owner_id),completed_at,'complete'
from leadership_private.actions where completed_at is not null and completed_by is not null;
create index assigned_actions on leadership_private.actions(assigned_by,due_date);

-- Keep the installed meeting validation, draft revision lock and finalization transaction.
do $patch$
declare
  def text:=pg_get_functiondef('leadership_private.save_entry(jsonb)'::regprocedure);
  old text:=$old$insert into leadership_private.actions(entry_id,owner_id,action,target,due_date)
    values(saved_id,owner,action_row->>'action',action_row->>'target',(action_row->>'due_date')::date);$old$;
begin
  if strpos(def,old)=0 then raise exception 'Review installed meeting writer'; end if;
  execute replace(def,old,$new$
    if kind_value='one_on_one' and leadership_private.gm_at(owner,sites) and owner<>gm then
      raise exception 'Choose the GM attending this meeting';
    end if;
    if exists(select from leadership_private.actions a where a.entry_id=saved_id and a.owner_id=owner
      and lower(trim(a.action))=lower(trim(action_row->>'action')) and a.due_date=(action_row->>'due_date')::date)
      then raise exception 'Duplicate assignment for this meeting and deadline'; end if;
    insert into leadership_private.actions(entry_id,owner_id,action,target,due_date,assigned_by,assigned_site,priority)
    select saved_id,owner,action_row->>'action',action_row->>'target',(action_row->>'due_date')::date,
      actor,case when p.role='store' then p.location_id else site end,coalesce(action_row->>'priority','Normal')
    from public.user_profiles p where p.id=owner;
  $new$);
end $patch$;

create function leadership_private.action_access(a leadership_private.actions,e leadership_private.entries)
returns boolean language sql stable set search_path='' as $$
 select e.status in ('complete','published') and (
   (auth.uid()=a.assigned_by and leadership_private.site_set_access(auth.uid(),e.site_ids))
   or (auth.uid()=a.owner_id and (
     leadership_private.site_set_access(auth.uid(),e.site_ids) or
     exists(select from public.user_profiles p join public.locations l on l.id=p.location_id
       where p.id=auth.uid() and p.role='store' and p.is_active and p.deleted_at is null
         and l.exclude_from_reporting is not true and l.id=any(e.site_ids)
         and (a.assigned_site is null or l.id=a.assigned_site)
         and (case when e.kind='one_on_one' then e.gm_id=p.id and e.location_id=l.id
              else l.market=e.market end))
   )))
$$;
revoke all on function leadership_private.action_access(leadership_private.actions,leadership_private.entries) from public,anon,authenticated;

-- The older commitments list checked market membership only. After a transfer
-- within a market it must also enforce the site captured at finalization.
do $workspace$
declare
  def text:=pg_get_functiondef('leadership_private.read_workspace(date)'::regprocedure);
  pattern text:='where a[.]owner_id *= *actor and e[.]status *<> *''draft''';
begin
  if regexp_count(def,pattern)<>1 then raise exception 'Review installed workspace action scope'; end if;
  execute regexp_replace(def,pattern,'where a.owner_id=actor and leadership_private.action_access(a,e)');
end $workspace$;

create function public.meeting_actions() returns jsonb language sql stable security definer set search_path='' as $$
 select coalesce(jsonb_agg(to_jsonb(a)||jsonb_build_object(
   'leader',a.assigned_by=auth.uid(),'owner',p.name,'assigner',u.name,
   'location',coalesce(l.name,e.market),'kind',e.kind,'date',e.meeting_date,'assigned',e.finished_at,
   'today',(now() at time zone coalesce(nullif(l.timezone,''),'America/Chicago'))::date,
   'late',(a.completed_at at time zone coalesce(nullif(l.timezone,''),'America/Chicago'))::date>a.due_date,
   'history',coalesce((select jsonb_agg(jsonb_build_object('by',v.name,'at',h.occurred,
     'operation',h.operation,'note',h.note,'evidence',h.evidence) order by h.id)
     from leadership_private.action_events h left join public.user_profiles v on v.id=h.actor
     where h.action_id=a.id),'[]'::jsonb))
   order by (a.completed_at is not null or a.disposition is not null),a.due_date,a.id),'[]'::jsonb)
 from leadership_private.actions a join leadership_private.entries e on e.id=a.entry_id
 join public.user_profiles p on p.id=a.owner_id left join public.user_profiles u on u.id=a.assigned_by
 left join public.locations l on l.id=a.assigned_site
 where leadership_private.action_access(a,e)
$$;

create function public.update_meeting_action(p_id uuid,p_op text,p_note text default null,p_evidence text default null)
returns void language plpgsql security definer set search_path='' as $$
declare a leadership_private.actions; e leadership_private.entries;
begin
 select * into a from leadership_private.actions where id=p_id for update;
 select * into e from leadership_private.entries where id=a.entry_id;
 if leadership_private.action_access(a,e) is not true or p_op is null or not (
   (p_op in ('progress','complete') and a.owner_id=auth.uid() and a.completed_at is null and a.disposition is null)
   or (p_op='feedback' and a.assigned_by=auth.uid())
   or (p_op in ('excused','canceled') and a.assigned_by=auth.uid() and a.disposition is null and a.completed_at is null)
   or (p_op='reopen' and a.assigned_by=auth.uid() and (a.completed_at is not null or a.disposition is not null))
 ) is true then raise insufficient_privilege; end if;
 if length(p_note)>2000 or (p_evidence is not null and (length(p_evidence)>2048 or p_evidence !~ '^https://[^[:space:]]+$'))
   or (p_op in ('progress','feedback') and nullif(trim(p_note),'') is null and p_evidence is null)
   then raise exception 'Check note or HTTPS evidence link'; end if;
 if p_op<>'feedback' then
   update leadership_private.actions set started=p_op='progress',
     completed_at=case when p_op='complete' then now() end,
     completed_by=case when p_op='complete' then auth.uid() end,
     disposition=case when p_op in ('excused','canceled') then p_op end where id=p_id;
 end if;
 insert into leadership_private.action_events(action_id,actor,operation,note,evidence)
 values(p_id,auth.uid(),p_op,p_note,p_evidence);
end $$;
revoke all on function public.meeting_actions(),public.update_meeting_action(uuid,text,text,text) from public,anon;
grant execute on function public.meeting_actions(),public.update_meeting_action(uuid,text,text,text) to authenticated;
-- Keep the existing workspace completion permission for scoped leaders.
create or replace function leadership_private.complete_action(action_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update leadership_private.actions a set completed_at=now(),completed_by=auth.uid(),started=false
  from leadership_private.entries e where a.id=action_id and e.id=a.entry_id and e.status<>'draft'
    and a.disposition is null and a.completed_at is null
    and (leadership_private.site_set_access(auth.uid(),e.site_ids) or leadership_private.action_access(a,e));
  if found then
    insert into leadership_private.action_events(action_id,actor,operation) values(action_id,auth.uid(),'complete');
  elsif not exists(select from leadership_private.actions a join leadership_private.entries e on e.id=a.entry_id
    where a.id=action_id and a.completed_at is not null and e.status<>'draft'
      and (leadership_private.site_set_access(auth.uid(),e.site_ids) or leadership_private.action_access(a,e))) then
    raise insufficient_privilege;
  end if;
end $$;
notify pgrst,'reload schema';
commit;
