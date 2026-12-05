# Downtime Impact and the collector handoff

The internal report uses authorized reads of site-local Daily Log checkpoints, recorded downtime and operating closures, and the latest supported daily POS reports. It does not change the downtime records, trigger Jotform or modify the existing Power BI feed. No collector changes are required to review the in-app report.

For the separate collector project, confirm the availability and definitions of these fields before adding a Power BI dataset:

| Grain | Fields or evidence |
|---|---|
| Downtime event | Stable event ID, location ID, site time zone, scope, started/ended UTC, and resolution status |
| Location and business day | Active hours and documented closure or abnormal-period flag |
| Hour ending at a checkpoint | Cumulative total washes, member washes, and membership opportunities; split order and missing checkpoint indicator |
| POS business day and revision | Retail revenue in cents, verified reporting status, total washes and member redemptions for volume reconciliation |
| Estimated event impact | Nullable retail visits, retail revenue, member visits affected, membership opportunities affected, and methodology version |

Confirm retail revenue meaning and eligible retail wash scope with the collector owner before exporting. Null means unavailable. Zero means supported zero activity or impact. Keep observed inputs and estimates separate and preserve the source revision. Include the baseline window and retained sample count if the collector prepares a reusable warehouse model. Do not feed these estimates into the current Jotform payload or Power BI connection without a separately reviewed change.

Study cancellations separately using available POS termination or verified membership-loss data by site and business date. Confirm definitions, late postings, migration and refund artifacts, and comparable sites or periods before interpreting a trend. A missed member visit does not establish canceled membership or lost recurring revenue. This PR makes no causal or historical cancellation finding.
