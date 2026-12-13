begin;
set local lock_timeout='3s';

-- Shared by the workspace and published image checks. Evaluate the live account
-- assignment as well as the locations captured when the meeting was finalized.
create function leadership_private.in_meeting_market(market_name text, included_sites uuid[])
returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select from public.user_profiles p join public.locations l on l.id=p.location_id
    where p.id=auth.uid() and p.role='store' and p.is_active and p.deleted_at is null
      and l.exclude_from_reporting is not true and l.id=any(included_sites)
      and l.market=market_name and nullif(trim(market_name),'') is not null
  )
$$;
revoke all on function leadership_private.in_meeting_market(text,uuid[]) from public, anon, authenticated;

-- Preserve the installed administrator branch and its full-leadership checks.
do $patch$
declare
  def text := pg_get_functiondef('leadership_private.read_workspace(date)'::regprocedure);
  original text;
  replacement text := $store$
  if actor_role = 'store' then
    return jsonb_build_object(
      'mondays', coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'market',e.market,'meeting_date',e.meeting_date,'body',e.body,'snapshot',e.snapshot))
        from leadership_private.entries e
        where e.kind='monday' and e.status='complete' and e.week_start=selected_week
          and leadership_private.in_meeting_market(e.market,e.site_ids)), '[]'),
      'briefings', coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'market',e.market,'meeting_date',e.meeting_date,'body',e.body,'snapshot',e.snapshot,
        'recipient',r.gm_id is not null,'acknowledged_at',r.acknowledged_at))
        from leadership_private.entries e left join leadership_private.recipients r
          on r.entry_id=e.id and r.gm_id=actor and leadership_private.gm_at(actor,array[r.location_id])
        where e.kind='friday' and e.status='published' and e.week_start=selected_week
          and leadership_private.in_meeting_market(e.market,e.site_ids)), '[]'),
      'recaps', coalesce((select jsonb_agg(jsonb_build_object(
        'id',e.id,'meeting_date',e.meeting_date,'body',jsonb_build_object(
          'summary',e.body->'summary','support',e.body->'support'),
        'snapshot', jsonb_build_object('layout',e.snapshot->'layout','periods',e.snapshot->'periods',
          'compliance',e.snapshot->'compliance','complianceError',e.snapshot->'complianceError')))
        from leadership_private.entries e
        where e.kind='one_on_one' and e.status='complete' and e.gm_id=actor
          and e.week_start=selected_week and leadership_private.gm_at(actor,array[e.location_id])
          and e.location_id=any(e.site_ids)), '[]'),
      'actions', coalesce((select jsonb_agg(to_jsonb(a) order by a.due_date)
        from leadership_private.actions a join leadership_private.entries e on e.id=a.entry_id
        where a.owner_id=actor and e.status<>'draft'
          and (case when e.kind='one_on_one' then e.gm_id=actor and leadership_private.gm_at(actor,array[e.location_id])
                 else leadership_private.in_meeting_market(e.market,e.site_ids) end)
          and (a.completed_at is null or e.week_start=selected_week)), '[]'));
  end if;
$store$;
begin
  original := substring(def from $re$  if actor_role = 'store' then.*?  end if;$re$);
  if original is null or original not like '%''recaps''%' or original like '%''entries''%' or
     def not like '%configuration_private.full_leadership()%' then
    raise exception 'Review installed leadership workspace before changing access';
  end if;
  execute replace(def,original,replacement);
end $patch$;

-- Keep existing object path validation, published references, and admin-only upload rules.
do $patch$
declare
  def text := pg_get_functiondef('leadership_private.briefing_image_access(text,boolean)'::regprocedure);
  previous text := $old$or exists (
            select 1 from leadership_private.recipients r
            where r.entry_id = e.id and r.gm_id = auth.uid()
              and leadership_private.gm_at(auth.uid(), array[r.location_id])
          )$old$;
begin
  if array_length(string_to_array(def,previous),1) is distinct from 2 then
    raise exception 'Review installed image access before changing scope';
  end if;
  execute replace(def,previous,'or leadership_private.in_meeting_market(e.market,e.site_ids)');
end $patch$;
commit;
