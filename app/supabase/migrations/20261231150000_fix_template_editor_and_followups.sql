-- Fix configuration_private.validate_template so:
-- 1. 'response_evidence' is reliably included in editable (regex-safe against pg_get_functiondef formatting).
-- 2. Super Admins can remove ordinary conditional follow-up questions independently of their parent
--    questions (and remove ordinary parent questions with their follow-ups) on Monthly Site Assessments
--    and Quarterly Safety Audits, while preserving required-signature and weekly-9 protections.
begin;
set local lock_timeout = '3s';

do $fix_template_editor$
declare
  fn regprocedure := to_regprocedure('configuration_private.validate_template(text,jsonb,boolean,integer)');
  def text;
begin
  if fn is null then return; end if;
  def := pg_get_functiondef(fn);

  -- 1. Ensure 'response_evidence' is in the editable array regardless of pg_get_functiondef spacing.
  if position('''response_evidence''' in def) = 0 then
    def := regexp_replace(
      def,
      '''photo_min_count'',\s*''na_allowed''\]',
      '''photo_min_count'', ''na_allowed'', ''response_evidence'']'
    );
    if position('''response_evidence''' in def) = 0 then
      raise exception 'Could not add response_evidence to editable array in validate_template';
    end if;
  end if;

  -- 2. Allow removing ordinary conditional follow-ups and parent questions on management audits
  --    (required-signature and weekly-9 protections remain intact right above/below).
  def := regexp_replace(
    def,
    'if\s+not\s+operational\s+and\s+\(old\s+\?\s+''condition''\s+or\s+exists\(select\s+1\s+from\s+jsonb_array_elements\(baseline\)\s+child\s+where\s+child->''condition''->>''item_id''=old->>''id''\)\)\s+then\s+raise\s+exception\s+''Cannot remove conditional follow-up or its parent question: %'',\s*old->>''id'';\s*end\s+if;',
    'if not operational and p_key not in (''monthly_site_assessment'',''quarterly_safety_audit'') and (old ? ''condition'' or exists(select 1 from jsonb_array_elements(baseline) child where child->''condition''->>''item_id''=old->>''id'')) then raise exception ''Cannot remove conditional follow-up or its parent question: %'',old->>''id''; end if;',
    'i'
  );

  execute def;
end $fix_template_editor$;

notify pgrst, 'reload schema';
commit;
