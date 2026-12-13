begin;
set local lock_timeout = '3s';
-- Keep deployed scope, revision checks and existing image validation intact.
do $patch$
declare
  item record;
  def text;
begin
  if to_regprocedure('leadership_private.in_meeting_market(text,uuid[])') is null then
    raise exception 'Install store meeting views first';
  end if;
  for item in select * from (values
    ('save_entry(jsonb)', $a$'operations','priorities']$a$, $b$'operations','priorities','briefing_content']$b$),
    ('validate_briefing_content()', $a$new.kind <> 'friday'$a$, $b$new.kind not in ('monday','friday')$b$),
    ('briefing_image_access(text,boolean)', $a$e.kind = 'friday'$a$, $b$e.kind in ('monday','friday')$b$),
    ('briefing_image_access(text,boolean)', $a$not writing and e.status = 'published'$a$,
      $b$not writing and ((e.kind='friday' and e.status='published') or (e.kind='monday' and e.status='complete'))$b$)
  ) as edits(signature, original, replacement)
  loop
    def := pg_get_functiondef(('leadership_private.' || item.signature)::regprocedure);
    if array_length(string_to_array(def,item.original),1) is distinct from 2 then
      raise exception 'Review installed % before enabling Monday content', item.signature;
    end if;
    execute replace(def,item.original,item.replacement);
  end loop;
end $patch$;
commit;
