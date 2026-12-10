# Branches and production deployments

- Fetch the latest `main` from the repository remote and create a dedicated feature branch from it before starting development.
- Before publishing, verify the checked-out branch name, its upstream, and the destination remote's push URL. If the branch tracks `main` or an unexpected branch, correct the tracking configuration before publishing.
- Push development commits only to the remote feature branch with the same name. Specify the remote and destination branch explicitly when pushing, then verify that the local branch tracks that remote feature branch. Never push development commits directly to `main` or force-push `main`.
- Open a pull request targeting `main`. Complete and record technical review of the exact PR head and obtain explicit user authorization before squash-merging through the existing GitHub deployment workflow. A separate GitHub approval is required only when GitHub enforces it. Respect repository protections and automatic approval decisions. If the merge is blocked, report the actual rule or error.
- Never request Cloudflare credentials, tokens, or account access.

## Living user documentation

For every TM Ops feature PR, update the affected Administrator and Store Manager source materials under `documentation/tm-ops-user-guides/` alongside the application code. Follow the [documentation and release standards](documentation/tm-ops-user-guides/release-standards.md).

## DRB reporting source of truth

- Use the saved General Sales Report for completed DRB site performance. General Sales → ARM Plans Sold is the authoritative site membership-sales quantity and the source for the conversion sales numerator and sold P-Mix. Military and Best Fam 10 are Best plans.
- Validated imported POS financial data (DRB GSR and Micrologic financial reports) is authoritative throughout TM Ops for every comparable metric it supplies, including valid zeros. Use the newest compatible MTD checkpoint, then daily POS data for uncovered dates. Use manual Budget Tracker or Daily Log values only where the metric has no authoritative source for that interval. Keep provisional values out of completed-only scoring, preserve finalized snapshots, and never derive employee credit or daily breakdowns from a cumulative site report.
- For completed DRB business dates, Simple Conversion divides ARM Plans Sold by total washes less member redemptions. Sold P-Mix divides Better plus Best by total ARM Plans Sold. Sum matched counts before dividing across dates and sites. Derive opportunities from the saved wash and redemption counts so old GSR revisions follow the same rule.
- Use DRB membership transaction exports only for employee attribution and potential commission eligibility. The export contains sales associated with an entered employee ID. Sales made without an employee ID still count in the GSR, so different counts are expected. A count difference alone must never generate a reconciliation warning, imply missing transactions or an incomplete import, or trigger a reimport. Never substitute the export count for site sales or use it to validate site performance.
- Keep live Daily Logs, manual Budget Tracker inputs and historical finalized snapshots distinct from official completed-day site figures. Preserve employee attribution and source history.


## Micrologic financial membership products

- In daily and MTD financial exports, classify an Unlimited Signup with a blank product and a printed unit price of exactly $40.00 as Best. Preserve the original label, unit price, amount, and quantity. Apply the rule only to that Micrologic section and use verified original workbook evidence for historical documents missing the price. Leave other blank prices and unknown products unresolved.
- Confirm omitted Micrologic wash and signup sections as zero only when independent report subtotals corroborate the quantities. Revenue Summary quantity is a cross-check and cannot substitute for total vehicle count. Match gross and net wash quantities using verified refunds. Treat Better Wash Unlimited Reactivation refunds as membership revenue adjustments and count mirrored rows once.
- Beaches USA House Acct is excluded from Micrologic signup sales, the conversion numerator, sold P-Mix, and employee sales or commissions. Its Unlimited Redemption activity remains in redemptions and member washes, and therefore reduces conversion opportunities. Classify it as Non-Tier for redemption P-Mix. Retain original source rows, financial revenue and employee attribution.

## Financial revenue source hierarchy

- Site Performance, Dashboard MTD and new Leadership snapshots share the POS-first revenue selector for DRB and Micrologic. Use supported POS financial checkpoints only when the entire covered interval fits the selected business dates. Fill uncovered dates with supported current daily POS revisions or daily financial receipts.
- Use saved Budget Tracker revenue only where supported POS coverage is unavailable. A saved Budget Tracker zero never supersedes valid POS revenue. A supported POS zero is a real observation. Only use a cumulative Budget Tracker balance when its interval does not overlap selected POS revenue. Never prorate checkpoints, invent daily values, or add overlapping totals.
- Dashboard MTD keeps its completed-business-date cutoff and existing reporting scope. Site Performance and new Leadership snapshots can show compatible provisional financials with the provisional status visible. Keep official scoring rules, Budget Tracker goals and membership balances, cash reconciliation, and finalized Leadership snapshots intact.

## Dashboard management accountability

Site Health and Checklist Compliance monitor managers' manual operational submissions. Site Entry records manual performance and Daily Entry displays that submitted activity. Use the manual submission timestamp, site operating schedule, applicable overdue thresholds, Budget Entry and Ownership Post completion to determine Site Health and Sites Need Attention. Keep missing submissions distinct from unavailable data. Official DVT is the independent source of authoritative site performance and financial reporting. DVT publication freshness and automated import coverage do not satisfy or replace a manager's manual submission requirement.

## Interactive report tables

Use Site Performance as the reference for every existing and new interactive tabular report. Reuse shared reporting components and the existing preference model wherever practical.

- Provide adjustable column widths with pointer and keyboard controls.
- Support ascending and descending sorting on applicable columns. Show the active sort direction and compare the underlying data type, including numeric, date and text values.
- Persist individual layout preferences and provide Reset Layout to restore the applicable company default or built-in layout.
- Keep controls and tables usable on laptop and mobile screens. Match established report styling, navigation and export behavior.
- Preserve calculations, filters, exports, company layouts, individual preferences, authorization and historical records when adopting the standard.

Static finalized meeting snapshots and printable documents are outside this requirement.
