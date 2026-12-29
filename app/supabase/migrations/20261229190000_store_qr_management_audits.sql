begin;
set local lock_timeout='3s';
set local statement_timeout='15s';

-- The store QR opens all seven checklists without an account, including the two
-- management audits. Market Admin approval, one record per site and period, and
-- the location exclusion rule still apply.
-- qr_template_allowed stays as it is: it also selects which checklists use
-- operational photo verification, and audit photo rules are unchanged.
create function checklist_private.guest_template_allowed(p_key text) returns boolean
language sql immutable set search_path='' as $$
 select coalesce(p_key in ('opening','midday','closing','weekly','weekly_pm','monthly_site_assessment','quarterly_safety_audit'),false);
$$;
revoke all on function checklist_private.guest_template_allowed(text) from public,anon,authenticated,service_role;

do $patch$
declare
  item record;
  definition text;
begin
  for item in select * from (values
    ('checklist_private.actor_allowed(public.checklist_submissions,uuid,uuid,boolean)',
     $a$checklist_private.qr_template_allowed(s.template_key) and p_actor is null$a$,
     $a$checklist_private.guest_template_allowed(s.template_key) and p_actor is null$a$),
    ('checklist_private.access_action(uuid,text,text,jsonb)',
     $a$where g.id is null or checklist_private.qr_template_allowed(ct.key))$a$,
     $a$where g.id is null or (checklist_private.guest_template_allowed(ct.key)
     and (ct.key not in ('monthly_site_assessment','quarterly_safety_audit')
       or exists(select 1 from public.locations l where l.id=loc and l.exclude_from_reporting is not true))))$a$),
    ('checklist_private.access_action(uuid,text,text,jsonb)',
     $a$if g.id is not null and not checklist_private.qr_template_allowed(t.key) then$a$,
     $a$if g.id is not null and not checklist_private.guest_template_allowed(t.key) then$a$),
    ('checklist_private.guard_evidence_insert()',
     $a$if u.actor_guest is not null and not checklist_private.qr_template_allowed(s.template_key) then$a$,
     $a$if u.actor_guest is not null and not checklist_private.guest_template_allowed(s.template_key) then$a$)
  ) as patch(target,needle,replacement) loop
    definition := pg_get_functiondef(item.target::regprocedure);
    if array_length(string_to_array(definition,item.needle),1) is distinct from 2 then
      raise exception 'Review installed % before opening audits to the store QR', item.target;
    end if;
    execute replace(definition,item.needle,item.replacement);
  end loop;
end $patch$;
notify pgrst,'reload schema';
commit;
