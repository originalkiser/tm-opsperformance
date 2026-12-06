# DRB reporting authority

General Sales → ARM Plans Sold is the authoritative completed-day DRB site membership sales count. Site conversion uses the sales quantity and the opportunities from the same GSR. Sold P-Mix uses the GSR's classified sales mix. Military and Best Fam 10 are Best products. Use the current saved GSR revision for each site and business date. Missing or invalid GSR data remains unavailable or partial.

| Application path | Source and boundary |
| --- | --- |
| Reports → Site Performance and new Leadership snapshots | Saved GSR for completed DRB site metrics. Scope and date coverage apply to rollups, sorting and exports. Finalized snapshots retain their saved values. |
| Dashboard → MTD Performance | Narrow, role-scoped projection of completed GSR site counts. No cash, employee or transaction-level fields. |
| Import Center | Verified GSR zeros stay valid independent of attribution counts. The DRB membership export covers sales with an entered employee ID for attribution and potential commission eligibility. Sales without an ID still count in the GSR. Different counts alone never trigger reconciliation, a missing-report warning, or a reimport. Genuine conflicts with the attribution workbook’s own receipt remain separate. |
| Top Seller, Team Performance and employee exports | Membership transactions serve employee attribution. Existing stored credits and eligibility are retained. |
| Dashboard → Today's Performance, Daily Entry, Daily Trends, Day of Week and Monthly Rollup manual views | Operational Daily Log or Budget Tracking views retain their own definitions. They do not consume DRB membership export totals. |
| Budget Tracking, plan/score calculations and manager comparisons | Manual operational controls retain their existing calculations. Their figures have a separate purpose from official GSR site performance. |

The deployment migration adds the Dashboard read projection and sets the two product catalog entries to Best for future imports. It does not edit employee transactions, attribution, GSR history or finalized snapshots. Apply the reviewed migration before the frontend rollout.
