# Consolidated TM Ops release

Scope includes Living User Guides (#128), Leadership Workspace (#129), and POS Report Coverage Correction (#130). Release through this draft only after review and explicit authorization.

## Read-only production preflight

The authenticated SQL Editor was on project `qbdvixxooofdlfurcpqy`, branch main PRODUCTION. Transactions ran read-only. Neither new schema/receipt storage was present. Required location, assignment, Super Admin and current POS RPC objects exist. All 20 reporting sites had markets and valid time zones. The baseline included 9 active Admins, 22 active Store accounts, 20 manager assignments, 13 membership batches (4 DRB), 3,468 membership revisions, 16 commission reports (none zero-unit), and 640 current GSR records. Aggregate counts include all saved records. RLS was enabled on the three inspected existing tables and anonymous coverage RPC execution was denied.

The production ledger lists the coverage, product catalog and pending-baseline prerequisites. Some older prerequisites are present as database objects without their expected version row in the inspected ledger, including the original Import Center and automation RPCs. Review migration history against the deployed objects and target only the two reviewed migrations below.

## Migration sequence

| Order | File | SHA-256 |
|---|---|---|
| 1 | `20261203232239_leadership_workspace.sql` | `ee7b65aeef873afa4bed169d2293509bf9e131e562e78bdfe95c6ab8178d8d1a` |
| 2 | `20261204120000_pos_report_receipts.sql` | `e504d284e5d8e8060e3390a796efa304bbcc13053fc4884b7c2e19cd755b67e5` |

Leadership creates a scoped private schema and RPCs. POS adds site/day receipts and a scoped save RPC, while retaining the existing coverage function signature and legacy response fields. The migrations share existing locations and account authorization, with no new cross-migration dependencies. Existing sales, coaching history and import records remain in their respective workflows. The combined isolated SQL test installs both migrations in release order over seeded existing POS records.

## Deployment proposal

1. Confirm approval, the reviewed head and migration hashes, an available recovery point, prerequisite objects, and intended leadership assignments and reviewer access.
2. Apply the two migrations in the listed order through the authorized production process. Verify RPC grants, existing coverage and the empty new receipt and leadership stores. Review both migrations before enabling the frontend.
3. Merge the consolidated PR once to trigger the existing main-branch Pages build. Verify the deployed build ID and the single Update Available cycle. Keep PRs #128–130 as source records.
4. Smoke-check Admin and Store Manager access, guide links and PDF downloads, Leadership privacy and briefing visibility, and POS coverage and reconciliation. Keep the [historical coverage review](historical-pos-coverage-review.md) separate.

## Daily Log verification

Two failing UI tests used positional cells from an older column order and read the wrong total or color. Four table/card cases expected saved zero placeholders to reset cumulative values. One calculation case had the same obsolete zero-reset expectation. Tests now locate the metric by identity and assert that blank hours remain blank, saved zero placeholders carry earlier positive counts, observed zero is yellow, and actual source corrections and loss edits still affect the result. Daily Log application logic was unchanged.

## Verification results

The application suite passed with 820 tests and one optional workbook fixture skipped. Both isolated database checks and the production build passed. Administrator and Store Manager guide navigation, role restrictions, Leadership privacy and publishing, and POS authorization and retry behavior were covered by tests. The final v1.2 Administrator and Store Manager PDFs were rendered and checked for searchable text and internal links.
