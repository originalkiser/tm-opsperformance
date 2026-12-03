# POS report coverage rollout

Install `20261204120000_pos_report_receipts.sql` before publishing the application in the approved consolidated release. The migration starts tracking on the next completed business date boundary at each location and creates empty receipt storage. Existing membership and commission activity stays in its existing tables. Import history retains the original save, retry, failure and supersession records.

## Historical evidence

The Import Center already uses existing GSR records, active commission intervals and exact DRB or Unlimited Detailed activity dates. This corrects flags on observed DRB dates such as the Mesquite and Allen regular-transaction cases without a data rewrite. A historical DRB file's batch range and site list provide context. To establish unobserved site-days, review site-specific evidence rather than expanding the batch range automatically.

If a future backfill is authorized:

1. Make a reviewed list of workbook SHA-256, existing batch ID, location, exact business date, source row count, and evidence for completeness. Include a zero only when an original export or other authoritative site-day source confirms it explicitly. Match any positive counts to saved observations for the exact site/day and investigate discrepancies.
2. Dry run and report exclusions, conflicts, and existing receipts. Have an authorized reviewer approve the list. Record only verified evidence against its original batch, with an audit artifact for the evidence and approval. Keep the operation idempotent by the existing location/date/batch key. Skip unknowns and preserve their Unverified status.
3. Treat the Dec 1–2 Plano omission as a source follow-up. The reviewed multi-site file contains no Plano rows, so it supplies no zero-day evidence. The Dunedin and Cape Girardeau Nov 28 commission originals can establish zero signup units if later accepted through the approved receipt flow. Their December download dates establish no December period.
4. Compare sales, employee credits and revision counts before and after any approved coverage-only backfill. Verify the Import Center by site/day against the reviewed evidence.

The migration includes no historical backfill. The guide changes were prepared against the held living-guide sources from PR #128. Carry the guide changes and control additions into the consolidated release, refresh the POS Reports screenshots using synthetic data, and regenerate both searchable guides.
