begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- Most days have no damage claims, so N/A needs no explanation on damage claim
-- questions. Every other question still requires one. Matching the question
-- text keeps the rule when the checklist is republished with new question IDs.
-- Keep in step with naNeedsExplanation in areaManagerComplianceScoring.js.
-- Signed reviews are unchanged. Safe to re-run.
do $patch$
declare
  target regprocedure := 'am_compliance_private.write(jsonb)'::regprocedure;
  definition text := pg_get_functiondef(target);
  old_rule text := $$(status_name='na' and notes is null)$$;
  new_rule text := $$(status_name='na' and notes is null and question->>'text' !~* 'damage claim')$$;
begin
  if position(new_rule in definition) > 0 then return; end if;
  if (length(definition) - length(replace(definition, old_rule, ''))) / length(old_rule) <> 1 then
    raise exception 'Review am_compliance_private.write before changing the N/A rule';
  end if;
  execute replace(definition, old_rule, new_rule);
end
$patch$;

commit;
