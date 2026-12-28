begin;
-- This review list is independent of the meeting-specific delivery windows.
create function leadership_private.outstanding_photos() returns jsonb
language sql stable security definer set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'evidence_id',a.id,'object_path',a.object_path,'period_date',s.period_date,
    'location_id',s.location_id,'location_name',l.name,'market',l.market,
    'template_key',s.template_key,'question',coalesce(q.item->>'text',a.item_id),
    'reviewer_name',u.name,'flagged_at',f.flagged_at,'reason',f.reason,'notes',f.notes
  ) order by f.flagged_at desc,a.id),'[]')
  from leadership_private.checklist_photo_flags f
  join public.checklist_attachments a on a.id=f.attachment_id
  join public.checklist_submissions s on s.id=a.submission_id
  join public.locations l on l.id=s.location_id
  left join public.user_profiles u on u.id=f.reviewer_id
  left join lateral (select item from jsonb_array_elements(s.template_snapshot->'definition') item
    where item->>'id'=a.item_id limit 1) q on true
  where f.addressed_at is null and a.kind='photo' and s.status='submitted'
    and l.exclude_from_reporting is not true
    and coalesce(auth.jwt()->>'is_anonymous','false') <> 'true'
    and leadership_private.site_access(auth.uid(),s.location_id)
    and checklist_private.can_read_submission(s.id)
$$;

create function public.outstanding_photos() returns jsonb
language sql stable security invoker set search_path='' as $$
  select leadership_private.outstanding_photos()
$$;

-- Close only the reviewed version. Keep the evidence and original flag metadata
-- available to prior meetings, including any explicitly included summary.
create function leadership_private.remove_photo_flag(p_attachment uuid,p_flagged_at timestamptz)
returns void language plpgsql security definer set search_path='' as $$
begin
  perform 1 from leadership_private.checklist_photo_flags f
    join public.checklist_attachments a on a.id=f.attachment_id
    join public.checklist_submissions s on s.id=a.submission_id
    join public.locations l on l.id=s.location_id
    where f.attachment_id=p_attachment and f.flagged_at=p_flagged_at and f.addressed_at is null
      and a.kind='photo' and s.status='submitted' and l.exclude_from_reporting is not true
      and coalesce(auth.jwt()->>'is_anonymous','false') <> 'true'
      and leadership_private.site_access(auth.uid(),s.location_id)
      and checklist_private.can_read_submission(s.id)
    for update of f;
  if not found then raise exception 'Flag changed or unavailable. Refresh and review again.'; end if;
  perform leadership_private.set_friday_photo_flag(p_attachment,null,null,true);
end
$$;
create function public.remove_photo_flag(p_attachment uuid,p_flagged_at timestamptz)
returns void language sql security invoker set search_path='' as $$
  select leadership_private.remove_photo_flag(p_attachment,p_flagged_at)
$$;
revoke all on function leadership_private.outstanding_photos(),public.outstanding_photos(),
  leadership_private.remove_photo_flag(uuid,timestamptz),public.remove_photo_flag(uuid,timestamptz)
  from public,anon,authenticated;
grant execute on function leadership_private.outstanding_photos(),public.outstanding_photos(),
  leadership_private.remove_photo_flag(uuid,timestamptz),public.remove_photo_flag(uuid,timestamptz)
  to authenticated;
notify pgrst,'reload schema';
commit;
