begin;
set local lock_timeout='5s';

-- The Opening Checklist is due at 9:00 AM site-local. A delayed opening saved in
-- Holiday & Special Hours moves that deadline by the same amount. Snapshot the
-- regular opening so a later seasonal switch cannot move a past deadline.
alter table configuration_private.short_days add column if not exists regular_opens time;

-- Never later than the Closing Checklist deadline. Null means the regular 9:00 AM.
create or replace function configuration_private.opening_due(opens time, regular_opens time) returns text
language sql immutable set search_path='' as $$
  select case when opens>regular_opens then
    to_char(time '00:00'+least(interval '9 hours'+(opens-regular_opens),interval '21 hours'),'HH24:MI') end
$$;
create or replace function checklist_private.opening_due(p_site uuid, p_day date) returns text
language sql stable set search_path='' as $$
  select configuration_private.opening_due(s.opens,s.regular_opens)
  from configuration_private.short_days s where s.location_id=p_site and s.business_date=p_day
$$;
revoke all on function configuration_private.opening_due(time,time), checklist_private.opening_due(uuid,date)
  from public,anon,authenticated,service_role;

do $patch$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    ('public.save_holiday_hours(date,uuid[],boolean,boolean,time,time,text)',
     $a$(business_date,location_id,regular_minutes,opens,closes,reason,recorded_by)$a$,
     $a$(business_date,location_id,regular_minutes,regular_opens,opens,closes,reason,recorded_by)$a$),
    ('public.save_holiday_hours(date,uuid[],boolean,boolean,time,time,text)',
     $a$extract(epoch from ends-starts)/60,actual_open$a$,
     $a$extract(epoch from ends-starts)/60,starts,actual_open$a$),
    -- Signed-in checklist cards already read this date/time projection.
    ('configuration_private.project_special_hours()',
     $a$jsonb_build_object('open',to_char(opens,'HH24:MI'),'close',to_char(closes,'HH24:MI'))$a$,
     $a$jsonb_build_object('open',to_char(opens,'HH24:MI'),'close',to_char(closes,'HH24:MI'))
          || jsonb_strip_nulls(jsonb_build_object('openingDue',configuration_private.opening_due(opens,regular_opens)))$a$),
    ('checklist_private.compliance_summary(date,date)',
     $a$return result || jsonb_build_object('midday_excused',$a$,
     $a$return result || jsonb_build_object('opening_due',coalesce((
      select jsonb_agg(jsonb_build_object('location_id',s.location_id,'day',s.business_date,
        'due',configuration_private.opening_due(s.opens,s.regular_opens)))
      from configuration_private.short_days s where s.business_date between p_start and p_end
        and s.location_id=any(site_ids) and s.opens>s.regular_opens
    ),'[]'::jsonb),'midday_excused',$a$),
    -- An open form, for an account or the store QR.
    ('checklist_private.reply(public.checklist_submissions,uuid,uuid)',
     $a$||jsonb_build_object('actor_kind',$a$,
     $a$||jsonb_build_object('opening_due',case when s.template_key='opening' then checklist_private.opening_due(s.location_id,s.period_date) end)||jsonb_build_object('actor_kind',$a$),
    -- Store QR cards for the current business day.
    ('checklist_private.access_action(uuid,text,text,jsonb)',
     $a$'weekly_periods',checklist_private.weekly_options(tz,clock_timestamp())$a$,
     $a$'opening_due',checklist_private.opening_due(loc,day),'weekly_periods',checklist_private.weekly_options(tz,clock_timestamp())$a$)
  ) as patch(target,needle,replacement) loop
    definition := pg_get_functiondef(item.target::regprocedure);
    if array_length(string_to_array(definition,item.needle),1) is distinct from 2 then
      raise exception 'Review installed % before adding delayed opening deadlines', item.target;
    end if;
    execute replace(definition,item.needle,item.replacement);
  end loop;
end $patch$;

-- Saved exceptions did not record the regular opening. Fill it only where the
-- site's current regular day still has the recorded length, otherwise keep 9:00 AM.
-- This statement also refreshes the projection read by checklist cards.
with settings as (
  select value::jsonb as v, case when value::jsonb->>'active'='winter' then 'winter' else 'standard' end as season
  from public.app_settings where key='operating_hours'
), days as (
  select d.business_date,d.location_id,s.season,
    case when extract(dow from d.business_date)=0 then 'sun' else 'monSat' end as weekday,
    coalesce(l.operating_hours_override::jsonb->s.season->(case when extract(dow from d.business_date)=0 then 'sun' else 'monSat' end),
      s.v->s.season->(case when extract(dow from d.business_date)=0 then 'sun' else 'monSat' end)) as normal
  from configuration_private.short_days d join public.locations l on l.id=d.location_id cross join settings s
), regular as (
  select business_date,location_id,
    coalesce((normal->>'open')::time,case when weekday='sun' or season='winter' then time '08:00' else time '07:00' end) as starts,
    coalesce((normal->>'close')::time,case when weekday='sun' then time '18:00' when season='winter' then time '19:00' else time '20:00' end) as ends
  from days
)
update configuration_private.short_days d set regular_opens=r.starts from regular r
where d.business_date=r.business_date and d.location_id=r.location_id and d.regular_opens is null
  and extract(epoch from r.ends-r.starts)/60=d.regular_minutes;

notify pgrst,'reload schema';
commit;
