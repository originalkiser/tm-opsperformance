begin;
-- Only independently verified members of the requested roster may see private 1:1 content.
create table configuration_private.leadership_super_scope (
  user_id uuid primary key references configuration_private.super_admins(user_id) on delete cascade
);
alter table configuration_private.leadership_super_scope enable row level security;
revoke all on configuration_private.leadership_super_scope from public,anon,authenticated;
create function configuration_private.full_leadership() returns boolean language sql stable
security definer set search_path='' as $$
  select configuration_private.is_super_admin(auth.uid()) and exists(
    select from configuration_private.leadership_super_scope where user_id=auth.uid())
$$;
revoke all on function configuration_private.full_leadership() from public,anon,authenticated;
-- Keep current workspace, draft, attachment, finalization and optimistic locking logic intact.
do $change$
declare patch record; definition text;
begin
  for patch in select * from (values
    ('leadership_private.read_workspace(date)', $a$'can_open', e.created_by = actor$a$,
      $a$'can_open', configuration_private.full_leadership() or e.created_by = actor$a$),
    ('leadership_private.open_entry(uuid)', $a$saved.kind='one_on_one' and actor not in$a$,
      $a$saved.kind='one_on_one' and not configuration_private.full_leadership() and actor not in$a$),
    ('leadership_private.save_entry(jsonb)', $a$previous.kind='one_on_one' and actor not in$a$,
      $a$previous.kind='one_on_one' and not configuration_private.full_leadership() and actor not in$a$),
    ('leadership_private.record_recap_sent(uuid)', 'or auth.uid() not in (saved.created_by,saved.reviewer_id)',
      'or (not configuration_private.full_leadership() and auth.uid() not in (saved.created_by,saved.reviewer_id))')
  ) p(signature,before_text,after_text) loop
    definition := pg_get_functiondef(patch.signature::regprocedure);
    if array_length(string_to_array(definition,patch.before_text),1) is distinct from 2 then
      raise exception 'Review changed function % before applying',patch.signature;
    end if;
    execute replace(definition,patch.before_text,patch.after_text);
  end loop;
end $change$;
commit;
