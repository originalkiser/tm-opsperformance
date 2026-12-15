begin;
set local lock_timeout='3s';
create table leadership_private.market_templates (
  kind text primary key check (kind in ('monday','friday')),
  revision integer not null default 0,
  settings jsonb not null default '{}',
  updated_by uuid,
  updated_at timestamptz
);
alter table leadership_private.market_templates enable row level security;
revoke all on leadership_private.market_templates from public,anon,authenticated;
insert into leadership_private.market_templates(kind) values ('monday'),('friday');

create function public.market_meeting_template(p_kind text,p_revision integer default null,p_settings jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  actor uuid := auth.uid();
  editor boolean := coalesce(configuration_private.is_super_admin(actor),false);
  result jsonb;
  ordered jsonb := p_settings->'sectionOrder';
begin
  if leadership_private.active_role(actor) is distinct from 'admin' or p_kind is null
    or p_kind not in ('monday','friday') then raise exception 'Access denied'; end if;
  if p_settings is not null or p_revision is not null then
    if not editor then raise exception 'Access denied'; end if;
    if p_revision is null or jsonb_typeof(p_settings) is distinct from 'object'
      or octet_length(p_settings::text)>24000
      or p_settings - array['sectionOrder','starters'] <> '{}'::jsonb
      or jsonb_typeof(p_settings->'starters') is distinct from 'object'
      or jsonb_typeof(ordered) is distinct from 'array' then
      raise exception 'Invalid template or template too long';
    end if;
    if not (ordered ?| array['briefing','reviews','compliance','photos','performance','notes','forecast']) or (p_kind='friday' and not (ordered ? 'briefing'))
      or jsonb_array_length(ordered)<>(select count(distinct k) from jsonb_array_elements_text(ordered) as t(k))
      or exists(select from jsonb_array_elements_text(ordered) as s(k)
        where k not in ('briefing','compliance','photos','performance','forecast','notes','actions','cancellations')
        and not (p_kind='friday' and k='reviews'))
      or exists(select from jsonb_each(p_settings->'starters')
        where jsonb_typeof(value)<>'string' or length(value#>>'{}')>2000
          or (key not in ('briefing','photo_review') and not (p_kind='friday'
            and key in ('market_reviews','five_star','one_star','forecast')))) then
      raise exception 'Invalid market template fields';
    end if;
    update leadership_private.market_templates set revision=revision+1, settings=p_settings,
      updated_by=actor, updated_at=now() where kind=p_kind and revision=p_revision;
    if not found then raise exception 'Another editor published changes. Reopen this template before saving.'; end if;
  end if;
  select jsonb_build_object('canEdit',editor,'revision',revision,'settings',settings)
    into strict result from leadership_private.market_templates where kind=p_kind;
  return result;
end $$;
revoke all on function public.market_meeting_template(text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.market_meeting_template(text,integer,jsonb) to authenticated;
commit;
