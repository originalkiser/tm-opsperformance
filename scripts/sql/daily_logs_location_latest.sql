-- Run as a standalone statement outside a transaction. Applied on production 2026-12-15.
-- Site Health needs the newest non-null timestamp for one wash.
create index concurrently if not exists daily_logs_location_latest_idx
on public.daily_logs (location_id, updated_at desc) where updated_at is not null;
