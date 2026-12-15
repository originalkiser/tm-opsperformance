begin;
set local lock_timeout='3s';
create table leadership_private.gm_template (
  singleton boolean primary key default true check (singleton),
  revision integer not null default 0,
  settings jsonb not null default '{}',
  updated_by uuid,
  updated_at timestamptz
);
alter table leadership_private.gm_template enable row level security;
revoke all on leadership_private.gm_template from public,anon,authenticated;
insert into leadership_private.gm_template default values;

create function public.gm_meeting_template(p_revision integer default null,p_settings jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  editor boolean := coalesce(configuration_private.is_super_admin(actor),false);
  result jsonb;
begin
  if leadership_private.active_role(actor) is distinct from 'admin' then
    raise exception 'Access denied';
  end if;
  if p_settings is not null or p_revision is not null then
    if not editor then raise exception 'Access denied'; end if;
    if p_revision is null or jsonb_typeof(p_settings) is distinct from 'object'
      or octet_length(p_settings::text)>16000
      or p_settings - array['sectionOrder','topicOrder','prompts','intro'] <> '{}'::jsonb
      or jsonb_typeof(p_settings->'prompts') <> 'object'
      or jsonb_typeof(p_settings->'intro') <> 'string'
      or length(p_settings->>'intro')>2000
      or jsonb_typeof(p_settings->'sectionOrder') <> 'array'
      or jsonb_typeof(p_settings->'topicOrder') <> 'array' then
      raise exception 'Invalid template or template too long';
    end if;
    if exists(select from jsonb_each(p_settings->'prompts')
        where jsonb_typeof(value)<>'string' or length(value#>>'{}')>250)
      or exists(select from jsonb_array_elements_text(p_settings->'sectionOrder') as s(k)
        where k is null or k not in ('previous','performance','photos','coaching','recap','content','new_actions','actions','email'))
      or exists(select from jsonb_array_elements_text(p_settings->'topicOrder') as t(k)
        where k is null or k !~ '^[1-8]$') then raise exception 'Invalid template fields'; end if;
    update leadership_private.gm_template set revision=revision+1, settings=p_settings,
      updated_by=actor, updated_at=now() where singleton and revision=p_revision;
    if not found then raise exception 'Another editor published changes. Close and reopen the template before saving.'; end if;
  end if;
  select jsonb_build_object('canEdit',editor,'revision',revision,'settings',settings)
    into strict result from leadership_private.gm_template where singleton;
  return result;
end $$;
revoke all on function public.gm_meeting_template(integer,jsonb) from public,anon,authenticated;
grant execute on function public.gm_meeting_template(integer,jsonb) to authenticated;
commit;
