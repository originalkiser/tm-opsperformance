begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';

-- The cancellation form split "Service" into Service Quality, Service Staff and
-- Service Experience. Reporting keeps all three under the single Service reason.
-- Replacing the generated column also recalculates saved requests; the original
-- cancellation_reason text is unchanged. Safe to re-run.
alter table public.online_cancellation_requests drop column if exists normalized_reason;
alter table public.online_cancellation_requests add column normalized_reason text generated always as (
  case lower(btrim(cancellation_reason))
    when 'usage' then 'Usage' when 'moved' then 'Moved' when 'cost' then 'Cost'
    when 'service' then 'Service' when 'service experience' then 'Service'
    when 'service quality' then 'Service' when 'service staff' then 'Service'
    when 'other' then 'Other' when 'no real reason' then 'Other'
  end
) stored;

commit;
