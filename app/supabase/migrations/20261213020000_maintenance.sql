begin;
set local lock_timeout = '3s';
create schema facilities_private;
revoke all on schema facilities_private from public, anon, authenticated;
create table facilities_private.managers (
  user_id uuid primary key references public.user_profiles(id) on delete cascade
);
create table facilities_private.jobs (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references public.locations(id),
  submission_id uuid references public.checklist_submissions(id),
  item_id text, description text not null, request_note text not null default '',
  parts text not null default '', notes text not null default '',
  status text not null default 'Open' check(status in ('Open','In progress','Waiting for parts','Completed')),
  withdrawn boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  updated_by uuid, unique(submission_id,item_id)
);
alter table facilities_private.managers enable row level security;
alter table facilities_private.jobs enable row level security;
revoke all on all tables in schema facilities_private from public,anon,authenticated;

create function facilities_private.allowed() returns boolean
language sql stable security definer set search_path='' as $$
  select configuration_private.is_super_admin(auth.uid()) or exists (
    select from facilities_private.managers m join public.user_profiles p on p.id=m.user_id
    where p.id=auth.uid() and p.is_active and p.deleted_at is null and p.role in ('admin','store'))
$$;

-- Only advertise service requests when there is an active facilities recipient.
create function public.pm_service_enabled() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select from facilities_private.managers m join public.user_profiles p on p.id=m.user_id
    where p.is_active and p.deleted_at is null and p.role in ('admin','store'))
$$;
create or replace function configuration_private.capabilities() returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('can_edit_templates',configuration_private.is_super_admin(auth.uid()),
    'maintenance',facilities_private.allowed())
$$;

create function facilities_private.route_pm() returns trigger
language plpgsql security definer set search_path='' as $$
declare item jsonb; answer jsonb; requested text[] := '{}';
begin
  for item in select * from jsonb_array_elements(new.template_snapshot->'definition') loop
    answer := new.answers->(item->>'id');
    if (answer->'service') is distinct from 'true'::jsonb or
       (item ? 'condition' and new.answers->(item->'condition'->>'item_id')->>'value'
         is distinct from item->'condition'->>'value') then continue; end if;
    requested := array_append(requested,item->>'id');
    insert into facilities_private.jobs as j(location_id,submission_id,item_id,description,request_note)
    values(new.location_id,new.id,item->>'id',concat_ws(' · ',item->>'section',item->>'text'),
      left(concat_ws(E'\n',answer->>'value',nullif(answer->>'explanation',''),answer->>'service_note'),8500))
    on conflict(submission_id,item_id) do update set request_note=excluded.request_note,
      withdrawn=false,revision=j.revision+1,updated_at=now(),
      status=case when j.withdrawn then 'Open' else j.status end
      where j.withdrawn or j.request_note is distinct from excluded.request_note;
  end loop;
  -- Preserve repair history and flag corrections for review instead of deleting work.
  update facilities_private.jobs set withdrawn=true,updated_at=now(),revision=revision+1
    where submission_id=new.id and not withdrawn and not (item_id=any(requested));
  return new;
end $$;
create trigger maintenance_pm after insert or update of answers,status on public.checklist_submissions
for each row when (new.template_key='weekly_pm' and new.status='submitted')
execute function facilities_private.route_pm();

create function public.maintenance_board(p_week date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  if not facilities_private.allowed() then raise insufficient_privilege; end if;
  return jsonb_build_object(
    'sites',(select jsonb_agg(jsonb_build_object('id',l.id,'name',l.name,'market',l.market,'code',l.site_code)
      order by l.site_code) from public.locations l where l.exclude_from_reporting is not true
      or exists(select from facilities_private.jobs j where j.location_id=l.id and j.status<>'Completed')),
    'jobs',(select jsonb_agg(to_jsonb(j) - 'updated_by' order by j.created_at) from facilities_private.jobs j
      where j.status<>'Completed' or (j.updated_at>=p_week and j.updated_at<p_week+7)),
    'downtime',(select jsonb_agg(jsonb_build_object('id',d.id,'location_id',d.location_id,'started_at',d.started_at,
      'ended_at',d.ended_at,'reason',d.reason,'details',d.details,'resolution',d.resolution_notes)
      order by d.started_at desc) from public.downtime_logs d join public.locations l on d.location_id=l.id
      where d.ended_at is null or (d.started_at < p_week+7 and d.ended_at>=p_week)),
    'pm',(select jsonb_agg(jsonb_build_object('location_id',s.location_id,'status',s.status,
      'submitted_at',s.submitted_at,'manager',case when s.status='submitted' then s.manager_name end,
      'items',case when s.status='submitted' then (select jsonb_agg(jsonb_build_object(
        'text',i->>'text','section',i->>'section','answer',s.answers->(i->>'id')->>'value',
        'explanation',s.answers->(i->>'id')->>'explanation','service',s.answers->(i->>'id')->'service',
        'note',s.answers->(i->>'id')->>'service_note') order by n)
        from jsonb_array_elements(s.template_snapshot->'definition') with ordinality a(i,n)
        where not (i ? 'condition') or s.answers->(i->'condition'->>'item_id')->>'value'=i->'condition'->>'value') end))
      from public.checklist_submissions s where s.template_key='weekly_pm' and s.period_date=p_week
      and s.status in ('draft','submitted'))
  );
end $$;
create function public.maintenance_save(p_id uuid,p_revision integer,p_location uuid,p_description text,
  p_status text,p_parts text,p_notes text) returns uuid
language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  if not facilities_private.allowed() then raise insufficient_privilege; end if;
  if length(p_parts)>1000 or length(p_notes)>4000 then raise exception 'Notes too long'; end if;
  if p_id is null then
    if nullif(trim(p_description),'') is null or length(p_description)>500 or not exists
      (select from public.locations where id=p_location and exclude_from_reporting is not true)
      then raise exception 'Choose a site and describe the repair'; end if;
    insert into facilities_private.jobs(location_id,description,parts,notes,status,updated_by)
      values(p_location,trim(p_description),p_parts,p_notes,p_status,auth.uid()) returning id into result;
  else
    update facilities_private.jobs set status=p_status,parts=p_parts,notes=p_notes,
      updated_by=auth.uid(),revision=revision+1,updated_at=now()
      where id=p_id and revision=p_revision returning id into result;
    if not found then raise exception 'This repair changed. Refresh before editing.'; end if;
  end if;
  return result;
end $$;
revoke all on all functions in schema facilities_private from public,anon,authenticated;
revoke all on function public.maintenance_board(date),public.maintenance_save(uuid,integer,uuid,text,text,text,text),
 public.pm_service_enabled() from public,anon,authenticated;
grant execute on function public.pm_service_enabled() to anon,authenticated;
grant execute on function public.maintenance_board(date),public.maintenance_save(uuid,integer,uuid,text,text,text,text) to authenticated;
commit;
