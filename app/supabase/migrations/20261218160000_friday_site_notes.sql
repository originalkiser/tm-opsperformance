begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- A shared meeting stays published. The only exception to the edit lock is
-- text for the original sites in an included Friday Site notes section.
create function leadership_private.can_edit_site_notes(actor uuid, meeting leadership_private.entries)
returns boolean language sql stable security invoker set search_path = '' as $$
  select coalesce(
    meeting.kind = 'friday' and meeting.status = 'published'
    and (not (meeting.snapshot ? 'marketOrder') or
      (jsonb_typeof(meeting.snapshot->'marketOrder') = 'array' and meeting.snapshot->'marketOrder' ? 'notes'))
    and leadership_private.active_role(actor) = 'admin'
    and (actor in (meeting.created_by, meeting.reviewer_id) or configuration_private.is_super_admin(actor))
    and leadership_private.site_set_access(actor, meeting.site_ids)
    and exists (
      select from public.locations l where l.id = any(meeting.site_ids)
        and l.market = meeting.market and l.exclude_from_reporting is not true
    ), false)
$$;
revoke all on function leadership_private.can_edit_site_notes(uuid, leadership_private.entries)
  from public, anon, authenticated;

-- Publishing and reopening both use this response. Preserve the installed
-- workspace scope and private coaching checks, including any later patches.
do $patch$
declare
  def text := pg_get_functiondef('leadership_private.open_entry(uuid)'::regprocedure);
  original constant text := 'return to_jsonb(saved) || jsonb_build_object(';
begin
  if array_length(string_to_array(def, original), 1) is distinct from 2 then
    raise exception 'Review installed leadership_private.open_entry before enabling Friday note edits';
  end if;
  execute replace(def, original, original || $extra$
    'can_edit_site_notes', leadership_private.can_edit_site_notes(actor, saved),$extra$);
end $patch$;

create function leadership_private.save_friday_site_notes(p_id uuid, p_revision integer, p_notes jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  meeting leadership_private.entries;
  blocks jsonb;
  updated_body jsonb;
  note record;
  site_name text;
  position_index integer;
  matches integer;
begin
  select * into meeting from leadership_private.entries e
    where e.id = p_id and leadership_private.can_edit_site_notes(auth.uid(), e)
    for update;
  if not found then
    raise exception 'These Friday site notes are unavailable to edit.' using errcode = '42501';
  end if;
  if meeting.revision is distinct from p_revision then
    raise exception 'Site notes changed. Reopen this meeting before saving.' using errcode = '40001';
  end if;
  if jsonb_typeof(p_notes) is distinct from 'object' or p_notes = '{}'::jsonb then
    raise exception 'Provide changed site notes.' using errcode = '22023';
  end if;

  blocks := coalesce((meeting.body->>'briefing_content')::jsonb, '[]'::jsonb);
  -- Accept a patch of site IDs and strings only. No caller-supplied block
  -- identifiers, site labels, attachments, or other meeting fields.
  for note in select key, value, value #>> '{}' as content from jsonb_each(p_notes) loop
    if jsonb_typeof(note.value) <> 'string' or char_length(note.content) > 1500 then
      raise exception 'Each site note must be text of up to 1,500 characters.' using errcode = '22023';
    end if;
    select l.name into site_name from public.locations l
    where l.id = any(meeting.site_ids) and l.id::text = note.key
      and l.market = meeting.market and l.exclude_from_reporting is not true
    for share;
    if not found then
      raise exception 'Choose a reporting site from the published market.' using errcode = '42501';
    end if;

    select count(*), min(ordinality)::integer - 1 into matches, position_index
    from jsonb_array_elements(blocks) with ordinality as b(item, ordinality)
    where item->>'section' = 'site_notes' and item->>'siteId' = note.key;
    if matches > 1 or (matches = 1 and blocks->position_index->>'kind' is distinct from 'text') then
      raise exception 'Review the existing site note before editing.' using errcode = '22023';
    end if;
    if note.content !~ '[^[:space:]]' then
      if matches = 1 then blocks := blocks - position_index; end if;
    elsif matches = 1 then
      blocks := jsonb_set(blocks, array[position_index::text],
        (blocks->position_index) || jsonb_build_object('text', note.content, 'name', site_name));
    else
      blocks := blocks || jsonb_build_array(jsonb_build_object(
        'section', 'site_notes', 'kind', 'text', 'id', gen_random_uuid(),
        'siteId', note.key, 'name', site_name, 'text', note.content));
    end if;
  end loop;

  updated_body := jsonb_set(meeting.body, '{briefing_content}', to_jsonb(blocks::text));
  if jsonb_array_length(blocks) > 32 or octet_length(updated_body::text) > 48000 then
    raise exception 'These notes exceed the meeting content limit. Shorten or clear a note.' using errcode = '22023';
  end if;
  if not leadership_private.briefing_has_text(updated_body) and not exists (
    select from jsonb_each_text(updated_body) where key <> 'briefing_content' and trim(value) <> ''
  ) then
    raise exception 'Keep a written briefing in the published meeting.' using errcode = '22023';
  end if;

  -- The existing content and image guard runs on body updates. Do not touch
  -- publication status, timestamps of sharing, receipts, snapshots or actions.
  update leadership_private.entries
    set body = updated_body, revision = revision + 1, updated_at = now()
    where id = p_id;
  return leadership_private.open_draft_with_permission(p_id);
end;
$$;

create function public.leadership_save_friday_site_notes(p_id uuid, p_revision integer, p_notes jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select leadership_private.save_friday_site_notes(p_id, p_revision, p_notes)
$$;
revoke all on function leadership_private.save_friday_site_notes(uuid,integer,jsonb),
  public.leadership_save_friday_site_notes(uuid,integer,jsonb) from public, anon, authenticated;
grant execute on function leadership_private.save_friday_site_notes(uuid,integer,jsonb),
  public.leadership_save_friday_site_notes(uuid,integer,jsonb) to authenticated;
commit;
