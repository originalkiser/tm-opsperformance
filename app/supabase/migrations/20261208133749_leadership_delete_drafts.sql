begin;

create table leadership_private.draft_deletions (
  entry_id uuid primary key,
  kind text not null,
  week_start date not null,
  scope text not null,
  site_ids uuid[] not null,
  created_by uuid not null,
  reviewer_id uuid not null,
  deleted_by uuid not null,
  deleted_at timestamptz not null default clock_timestamp(),
  revision integer not null
);
create index on leadership_private.draft_deletions (scope, deleted_at desc);

-- Creation retries may still have no entry ID. Retain their identity after deletion.
create table leadership_private.draft_creations (
  save_token uuid primary key,
  entry_id uuid not null,
  actor uuid not null
);
insert into leadership_private.draft_creations
  select save_token, entry_id, saved_by from leadership_private.draft_actions where save_token is not null;

alter table leadership_private.draft_deletions enable row level security;
alter table leadership_private.draft_creations enable row level security;
revoke all on leadership_private.draft_deletions, leadership_private.draft_creations from public, anon, authenticated;

create function leadership_private.draft_scope(kind text, day date, site uuid, market text)
returns text language sql immutable set search_path = '' as $$
  select jsonb_build_array(kind, day - (extract(isodow from day)::int - 1),
    case when kind = 'one_on_one' then site::text else market end)::text
$$;

create function leadership_private.can_delete_draft(actor uuid, entry leadership_private.entries)
returns boolean language sql stable set search_path = '' as $$
  select coalesce(entry.status = 'draft'
    and leadership_private.active_role(actor) = 'admin'
    and leadership_private.site_set_access(actor, entry.site_ids)
    and (actor in (entry.created_by, entry.reviewer_id)
      or configuration_private.is_super_admin(actor)), false)
$$;

