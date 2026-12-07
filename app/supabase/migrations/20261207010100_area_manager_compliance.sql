create table public.area_manager_compliance_assignments (
  account_id uuid primary key references public.user_profiles(id) on delete cascade
);

create table public.area_manager_compliance_completions (
  account_id uuid not null references public.user_profiles(id) on delete cascade default auth.uid(),
  cadence text not null,
  period_start date not null,
  item_number smallint not null,
  primary key (account_id, cadence, period_start, item_number),
  check (
    (cadence = 'daily' and item_number between 1 and 7)
    or (cadence = 'weekly' and item_number between 1 and 5 and extract(dow from period_start) = 0)
    or (cadence = 'monthly' and item_number between 1 and 2 and extract(day from period_start) = 1)
  )
);

alter table public.area_manager_compliance_assignments enable row level security;
alter table public.area_manager_compliance_completions enable row level security;
revoke all on public.area_manager_compliance_assignments, public.area_manager_compliance_completions
  from public, anon, authenticated;
grant select, insert, delete on public.area_manager_compliance_assignments,
  public.area_manager_compliance_completions to authenticated;

create policy assignment_read on public.area_manager_compliance_assignments for select to authenticated
using ((select checklist_private.active_admin()) or (
  account_id = (select auth.uid()) and exists (
    select 1 from public.user_profiles p where p.id = (select auth.uid()) and p.is_active and p.deleted_at is null
  )
));

create policy assignment_add on public.area_manager_compliance_assignments for insert to authenticated
with check ((select checklist_private.active_admin()) and exists (
  select 1 from public.user_profiles p
  where p.id = account_id and p.is_active and p.deleted_at is null
));

create policy assignment_remove on public.area_manager_compliance_assignments for delete to authenticated
using ((select checklist_private.active_admin()));

create policy completion_read on public.area_manager_compliance_completions for select to authenticated
using ((select checklist_private.active_admin()) or (
  account_id = (select auth.uid()) and exists (
    select 1 from public.area_manager_compliance_assignments a where a.account_id = (select auth.uid())
  )
));

create policy completion_add on public.area_manager_compliance_completions for insert to authenticated
with check (
  account_id = (select auth.uid()) and exists (
    select 1 from public.area_manager_compliance_assignments a where a.account_id = (select auth.uid())
  )
);

create policy completion_remove on public.area_manager_compliance_completions for delete to authenticated
using (
  account_id = (select auth.uid()) and exists (
    select 1 from public.area_manager_compliance_assignments a where a.account_id = (select auth.uid())
  )
);
