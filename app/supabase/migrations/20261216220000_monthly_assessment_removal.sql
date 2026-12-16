-- Change only the omission rule in the existing private validator. No template writes.
begin;
set local lock_timeout = '3s';
do $migration$
declare
  validator regprocedure := 'configuration_private.validate_template(text,jsonb,boolean,integer)'::regprocedure;
  definition text := pg_get_functiondef(validator);
  anchor text := $old$if not operational and (old ? 'condition' or exists$old$;
begin
  if (select md5(prosrc) from pg_proc where oid=validator) is distinct from '86872428216a49ca584112db1e9655e6'
     or cardinality(string_to_array(definition,anchor)) <> 2 then
    raise exception 'Unexpected checklist validator. Review installed definition before applying.';
  end if;
  -- The existing signature check runs first. The later condition check rejects
  -- any retained child whose parent is missing from the normalized definition.
  execute replace(definition,anchor,$new$if p_key='monthly_site_assessment' and old ? 'condition' and exists (
    select 1 from jsonb_array_elements(p_definition) kept
    where kept->>'id'=old->'condition'->>'item_id'
  ) then
   raise exception 'Remove the parent question to remove this follow-up: %',old->>'id';
  end if;
  if not operational and p_key<>'monthly_site_assessment' and (old ? 'condition' or exists$new$);
end $migration$;
commit;
