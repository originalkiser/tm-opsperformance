# Leadership Workspace release notes

Migration: `20261203232239_leadership_workspace.sql`. It creates a private schema, four RLS-enabled tables and scoped RPCs. It requires existing user profiles, location assignments, locations and the Super Admin configuration helper. This migration is additive and has not been applied to production.

- Confirm active Super Admin and leadership location assignments before release. Non-Super Admin leaders need existing location assignments. Market entries require assignments to all reporting sites in the market.
- Existing AM Entry scorecard, target and audit functionality remain at the existing route. The leadership workspace has a separate child route. The store sidebar links to the GM briefing and commitments view.
- The DOCX supplied for the project is the agenda source. The app stores meeting form responses separately from shared narrative. The written email preview is generated from explicit recap, support and actions.
- Revalidation: run the focused Node tests and production build. The PGlite fixture under `app/tests/leadership` runs on isolated PostgreSQL-compatible storage with `@electric-sql/pglite` provided locally. It checks server permissions, private-note isolation, market scope, publication, completion, and recipients.
- Draft PR #128 stays unchanged. During consolidation, add `documentation/tm-ops-user-guides/leadership/README.md` and the role-specific rows in its control index to the guide assembly. The feature includes synthetic desktop and mobile captures. Recheck them after combining the two features. Refresh the guides and PDFs with the approved combined application release metadata.
