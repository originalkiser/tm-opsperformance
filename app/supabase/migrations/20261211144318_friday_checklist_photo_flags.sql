begin;
create table leadership_private.checklist_photo_flags (
  attachment_id uuid primary key references public.checklist_attachments(id),
  reviewer_id uuid not null references public.user_profiles(id),
  reason text not null check (reason in ('incorrect','quality','condition','repeated','other')),
  notes text not null default '' check (char_length(notes) <= 1500),
  flagged_at timestamptz not null default now(),
  addressed_at timestamptz
);
alter table leadership_private.checklist_photo_flags enable row level security;
revoke all on leadership_private.checklist_photo_flags from public, anon, authenticated;

create function leadership_private.friday_photo_flags(
  p_market text, p_start date, p_end date, p_included uuid[]
) returns jsonb language sql stable security definer set search_path = '' as $$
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
    left join public.user_profiles u on u.id=f.reviewer_id
    left join lateral (
      select item from jsonb_array_elements(s.template_snapshot->'definition') item
      where item->>'id'=a.item_id limit 1
    ) q on true
    where l.market=p_market and l.exclude_from_reporting is not true and s.status='submitted' and a.kind='photo'
      and coalesce(auth.jwt()->>'is_anonymous','false') <> 'true'
      and leadership_private.site_access(auth.uid(),s.location_id)
      and checklist_private.can_read_submission(s.id)
      and (a.id=any(p_included) or (s.period_date<=p_end and (s.period_date>=p_start or f.addressed_at is null)))
    order by f.flagged_at desc limit 250
  ) flag
$$;

create function leadership_private.set_friday_photo_flag(
  p_attachment uuid, p_reason text, p_notes text, p_addressed boolean
) returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  evidence record;
begin
  select a.kind, s.id, s.location_id, s.status into evidence
  from public.checklist_attachments a join public.checklist_submissions s on s.id=a.submission_id
  where a.id=p_attachment;
  if not found or evidence.kind<>'photo' or evidence.status<>'submitted'
     or coalesce(auth.jwt()->>'is_anonymous','false')='true'
     or not leadership_private.site_access(actor,evidence.location_id)
     or not checklist_private.can_read_submission(evidence.id) then
    raise exception 'Photo review is unavailable' using errcode='42501';
  end if;
  if p_addressed is not null then
    update leadership_private.checklist_photo_flags
    set addressed_at=case when p_addressed then coalesce(addressed_at,now()) else null end
    where attachment_id=p_attachment;
  else
    insert into leadership_private.checklist_photo_flags(attachment_id,reviewer_id,reason,notes)
    values(p_attachment,actor,p_reason,coalesce(p_notes,''))
    on conflict(attachment_id) do update set
      reviewer_id=excluded.reviewer_id,reason=excluded.reason,notes=excluded.notes,
      flagged_at=now(),addressed_at=null;
  end if;
end
$$;

create function public.friday_photo_flags(p_market text,p_start date,p_end date,p_included uuid[]) returns jsonb
language sql stable security invoker set search_path = '' as $$
  select leadership_private.friday_photo_flags(p_market,p_start,p_end,p_included)
$$;
create function public.set_friday_photo_flag(p_attachment uuid,p_reason text,p_notes text,p_addressed boolean) returns void
language sql security invoker set search_path = '' as $$
  select leadership_private.set_friday_photo_flag(p_attachment,p_reason,p_notes,p_addressed)
$$;
revoke all on function leadership_private.friday_photo_flags(text,date,date,uuid[]),
  leadership_private.set_friday_photo_flag(uuid,text,text,boolean),
  public.friday_photo_flags(text,date,date,uuid[]), public.set_friday_photo_flag(uuid,text,text,boolean)
  from public, anon, authenticated;
grant execute on function leadership_private.friday_photo_flags(text,date,date,uuid[]),
  leadership_private.set_friday_photo_flag(uuid,text,text,boolean),
  public.friday_photo_flags(text,date,date,uuid[]), public.set_friday_photo_flag(uuid,text,text,boolean)
  to authenticated;
notify pgrst,'reload schema';
commit;
