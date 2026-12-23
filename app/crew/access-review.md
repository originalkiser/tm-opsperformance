# TM Crew shared-project access review · December 23, 2026

Scope covers employee sign-in, management profile creation, scheduling permissions, shared rosters, and separation from operational APIs. Production inspection used read-only metadata and counts. No employee data was exported. This is a review of the Crew boundary, not a penetration test or a certification of every TM Ops policy.

## Observed before deployment

- All 34 existing Auth accounts have an Operations profile. No Crew memberships or dedicated Crew role existed. Public signup and email confirmation were enabled. Anonymous sign-in was off. No token hook was configured.
- The insert trigger on_auth_user_created created a Store profile unconditionally. A personal address enrolled through that path would receive an Operations profile. Unmanaged registration must stop before shared enrollment.
- The authenticated role has SELECT grants on 42 public objects and EXECUTE on 90 public security-definer functions. Grants are not proof that each object returns data. Of 76 public policies, five SELECT policies on four tables used broad conditions, including locations and employees. A separate frontend or a label on a profile would not remove those grants.
- Two anonymous security-definer functions were visible, impersonation_pre_request and pm_service_enabled. Guest QR capabilities remain separate. No public Storage buckets, no unconditional true Storage policies among 21 policies, and no exposed Crew table exceptions in the grant/RLS check. Auth and crew_private tables were absent from the Supabase realtime publication.
- The six deployed functions were admin-users, checklist-access, discard-checklist-draft, manage-resource-files, submit-downtime-jotform and weather-history. The proposed guards reject Crew users before privileged actions. Verification used the production inventory and repository sources. The deployed bundles were not independently compared byte for byte.
- Production permissions support trigger creation and reads of Auth sessions. All session and user columns referenced by the checks were present. The Crew gateway was not deployed. Custom SMTP is still required.

## Controls and evidence

Run node tests/labor/crew.mjs against a disposable PGlite database. It exercises the actual planner and Crew migrations with synthetic Auth tables, including delayed role assignment during account creation. Tests cover an untrusted signup, a managed Store account, no Crew profile, role and address changes, wrong-site provisioning, mismatched identity/session, unconfirmed and expired sessions, private grants, live revocation, re-link, site pairing, stale approval, overlapping shifts and deactivation. Run node --test tests/crewSchedule.test.js for gateway checks using mocked Auth. These tests do not send email.

A Crew session must never be accepted as the generic authenticated database role. Keep crew_employee absent from pg_roles. Do not grant it to authenticator. Test issued JWTs with a synthetic account in staging and stop rollout if the role changes during signup, verification or refresh. Confirm management data, direct scheduling RPCs, file storage and realtime remain inaccessible. Test approved management creation and invite flows after installing the deferred trigger. Existing Ops sessions and data are not migrated.

Follow README.md for deployment sequence, owner-managed mail setup, staging, recovery, and provider migration. Do not enable live access based on mocked authentication tests alone.
