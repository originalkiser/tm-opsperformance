do $$
begin
  if public.fixture_report() is distinct from (select payload from original)
    or (select count(*) from dvt_private.periods) <> 76000
    or to_regclass('dvt_private.periods_legacy') is not null then
    raise exception 'Final report parity failed';
  end if;
end $$;
