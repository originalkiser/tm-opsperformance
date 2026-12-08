begin;

create table leadership_private.draft_actions (
  entry_id uuid primary key references leadership_private.entries(id),
  actions jsonb not null check (jsonb_typeof(actions) = 'array' and jsonb_array_length(actions) <= 30),
  save_token uuid unique,
  saved_by uuid not null
);
alter table leadership_private.draft_actions enable row level security;

create function leadership_private.open_live_entry(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  entry jsonb := leadership_private.open_entry(p_id);
  pending_actions jsonb;
begin
  if entry->>'status' = 'draft' then
    select actions into pending_actions from leadership_private.draft_actions where entry_id = p_id;
    if found then return jsonb_set(entry, '{actions}', pending_actions); end if;
  end if;
  return entry;
end;
$$;

create function leadership_private.save_live_entry(payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  entry jsonb;
  actions jsonb := coalesce(payload->'actions', '[]');
  token uuid := (payload->>'save_token')::uuid;
  saved_id uuid;
begin
  if payload->>'status' = 'draft' then
    if jsonb_typeof(actions) <> 'array' or octet_length(actions::text) > 64000 then
      raise exception 'Invalid draft actions' using errcode = '22023';
    end if;
    if token is not null then
      perform pg_advisory_xact_lock(hashtextextended(token::text, 1));
      select entry_id into saved_id from leadership_private.draft_actions
      where save_token = token and saved_by = auth.uid();
      if found then return leadership_private.open_live_entry(saved_id); end if;
    end if;
    entry := leadership_private.save_entry(jsonb_set(payload, '{actions}', '[]'));
    insert into leadership_private.draft_actions (entry_id, actions, save_token, saved_by)
      values ((entry->>'id')::uuid, actions, token, auth.uid())
      on conflict (entry_id) do update set actions = excluded.actions,
        save_token = excluded.save_token, saved_by = excluded.saved_by;
    return jsonb_set(entry, '{actions}', actions);
  end if;
  entry := leadership_private.save_entry(payload);
  delete from leadership_private.draft_actions where entry_id = (entry->>'id')::uuid;
  return entry;
end;
$$;

create or replace function public.leadership_open_entry(p_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select leadership_private.open_live_entry(p_id);
$$;
create or replace function public.leadership_save_entry(p_payload jsonb)
returns jsonb language sql security invoker set search_path = '' as $$
  select leadership_private.save_live_entry(p_payload);
$$;
revoke all on function leadership_private.open_live_entry(uuid), leadership_private.save_live_entry(jsonb)
  from public, anon, authenticated;
grant execute on function leadership_private.open_live_entry(uuid), leadership_private.save_live_entry(jsonb)
  to authenticated;

commit;
