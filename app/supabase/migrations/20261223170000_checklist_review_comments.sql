begin;

-- Keep feedback out of checklist answers, corrections, guest reads and exports.
create table checklist_private.review_comments (
  id uuid primary key,
  submission_id uuid not null references public.checklist_submissions(id),
  revision integer not null,
  item_id text not null,
  photo_id uuid,
  question text not null,
  author_id uuid not null,
  author_name text not null,
  body text not null check (length(body) between 1 and 1000),
  sent_at timestamptz not null default now()
);
create index review_comments_submission on checklist_private.review_comments(submission_id, sent_at);
create table checklist_private.review_recipients (
  comment_id uuid references checklist_private.review_comments(id),
  recipient uuid not null,
  read_at timestamptz,
  primary key (comment_id, recipient)
);
create index review_recipients_unread on checklist_private.review_recipients(recipient) where read_at is null;
alter table checklist_private.review_comments enable row level security;
alter table checklist_private.review_recipients enable row level security;
revoke all on checklist_private.review_comments, checklist_private.review_recipients from public, anon, authenticated;

create function public.checklist_review_comments(
  p_action text, p_submission uuid default null, p_ids uuid[] default null,
  p_revision integer default null, p_item text default null, p_photo uuid default null,
  p_comment uuid default null, p_body text default null
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor public.user_profiles;
  s public.checklist_submissions;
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
      if exists(select 1 from checklist_private.review_comments c where c.id=p_comment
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

  if p_action='read' and actor.role='store' then
    update checklist_private.review_recipients r set read_at=now()
      from checklist_private.review_comments c join public.checklist_submissions sub on sub.id=c.submission_id
      where r.recipient=actor.id and r.comment_id=c.id and r.read_at is null and c.id=any(p_ids)
        and sub.id=p_submission and sub.status='submitted' and sub.location_id=actor.location_id
        and checklist_private.actor_allowed(sub,actor.id,null,false);
    return 'true';
  end if;

  if p_action not in ('list','counts','inbox') or p_action is null or
     (p_action='inbox' and actor.role<>'store') then
    raise exception 'Review access denied' using errcode='42501';
  end if;
  with visible as (
    select c.id,c.submission_id,c.revision,c.item_id,c.photo_id,c.question,c.author_name,c.body,c.sent_at,
      sub.period_date,sub.template_snapshot->>'name' as title,
      r.recipient is not null and r.read_at is null as unread
    from checklist_private.review_comments c
    join public.checklist_submissions sub on sub.id=c.submission_id
    left join checklist_private.review_recipients r on r.comment_id=c.id and r.recipient=actor.id
    where sub.status='submitted' and (actor.role='admin' or
      (r.recipient is not null and actor.location_id=sub.location_id and checklist_private.actor_allowed(sub,actor.id,null,false)))
      and case p_action when 'list' then sub.id=p_submission when 'counts' then sub.id=any(p_ids)
        else r.recipient is not null and r.read_at is null end
  )
  select case when p_action='counts' then (
    select coalesce(jsonb_object_agg(submission_id,jsonb_build_object('total',total,'unread',unread_count)),'{}')
    from (select submission_id,count(*) total,count(*) filter(where unread) unread_count
      from visible group by submission_id) counts
  ) else (select coalesce(jsonb_agg(v order by sent_at desc,id),'[]') from visible v) end into result;
  return result;
end $$;
revoke all on function public.checklist_review_comments(text,uuid,uuid[],integer,text,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.checklist_review_comments(text,uuid,uuid[],integer,text,uuid,uuid,text) to authenticated;
commit;
