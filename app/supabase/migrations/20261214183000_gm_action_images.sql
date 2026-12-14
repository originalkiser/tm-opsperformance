begin;
set local lock_timeout='3s';
-- Extend existing image validation and attachment checks without widening market access.
do $patch$
declare
  item record;
  def text;
begin
  for item in select * from (values
    ('save_entry(jsonb)', $a$array['summary','support']$a$, $b$array['summary','support','briefing_content']$b$),
    ('validate_briefing_content()', $a$new.kind not in ('monday','friday')$a$,
      $b$new.kind not in ('monday','friday','one_on_one')$b$),
    ('read_workspace(date)', $a$'support',e.body->'support'$a$,
      $b$'support',e.body->'support','briefing_content',e.body->'briefing_content'$b$),
    ('briefing_image_access(text,boolean)', $a$e.kind in ('monday','friday')$a$,
      $b$(e.kind in ('monday','friday') or (e.kind='one_on_one' and (
        configuration_private.full_leadership() or auth.uid() in (e.created_by,e.reviewer_id)
        or (not writing and e.status='complete' and e.gm_id=auth.uid()
          and e.location_id=any(e.site_ids) and leadership_private.gm_at(auth.uid(),array[e.location_id]))
      )))$b$),
    ('briefing_image_access(text,boolean)', $a$e.kind='monday' and e.status='complete'$a$,
      $b$e.kind in ('monday','one_on_one') and e.status='complete'$b$),
    ('briefing_image_access(text,boolean)', $a$or leadership_private.in_meeting_market(e.market,e.site_ids)$a$,
      $b$or case when e.kind='one_on_one' then e.gm_id=auth.uid() and e.location_id=any(e.site_ids)
          and leadership_private.gm_at(auth.uid(),array[e.location_id])
        else leadership_private.in_meeting_market(e.market,e.site_ids) end$b$)
  ) as edits(signature,original,replacement)
  loop
    def := pg_get_functiondef(('leadership_private.' || item.signature)::regprocedure);
    if array_length(string_to_array(def,item.original),1) is distinct from 2 then
      raise exception 'Review installed % before enabling GM action images',item.signature;
    end if;
    execute replace(def,item.original,item.replacement);
  end loop;
end $patch$;
commit;