create function leadership_private.workspace_with_draft_permissions(p_week date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  workspace jsonb := leadership_private.read_workspace(p_week);
begin
  if workspace ? 'entries' then
    workspace := jsonb_set(workspace, '{entries}', coalesce((
      select jsonb_agg(row.item || jsonb_build_object('can_delete',
        leadership_private.can_delete_draft(auth.uid(), entry)) order by row.ordinality)
      from jsonb_array_elements(workspace->'entries') with ordinality as row(item, ordinality)
      join leadership_private.entries entry on entry.id = (row.item->>'id')::uuid
    ), '[]'));
  end if;
  return workspace || jsonb_build_object('draft_opened_at', statement_timestamp());
end;
$$;

create function leadership_private.open_draft_with_permission(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  opened jsonb := leadership_private.open_live_entry(p_id);
begin
  return opened || jsonb_build_object('can_delete', (
    select leadership_private.can_delete_draft(auth.uid(), e)
    from leadership_private.entries e where e.id = p_id
  ));
end;
$$;

create function leadership_private.save_draft_with_deletion_guard(payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  entry_id_arg uuid := (payload->>'id')::uuid;
  token uuid := (payload->>'save_token')::uuid;
  opened_at timestamptz := (payload->>'draft_opened_at')::timestamptz;
  scope_key text;
  saved jsonb;
  creation leadership_private.draft_creations;
begin
  if entry_id_arg is null then
    scope_key := leadership_private.draft_scope(payload->>'kind', (payload->>'meeting_date')::date,
      (payload->>'location_id')::uuid, payload->>'market');
    perform pg_advisory_xact_lock(hashtextextended(scope_key, 7146));
    if token is not null then
      perform pg_advisory_xact_lock(hashtextextended(token::text, 1));
      select * into creation from leadership_private.draft_creations where save_token = token;
      if found then
        if creation.actor <> actor or not exists (
          select 1 from leadership_private.entries where id = creation.entry_id and status = 'draft'
        ) then
          raise exception 'This draft is no longer available. Return to the workspace before starting a replacement.' using errcode = '40001';
        end if;
        return leadership_private.open_draft_with_permission(creation.entry_id);
      end if;
    end if;
    if exists (
      select 1 from leadership_private.draft_deletions d where opened_at is null
        or (d.scope = scope_key and d.deleted_at >= opened_at)
    ) then
      raise exception 'The meeting workspace changed. Refresh it before starting a replacement draft.' using errcode = '40001';
    end if;
  end if;

  saved := leadership_private.save_live_entry(payload);
  if entry_id_arg is null and token is not null then
    insert into leadership_private.draft_creations (save_token, entry_id, actor)
      values (token, (saved->>'id')::uuid, actor);
  end if;
  return saved || jsonb_build_object('can_delete', (
    select leadership_private.can_delete_draft(actor, e)
    from leadership_private.entries e where e.id = (saved->>'id')::uuid
  ));
end;
$$;

create function leadership_private.delete_draft(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  entry leadership_private.entries;
  scope_key text;
begin
  if leadership_private.active_role(actor) is distinct from 'admin' then
    raise exception 'You do not have permission to delete leadership drafts.' using errcode = '42501';
  end if;
  select leadership_private.draft_scope(e.kind, e.meeting_date, e.location_id, e.market)
    into scope_key from leadership_private.entries e where e.id = p_id;
  if not found then
    raise exception 'This draft is unavailable to delete.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(scope_key, 7146));
  select * into entry from leadership_private.entries where id = p_id for update;
  if not found or not coalesce(leadership_private.site_set_access(actor, entry.site_ids), false)
    or (actor not in (entry.created_by, entry.reviewer_id)
      and not coalesce(configuration_private.is_super_admin(actor), false)) then
    raise exception 'This draft is unavailable to delete.' using errcode = '42501';
  end if;
  if entry.status <> 'draft' then
    raise exception 'Only drafts can be deleted. This meeting has already been finalized.' using errcode = '40001';
  end if;
  if scope_key is distinct from leadership_private.draft_scope(entry.kind, entry.meeting_date, entry.location_id, entry.market) then
    raise exception 'This draft was moved. Reopen it before deleting.' using errcode = '40001';
  end if;

  insert into leadership_private.draft_deletions
    (entry_id, kind, week_start, scope, site_ids, created_by, reviewer_id, deleted_by, revision)
    values (entry.id, entry.kind, entry.week_start, scope_key, entry.site_ids,
      entry.created_by, entry.reviewer_id, actor, entry.revision);
  delete from leadership_private.draft_actions where entry_id = p_id;
  delete from leadership_private.coaching where entry_id = p_id;
  delete from leadership_private.actions where entry_id = p_id;
  delete from leadership_private.recipients where entry_id = p_id;
  delete from leadership_private.entries where id = p_id;
end;
$$;

create or replace function public.leadership_workspace(p_week date)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select leadership_private.workspace_with_draft_permissions(p_week)
$$;
create or replace function public.leadership_open_entry(p_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select leadership_private.open_draft_with_permission(p_id)
$$;
create or replace function public.leadership_save_entry(p_payload jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select leadership_private.save_draft_with_deletion_guard(p_payload)
$$;
create function public.leadership_delete_draft(p_id uuid)
returns void language sql security invoker set search_path = '' as $$
  select leadership_private.delete_draft(p_id)
$$;

revoke all on function leadership_private.draft_scope(text,date,uuid,text),
  leadership_private.can_delete_draft(uuid,leadership_private.entries),
  leadership_private.workspace_with_draft_permissions(date),
  leadership_private.open_draft_with_permission(uuid),
  leadership_private.save_draft_with_deletion_guard(jsonb),
  leadership_private.delete_draft(uuid), public.leadership_delete_draft(uuid),
  leadership_private.save_live_entry(jsonb), leadership_private.save_entry(jsonb)
  from public, anon, authenticated;
grant execute on function leadership_private.workspace_with_draft_permissions(date),
  leadership_private.open_draft_with_permission(uuid),
  leadership_private.save_draft_with_deletion_guard(jsonb),
  leadership_private.delete_draft(uuid), public.leadership_delete_draft(uuid)
  to authenticated;

commit;
