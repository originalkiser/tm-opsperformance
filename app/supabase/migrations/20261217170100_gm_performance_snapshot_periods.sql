begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- The GM comparison adds a third period; preserve existing draft, scope,
-- revision, attachment, action, and market-finalization checks verbatim.
do $patch$
declare
  def text := pg_get_functiondef('leadership_private.save_entry(jsonb)'::regprocedure);
  original constant text := $old$  if status_value<>'draft' and (jsonb_typeof(metrics->'periods') is distinct from 'array'
    or jsonb_array_length(metrics->'periods')<>2) then
    raise exception 'Capture the performance periods before finalizing' using errcode='22023';
  end if;$old$;
  replacement constant text := $new$  if status_value<>'draft' and (
    case
      when jsonb_typeof(metrics->'periods') is distinct from 'array' then true
      when kind_value='one_on_one' and metrics->>'layout'='gm-performance-v2' then
        jsonb_array_length(metrics->'periods')<>3
        or metrics#>>'{periods,0,label}' is distinct from 'Last Week'
        or metrics#>>'{periods,1,label}' is distinct from 'MTD'
        or metrics#>>'{periods,2,label}' is distinct from 'Prior Week'
      else jsonb_array_length(metrics->'periods')<>2
    end
  ) then
    raise exception 'Capture the performance periods before finalizing' using errcode='22023';
  end if;$new$;
begin
  if array_length(string_to_array(def, original), 1) is distinct from 2 then
    raise exception 'Review installed leadership_private.save_entry before changing GM performance validation';
  end if;
  execute replace(def, original, replacement);
  if pg_get_functiondef('leadership_private.save_entry(jsonb)'::regprocedure)
     is distinct from replace(def, original, replacement) then
    raise exception 'Unexpected leadership save function after patch';
  end if;
end $patch$;

commit;
