# Reporting permissions review

The deployed downtime handler and six dependencies were checked against source. Keep the shared active-profile helper and scoped authorization module together with the handler. The web deployment does not deploy Edge Functions.

The public performance view uses the caller's rights. Its only source is an existing daily aggregate moved into a dedicated private schema. Leave that schema outside the Data API. Its active-account gate, reporting location filter and grouping must remain intact. Validate the exact site-day checksum before and after rollout and check that raw logs remain site scoped.

The migration limits historical DVT configuration and entries to active admins, retains active access to location labels and downtime reasons, and restricts reason changes to active admins. The retired collector has separate permissions from manual POS import. It can no longer submit using the public role. Existing data and credential records stay intact.

## Advisor decisions

- Fix the public view flag, six unrestricted policies and seven mutable function paths. Remove guest execution for five account helpers, one trigger and the retired collector. Trigger invocation continues through PostgreSQL.
- Keep the PM service availability boolean available to the guest checklist. It returns no records. Keep signed-in application calls for reporting, imports, checklist, roster, labor, maintenance, leadership and role checks. The advisor flags elevated execution even when the function enforces its own scope. A grant inventory is not proof of every internal authorization branch. Track these as ongoing review items. Test each changed function for allowed and denied roles before release.
- Leave password protection settings for the separately authorized identity work.

## Verification and recovery

Run tests/security/reporting_permissions.sql from app with psql using ON_ERROR_STOP in an empty disposable database only. It includes the prior release fixture. Confirm company counts, Store detail scope, inactive denial, reason administration and manual import permissions. Run the application tests and build separately.

On a reporting regression, restore the prior interface in a transaction by dropping only the new public wrapper and moving performance_private.daily_performance_totals back into public. Preserve the raw log policies. Recheck the checksum and permissions. Restore other functionality with narrow grants after review. Keep the retired collector disabled.
