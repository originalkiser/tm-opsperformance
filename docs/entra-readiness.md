# TM Ops Microsoft sign-in readiness

Reviewed December 14, 2026. Ready for IT planning. Hold the rollout until identity matching, provisioning and offboarding have been rehearsed in a separate test environment. This review makes no provider, password, MFA, redirect or sign-in changes.

## Current state

The Login page calls signInWithPassword. AuthContext loads the operational profile and assignments by Supabase user ID. The app uses HashRouter. Production has 32 active profiles, 30 on the two expected email domains, two needing individual review, zero unconfirmed addresses and zero active profiles linked to Azure. Confirmation in Supabase does not establish a match in Entra. No directory or tenant settings were verified. Keep individual identifiers out of Git.

## Decisions for IT

1. Confirm whether trademarkcarwash.com and sboilchange.com belong to one tenant. Prefer one approved tenant with assigned users or groups. Resolve the two exceptions individually, including any guest identities. If there are multiple tenants, approve an explicit allowlist and test each before enabling access.
2. Match each existing Supabase UUID to an approved Entra tenant ID and object ID in a restricted roster. Check aliases, renamed mailboxes, shared location accounts and previously disabled profiles. Keep the same UUID and assignments. Require separate review for all five Super Admin assignments and the facilities assignment. Supabase may automatically link matching email identities. Rehearse this with synthetic users before rollout.
3. Require IT assignment and a preapproved active application account. Review the new-user trigger, which can create a Store profile. Prevent automatic onboarding of unmatched identities before enabling the provider. Keep access decisions in TM Ops and verify an unmatched account cannot see companywide summaries.
4. Plan a separate test registration. Use the exact callback shown by the Supabase Azure provider, restrict return URLs, request email and configure the verified email claim xms_edov. Use PKCE and handle the callback before hash routing. Keep credentials in the provider settings with a named rotation owner. Require IT MFA and conditional access for privileged users.
5. Pilot Store, facilities, Admin and Super Admin access, including mobile, sign-out, password recovery, and denied personal, unassigned, disabled and wrong-tenant users. Verify private meeting images, reports, import history and QR guest checklists. Rehearse IT disablement plus immediate TM Ops profile deactivation and session revocation. Test an already-open session. A directory change alone cannot be assumed to end application sessions.
6. Record rollback ownership and test emergency administrator recovery. Keep existing login during the approved pilot. Require a separate cutover decision before retiring passwords or changing invitations, resets and recovery.

## References

- [Supabase Microsoft provider](https://supabase.com/docs/guides/auth/social-sign-in/auth-azure)
- [Supabase identity linking](https://supabase.com/docs/guides/auth/auth-identity-linking)
- [Microsoft identity claims](https://learn.microsoft.com/en-us/entra/identity-platform/id-token-claims-reference)
