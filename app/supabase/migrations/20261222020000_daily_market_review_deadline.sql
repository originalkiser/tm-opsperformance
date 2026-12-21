begin;

-- Keep the same version IDs for in-flight reviews. Previously signed records
-- retain their snapshots. Later template versions can explicitly set new times.
lock table am_compliance_private.reviews in share row exclusive mode;

create or replace function am_compliance_private.deadline(v am_compliance_private.versions, start_on date, zone text)
returns timestamptz language sql stable set search_path = '' as $$
  select case when v.cadence='daily' and start_on >= date '2026-12-21'
      and v.effective_on <= date '2026-12-21'
    then (start_on + time '18:00') at time zone zone
    else ((case when v.cadence = 'monthly'
    then least((start_on + interval '1 month')::date - 1, start_on + v.deadline_day - 1)
    else start_on + v.deadline_day - 1 end) + v.deadline_time) at time zone zone end
$$;

-- Legacy morning cutoffs still apply to earlier dates.
-- Retain the absolute times on the review so reassignment or site time-zone edits
-- cannot reclassify a recorded response.
create or replace function am_compliance_private.question_timing(
  v am_compliance_private.versions, a am_compliance_private.assignments, period_start date
) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_object_agg(question->>'id', jsonb_build_object(
    'opens_at', (period_start + case when question->>'schedule'='tuesday' then 2 else 0 end)::timestamp
      at time zone a.timezone,
    'due_at', case (case when v.cadence='daily' and period_start >= date '2026-12-21'
      and v.effective_on <= date '2026-12-21' then 'period' else question->>'schedule' end)
      when 'morning' then coalesce((
        select min((period_start + time '10:00') at time zone l.timezone)
        from public.locations l
        where l.market=a.market and l.exclude_from_reporting is not true
          and (l.show_budget_tracking or l.show_ownership_tools)
          and exists(select from pg_catalog.pg_timezone_names tz where tz.name=l.timezone)
      ), (period_start + time '10:00') at time zone a.timezone)
      when 'sunday_monday' then (period_start + 2)::timestamp at time zone a.timezone
      when 'tuesday' then (period_start + 3)::timestamp at time zone a.timezone
      else am_compliance_private.deadline(v,period_start,a.timezone) end
  )), '{}') from jsonb_array_elements(v.questions) q(question)
$$;

-- Refresh only unsigned daily snapshots. Preserve all original answer timestamps.
with deadlines as (
  select r.id, am_compliance_private.deadline(v,r.period_start,a.timezone) as due,
    am_compliance_private.question_timing(v,a,r.period_start) as timing
  from am_compliance_private.reviews r
  join am_compliance_private.versions v on v.id=r.version_id
  join am_compliance_private.assignments a on a.id=r.assignment_id
  where v.cadence='daily' and v.effective_on <= date '2026-12-21'
    and r.period_start >= date '2026-12-21' and r.submitted_at is null
)
update am_compliance_private.reviews r
set due_at=d.due, timing=d.timing,
    answers=coalesce((select jsonb_object_agg(k,case when val->>'completed_at' is null then val
      else val || jsonb_build_object('timing_status',case when (val->>'completed_at')::timestamptz < d.due
        then 'on_time' else 'late' end) end)
      from jsonb_each(r.answers) as e(k,val)), '{}'::jsonb)
from deadlines d where r.id=d.id and r.submitted_at is null;

commit;
