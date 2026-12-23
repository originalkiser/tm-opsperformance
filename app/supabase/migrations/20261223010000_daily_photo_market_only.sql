begin;
set local lock_timeout='3s';

create or replace function public.gm_meeting_photos(p_site uuid,p_start date,p_end date)
returns jsonb language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'evidence_id',a.id,'object_path',a.object_path,'period_date',s.period_date,
    'question',coalesce(q.item->>'text',a.item_id),'reason',f.reason,
    'notes',f.notes,'addressed_at',f.addressed_at) order by f.flagged_at desc),'[]')
  from leadership_private.checklist_photo_flags f
  join public.checklist_attachments a on a.id=f.attachment_id
  join public.checklist_submissions s on s.id=a.submission_id
  join public.locations l on l.id=s.location_id
  left join lateral (select item from jsonb_array_elements(s.template_snapshot->'definition') item
    where item->>'id'=a.item_id limit 1) q on true
  where s.location_id=p_site and l.exclude_from_reporting is not true
    and s.template_key not in ('opening','midday','closing')
    and s.status='submitted' and a.kind='photo'
    and coalesce(auth.jwt()->>'is_anonymous','false') <> 'true'
    and leadership_private.site_access(auth.uid(),s.location_id)
    and checklist_private.can_read_submission(s.id)
    and s.period_date<=p_end and (s.period_date>=p_start or f.addressed_at is null)
$$;

create or replace function leadership_private.friday_photo_flags(
  p_market text, p_start date, p_end date, p_included uuid[]
) returns jsonb language sql stable security definer set search_path = '' as $$
  -- meetingRanges supplies Saturday for Monday's recap and Thursday for Friday's push.
  with meeting as (
    select p_end + case extract(isodow from p_end) when 6 then 2 when 4 then 1 end as day
  )
  select coalesce(jsonb_agg(to_jsonb(flag) order by flag.flagged_at desc), '[]'::jsonb)
  from (
    select f.*, a.id as evidence_id, a.object_path, s.id as submission_id,
      s.location_id, s.period_date, s.submitted_at, s.template_key,
      l.name as location_name, coalesce(q.item->>'text',a.item_id) question,
      u.name as reviewer_name
    from leadership_private.checklist_photo_flags f
    join public.checklist_attachments a on a.id=f.attachment_id
    join public.checklist_submissions s on s.id=a.submission_id
    join public.locations l on l.id=s.location_id
    cross join meeting
    cross join lateral (
      select (f.flagged_at at time zone coalesce(nullif(l.timezone,''),'America/Chicago'))::date as flag_day
    ) local_date
    left join public.user_profiles u on u.id=f.reviewer_id
    left join lateral (
      select item from jsonb_array_elements(s.template_snapshot->'definition') item
      where item->>'id'=a.item_id limit 1
    ) q on true
    where l.market=p_market and l.exclude_from_reporting is not true and s.status='submitted' and a.kind='photo'
      and coalesce(auth.jwt()->>'is_anonymous','false') <> 'true'
      and leadership_private.site_access(auth.uid(),s.location_id)
      and checklist_private.can_read_submission(s.id)
      and (
        -- Saved summaries must still resolve in their original meetings.
        a.id=any(p_included)
        or case when s.template_key in ('opening','midday','closing') then
          f.addressed_at is null and meeting.day = (
            -- Start on the first Monday or Friday on/after the local flag date.
            -- Advance only past meetings already closed at the moment of flagging.
            with recursive candidates(day) as (
              select min(local_date.flag_day+n)
              from generate_series(0,3) days(n)
              where extract(isodow from local_date.flag_day+n) in (1,5)
              union all
              select c.day + case extract(isodow from c.day) when 1 then 4 else 3 end
              from candidates c join leadership_private.entries e
                on e.market=p_market and e.meeting_date=c.day and e.kind in ('monday','friday')
              where e.finished_at<=f.flagged_at
            )
            select max(day) from candidates
          )
        else s.period_date<=p_end and (s.period_date>=p_start or f.addressed_at is null) end
      )
    order by f.flagged_at desc limit 250
  ) flag
$$;

-- Existing function signatures, grants and saved meeting bodies are unchanged.
commit;
