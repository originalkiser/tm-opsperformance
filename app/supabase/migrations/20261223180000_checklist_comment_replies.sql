begin;

alter table checklist_private.review_comments
  add column parent_id uuid references checklist_private.review_comments(id);
create index review_comments_parent on checklist_private.review_comments(parent_id) where parent_id is not null;
create index review_comments_recent on checklist_private.review_comments(sent_at desc,id);
-- A previous read receipt is not an explicit acknowledgment.
alter table checklist_private.review_recipients add column acknowledged_at timestamptz;
drop index checklist_private.review_recipients_unread;
create index review_recipients_pending on checklist_private.review_recipients(recipient,comment_id)
  where acknowledged_at is null;

-- Replace the old signature atomically so a legacy bulk read cannot dismiss messages.
drop function public.checklist_review_comments(text,uuid,uuid[],integer,text,uuid,uuid,text);
create function public.checklist_review_comments(
  p_action text, p_submission uuid default null, p_ids uuid[] default null,
  p_revision integer default null, p_item text default null, p_photo uuid default null,
  p_comment uuid default null, p_body text default null, p_parent uuid default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.user_profiles;
  s public.checklist_submissions;
  parent checklist_private.review_comments;
  question_item jsonb;
  result jsonb;
begin
  select * into actor from public.user_profiles where id=auth.uid() and is_active and deleted_at is null
    and role in ('admin','store');
  if not found or coalesce(auth.jwt()->>'is_anonymous','false') <> 'false' then
    raise exception 'Active checklist account required' using errcode='42501';
  end if;

  if p_action='send' and actor.role='admin' then
    select * into s from public.checklist_submissions where id=p_submission and status='submitted' for share;
    if not found or s.revision is distinct from p_revision then
      raise exception 'Refresh the submitted checklist before commenting.';
    end if;
    select item into question_item from jsonb_array_elements(s.template_snapshot->'definition') item
      where item->>'id'=p_item and (item->>'condition' is null or
        s.answers->(item#>>'{condition,item_id}')->>'value'=item#>>'{condition,value}');
    if not found or (p_photo is not null and not exists (
      select 1 from public.checklist_attachments a where a.id=p_photo and a.submission_id=s.id
        and a.kind='photo' and a.item_id=p_item and a.id=any(checklist_private.evidence_ids(s))
    )) then raise exception 'Select a submitted question or current photo.'; end if;
    if p_comment is null or p_body is null or length(p_body)>1000 or p_body !~ '[^[:space:]]' then
      raise exception 'Enter a comment of up to 1,000 characters.';
    end if;

    insert into checklist_private.review_comments
      (id,submission_id,revision,item_id,photo_id,question,author_id,author_name,body)
    values (p_comment,s.id,s.revision,p_item,p_photo,question_item->>'text',actor.id,
      coalesce(nullif(btrim(actor.name),''),'Admin'),btrim(p_body))
    on conflict (id) do nothing;
    if not found then
      -- A retry after losing the response must not notify anyone twice.
      if exists(select 1 from checklist_private.review_comments c where c.id=p_comment and c.parent_id is null
        and c.author_id=actor.id and c.submission_id=s.id and c.revision=s.revision
        and c.item_id=p_item and c.photo_id is not distinct from p_photo and c.body=btrim(p_body))
      then return 'true'; end if;
      raise exception 'Comment already used. Refresh before sending.';
    end if;

    insert into checklist_private.review_recipients(comment_id,recipient)
      select p_comment,p.id from public.user_profiles p where p.location_id=s.location_id
        and p.role='store' and p.is_active and p.deleted_at is null
        and checklist_private.actor_allowed(s,p.id,null,false);
    if not found then raise exception 'No active store manager can open this submission. Comment was not sent.'; end if;
    return 'true';
  end if;

  if p_action='reply' and actor.role='store' then
    -- Only the addressed manager can reply. Derive recipient and evidence from the original.
    select c.* into parent from checklist_private.review_comments c
      join checklist_private.review_recipients r on r.comment_id=c.id and r.recipient=actor.id
      join public.checklist_submissions sub on sub.id=c.submission_id
      where c.id=p_parent and c.parent_id is null and c.submission_id=p_submission
        and r.acknowledged_at is not null and sub.status='submitted' and sub.location_id=actor.location_id
        and checklist_private.actor_allowed(sub,actor.id,null,false);
    if not found then raise exception 'An acknowledged comment addressed to you is required.' using errcode='42501'; end if;
    if not exists(select 1 from public.user_profiles p where p.id=parent.author_id
      and p.role='admin' and p.is_active and p.deleted_at is null) then
      raise exception 'The original reviewer is unavailable. Reply was not sent.';
    end if;
    if p_comment is null or p_body is null or length(p_body)>1000 or p_body !~ '[^[:space:]]' then
      raise exception 'Enter a reply of up to 1,000 characters.';
    end if;
    insert into checklist_private.review_comments
      (id,parent_id,submission_id,revision,item_id,photo_id,question,author_id,author_name,body)
    values (p_comment,parent.id,parent.submission_id,parent.revision,parent.item_id,parent.photo_id,
      parent.question,actor.id,coalesce(nullif(btrim(actor.name),''),'Store Manager'),btrim(p_body))
    on conflict (id) do nothing;
    if not found then
      if exists(select 1 from checklist_private.review_comments c where c.id=p_comment
        and c.parent_id=parent.id and c.author_id=actor.id and c.body=btrim(p_body))
      then return 'true'; end if;
      raise exception 'Reply already used. Refresh before sending.';
    end if;
    insert into checklist_private.review_recipients(comment_id,recipient) values (p_comment,parent.author_id);
    return 'true';
  end if;

  if p_action='acknowledge' then
    update checklist_private.review_recipients r
      set acknowledged_at=coalesce(r.acknowledged_at,now()),read_at=coalesce(r.read_at,now())
      from checklist_private.review_comments c join public.checklist_submissions sub on sub.id=c.submission_id
      where r.recipient=actor.id and r.comment_id=c.id and c.id=p_comment
        and sub.id=p_submission and sub.status='submitted'
        and ((actor.role='admin' and c.parent_id is not null) or
          (actor.role='store' and c.parent_id is null and sub.location_id=actor.location_id
            and checklist_private.actor_allowed(sub,actor.id,null,false)));
    if not found then raise exception 'Message unavailable.' using errcode='42501'; end if;
    return 'true';
  end if;

  if p_action='recent' and actor.role='admin' then
    select coalesce(jsonb_agg(m order by m.sent_at desc,m.id),'[]') into result from (
      select c.id,c.submission_id,c.parent_id,c.author_name,c.sent_at,c.body,c.question,c.photo_id,
        c.author_id=actor.id as mine, l.site_code,sub.period_date,sub.template_snapshot->>'name' as title,
        (select jsonb_agg(jsonb_build_object('name',coalesce(nullif(btrim(p.name),''),'Former account'),
          'acknowledged_at',r.acknowledged_at) order by p.name,r.recipient)
          from checklist_private.review_recipients r left join public.user_profiles p on p.id=r.recipient
          where r.comment_id=c.id) as recipients
      from checklist_private.review_comments c join public.checklist_submissions sub on sub.id=c.submission_id
      join public.locations l on l.id=sub.location_id
      where sub.status='submitted' order by c.sent_at desc,c.id limit 100
    ) m;
    return result;
  end if;

  if p_action not in ('list','counts','inbox') or p_action is null then
    raise exception 'Review access denied' using errcode='42501';
  end if;
  with visible as (
    select c.id,c.parent_id,c.submission_id,c.revision,c.item_id,c.photo_id,c.question,c.author_name,c.body,c.sent_at,
      sub.period_date,sub.template_snapshot->>'name' as title,
      r.recipient is not null and r.acknowledged_at is null as unread, r.acknowledged_at,
      actor.role='store' and c.parent_id is null and r.acknowledged_at is not null as can_reply
    from checklist_private.review_comments c
    join public.checklist_submissions sub on sub.id=c.submission_id
    left join checklist_private.review_recipients r on r.comment_id=c.id and r.recipient=actor.id
      and ((actor.role='store' and c.parent_id is null) or (actor.role='admin' and c.parent_id is not null))
    where sub.status='submitted' and (actor.role='admin' or
      (actor.location_id=sub.location_id and checklist_private.actor_allowed(sub,actor.id,null,false)
       and (r.recipient is not null or (c.parent_id is not null and c.author_id=actor.id))))
      and case p_action when 'list' then sub.id=p_submission when 'counts' then sub.id=any(p_ids)
        else r.recipient is not null and r.acknowledged_at is null end
  )
  select case when p_action='counts' then (
    select coalesce(jsonb_object_agg(submission_id,jsonb_build_object('total',total,'unread',unread_count)),'{}')
    from (select submission_id,count(*) total,count(*) filter(where unread) unread_count
      from visible group by submission_id) counts
  ) else (select coalesce(jsonb_agg(v order by sent_at desc,id),'[]') from visible v) end into result;
  return result;
end $$;
revoke all on function public.checklist_review_comments(text,uuid,uuid[],integer,text,uuid,uuid,text,uuid) from public,anon,authenticated;
grant execute on function public.checklist_review_comments(text,uuid,uuid[],integer,text,uuid,uuid,text,uuid) to authenticated;
commit;
