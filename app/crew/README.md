# TM Crew pilot

This is a separate static build for a dedicated Crew origin. The existing TM Ops build and GitHub Pages workflow do not publish it. All scheduling data stays in the operations database. Do not create employee profiles in TM Ops.

## Preflight on nonproduction infrastructure

1. Use a separate, empty Supabase Auth project for employee email codes. Configure verified email authentication, the numeric token template for signup and sign-in, rate limits and mail delivery. Disable anonymous sign-ins. The initial login can create a Crew identity. Only an email linked by a roster manager gets scheduling access. Use one address per employee and one location per address in this pilot. No TM Ops keys belong in the employee client.
2. Apply the Crew migration after existing planner migrations. Deploy crew-access to the operations Supabase project with the checked-in function configuration. Set CREW_ORIGIN to the exact HTTPS employee origin without a trailing slash, CREW_AUTH_URL to the dedicated Auth project URL and CREW_AUTH_PUBLISHABLE_KEY to its public key. The gateway verifies the external token via getUser before invoking the service-only RPC. Keep both server secrets and employee addresses out of logs.
3. Build from app/ with npm run build:crew. Supply VITE_CREW_AUTH_URL and VITE_CREW_AUTH_PUBLISHABLE_KEY matching the external Auth configuration and VITE_CREW_GATEWAY pointing to the full operations functions/v1/crew-access HTTPS endpoint. Serve dist-crew on its own HTTPS origin with no fallback to TM Ops. Restrict scripts and frames, allow requests to the configured Auth project, gateway and https://api.weather.gov, and use no-store for the entry document. Build the manager client with npm run build.
4. Run node --test tests/crewSchedule.test.js and node tests/labor/crew.mjs with @electric-sql/pglite available. Test two real staging inboxes and a nonmember, account recovery, session renewal, wrong-site access, revocation, offline messaging, local-time rollover, roster transfer, a stale publication, multiple shifts, and manager preview. Verify the exact deployed function origin and gateway before opening access. Refresh mobile and desktop guide captures with synthetic data after staging verification.
5. Start with one authorized location. Restore the previous UI and disable the gateway to pause the pilot. Retain request history and publication records.

## Workflow boundaries

The planner is authoritative. Publishing copies the assigned shifts for that saved revision. Time off is a scheduling constraint, never a payroll entry. A swap or cover is for all shifts on the selected day. Accepted exchanges need a saved matching manager draft and explicit approval. Review unrelated draft edits before publishing. Resolve leadership assignments manually. Availability is advisory. The pilot has no push delivery, automatic mail invitations or cross-site transfers.

Crew refreshes the selected week on focus and once per minute while visible. Reopen Today to switch weeks. Forecasts refresh on open, every three hours while the page is running and on overdue resume. Failed requests retry after fifteen minutes. No scheduled server weather import is necessary. A dash represents an unavailable period. The high and low reflect available forecast hours, including only the remaining hours today.
