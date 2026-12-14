begin;
set local lock_timeout='3s';

-- Historical Friday receipts remain actionable without triggering a backlog.
alter table leadership_private.recipients add column opened_at timestamptz, add column alerted boolean not null default false;
alter table leadership_private.recipients alter column alerted set default true;

-- Friday already creates its recipient list in save_entry.
create function leadership_private.capture_meeting_recipients() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  insert into leadership_private.recipients(entry_id,gm_id,location_id)
  select new.id,p.id,p.location_id from public.user_profiles p
  join public.locations l on p.location_id=l.id
  where p.role='store' and p.is_active and p.deleted_at is null
    and p.location_id=any(new.site_ids)
    and ((new.kind='monday' and l.market=new.market and l.exclude_from_reporting is not true)
      or (new.kind='one_on_one' and p.id=new.gm_id and p.location_id=new.location_id))
  on conflict (entry_id,gm_id) do nothing;
  return new;
end $$;
revoke all on function leadership_private.capture_meeting_recipients() from public,anon,authenticated;
create trigger meeting_recipients after insert or update of status on leadership_private.entries
for each row when (new.status='complete')
execute function leadership_private.capture_meeting_recipients();

-- Restrict individual receipt details to leaders who can open that meeting.
do $patch$
declare
  def text := pg_get_functiondef('leadership_private.read_workspace(date)'::regprocedure);
  original text := 'from leadership_private.recipients r where r.entry_id = e.id)';
begin
  if strpos(def,original)=0 then raise exception 'Review workspace recipient query'; end if;
  execute replace(def,original,$new$from leadership_private.recipients r where r.entry_id = e.id
    and (e.kind <> 'one_on_one' or configuration_private.full_leadership()
      or e.created_by = actor or e.reviewer_id = actor))$new$);
end $patch$;

create function leadership_private.can_receive(e leadership_private.entries,r leadership_private.recipients)
returns boolean language sql stable security invoker set search_path='' as $$
  select r.entry_id=e.id and r.gm_id=auth.uid() and r.location_id=any(e.site_ids)
    and leadership_private.gm_at(auth.uid(),array[r.location_id])
    and case when e.kind='one_on_one' then
      e.status='complete' and e.gm_id=r.gm_id and e.location_id=r.location_id
    else ((e.kind='monday' and e.status='complete') or (e.kind='friday' and e.status='published'))
      and leadership_private.in_meeting_market(e.market,e.site_ids) end
$$;
revoke all on function leadership_private.can_receive(leadership_private.entries,leadership_private.recipients)
from public,anon,authenticated;

create function leadership_private.briefing_inbox() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'kind',e.kind,'meeting_date',e.meeting_date,
    'opened_at',r.opened_at,'acknowledged_at',r.acknowledged_at) order by e.finished_at desc,e.id),'[]'::jsonb)
  from leadership_private.recipients r join leadership_private.entries e on e.id=r.entry_id
  where r.gm_id=auth.uid() and r.alerted and leadership_private.can_receive(e,r)
$$;
create function public.leadership_inbox() returns jsonb
language sql stable security invoker set search_path='' as $$ select leadership_private.briefing_inbox() $$;
revoke all on function leadership_private.briefing_inbox(),public.leadership_inbox() from public,anon;
grant execute on function leadership_private.briefing_inbox(),public.leadership_inbox() to authenticated;

create function leadership_private.open_briefing(p_id uuid) returns void
language sql security definer set search_path='' as $$
  update leadership_private.recipients r set opened_at=now()
  from leadership_private.entries e
  where r.entry_id=p_id and e.id=p_id and r.gm_id=auth.uid() and r.opened_at is null
    and r.alerted and leadership_private.can_receive(e,r)
$$;
create function public.leadership_open_briefing(p_id uuid) returns void
language sql security invoker set search_path='' as $$ select leadership_private.open_briefing(p_id) $$;
revoke all on function leadership_private.open_briefing(uuid),public.leadership_open_briefing(uuid) from public,anon;
grant execute on function leadership_private.open_briefing(uuid),public.leadership_open_briefing(uuid) to authenticated;

create or replace function leadership_private.acknowledge(entry uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  update leadership_private.recipients r set opened_at=coalesce(r.opened_at,now()), acknowledged_at=coalesce(r.acknowledged_at,now())
  from leadership_private.entries e
  where r.entry_id=entry and e.id=entry and r.gm_id=auth.uid() and leadership_private.can_receive(e,r);
  if not found then raise exception 'Briefing is unavailable' using errcode='42501'; end if;
end $$;
commit;
