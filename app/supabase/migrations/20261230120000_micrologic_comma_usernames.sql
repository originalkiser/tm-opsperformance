begin;
set local lock_timeout = '3s';
set local statement_timeout = '15s';

-- Micrologic allows a comma inside a login (for example "100000001,Sample1001").
-- One such cashier, greeter or commission user rejected its entire workbook, and
-- the login could not be mapped to an employee. Accept the comma in these three
-- places only. Matching stays exact, and every other check is unchanged.
do $patch$
declare
  target record;
  def text;
begin
  for target in select * from (values
    ('public.pos_membership_import(text,jsonb)', '[[:alnum:]_. @-]{0,80}', 2),
    ('public.pos_membership_commissions(text,jsonb)', '[[:alnum:]_. @-]{0,79}', 1),
    ('public.pos_membership_aliases(uuid,text,jsonb)', '[[:alnum:]_. @-]{0,79}', 1)
  ) t(signature, rule, uses) loop
    def := pg_get_functiondef(target.signature::regprocedure);
    if array_length(string_to_array(def, target.rule), 1) is distinct from target.uses + 1 then
      raise exception 'Review installed % before allowing commas in Micrologic usernames', target.signature;
    end if;
    execute replace(def, target.rule, replace(target.rule, ' @-]', ' @,-]'));
  end loop;
end $patch$;

commit;
