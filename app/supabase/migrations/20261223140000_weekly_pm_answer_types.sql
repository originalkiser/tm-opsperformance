-- Preserve the editor's version, signature, condition and evidence protections.
-- No definitions, submissions or historical jobs are rewritten.
begin;
set local lock_timeout='3s';
do $migration$
declare
 validator regprocedure := 'configuration_private.validate_template(text,jsonb,boolean,integer)'::regprocedure;
 source text := pg_get_functiondef(validator);
 anchor text := 'if old is not null then';
 new_anchor text := $old$if not ((i->>'type'='completion'$old$;
begin
 if (select md5(prosrc) from pg_proc where oid=validator) is distinct from '59be380dd74d75070c8a1da4123e19ac'
    or cardinality(string_to_array(source,anchor))<>2
    or cardinality(string_to_array(source,new_anchor))<>2
    or (select md5(prosrc) from pg_proc where oid='facilities_private.route_pm()'::regprocedure)
       is distinct from 'fc50ae7ce97e1528e932dae18e01d101' then
   raise exception 'Review installed checklist and Maintenance functions before applying Weekly PM answer changes';
 end if;
 source:=replace(source,'declare t public.checklist_templates;', 'declare pm_choice boolean; t public.checklist_templates;');
 source:=replace(source,anchor,$new$
  pm_choice := p_key='weekly_pm' and jsonb_build_array(i->'type',i->'options',i->'failure_values') in (
    '["yesno",["Yes","No"],["No"]]'::jsonb,
    '["yesno",["Yes","No"],["Yes"]]'::jsonb,
    '["passfail",["Pass","Fail"],["Fail"]]'::jsonb,
    '["completion",["Complete","Incomplete"],["Incomplete"]]'::jsonb,
    '["passfail",["Passed","Failed"],["Failed"]]'::jsonb,
    '["completion",["Completed","Not Completed"],["Not Completed"]]'::jsonb
  );
  if old is not null then
   -- Only normalize these three fields for the existing protected-field comparison.
   if pm_choice and old->>'type' in ('yesno','passfail','completion') then
    old := old || jsonb_build_object('type',i->'type','options',i->'options','failure_values',i->'failure_values');
   end if;$new$);
 execute replace(source,new_anchor,$new$if not pm_choice and not ((i->>'type'='completion'$new$);
end $migration$;

-- The existing trigger runs only on submitted Weekly PM snapshots. Keep manual
-- and automatic requests on the same submission/item key, including corrections.
create or replace function facilities_private.route_pm() returns trigger
language plpgsql security definer set search_path='' as $$
declare item jsonb; answer jsonb; requested text[] := '{}'; details text;
begin
  for item in select * from jsonb_array_elements(new.template_snapshot->'definition') loop
    answer := new.answers->(item->>'id');
    if item ? 'completion_id' or (item ? 'condition' and new.answers->(item->'condition'->>'item_id')->>'value'
         is distinct from item->'condition'->>'value') then continue; end if;
    if (answer->'service') is distinct from 'true'::jsonb and
       (item->>'type'='passfail' and answer->>'value' in ('Fail','Failed')) is not true then continue; end if;
    requested := array_append(requested,item->>'id');
    -- A triggered written follow-up can replace the normal explanation field.
    select string_agg(nullif(new.answers->(child->>'id')->>'value',''),E'\n' order by n) into details
    from jsonb_array_elements(new.template_snapshot->'definition') with ordinality a(child,n)
    where child->>'type'='text' and child->'condition'->>'item_id'=item->>'id'
      and child->'condition'->>'value'=answer->>'value';
    insert into facilities_private.jobs as j(location_id,submission_id,item_id,description,request_note)
    values(new.location_id,new.id,item->>'id',concat_ws(' · ',item->>'section',item->>'text'),
      left(concat_ws(E'\n',answer->>'value',nullif(answer->>'explanation',''),answer->>'service_note',details),8500))
    on conflict(submission_id,item_id) do update set request_note=excluded.request_note,
      withdrawn=false,revision=j.revision+1,updated_at=now(),
      status=case when j.withdrawn then 'Open' else j.status end
      where j.withdrawn or j.request_note is distinct from excluded.request_note;
  end loop;
  update facilities_private.jobs set withdrawn=true,updated_at=now(),revision=revision+1
    where submission_id=new.id and not withdrawn and not (item_id=any(requested));
  return new;
end $$;
commit;
