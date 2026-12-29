# Manager Scorecard audit and release checks

Baseline e732466 includes #319, #320, #326 and #333. The public GitHub Pages bundle index-BEEHosLu.js contains the existing scorecard and the 4.8 target. On December 29 the connector listed only the development organization. The linked production project belongs to a different organization. The existing signed-in Supabase CLI had production reporting access. The server confirmed a read-only session. No change to credentials, grants or authentication was needed.

## Monthly calculation

Use site-local dates through yesterday, bounded by the selected month. Official DVT previews use completed published dates. Sealed history always wins. A missing input stays pending and blocks finalization. A verified empty denominator is N/A. Both remove weight from the preview. Divide total earned by included weight and scale to 100. Proportions are capped at 0 and 100 percent. No weights, bands or lateness policies changed.

| Measure | Points | Comparison and exception handling |
| --- | ---: | --- |
| Revenue | 5 | Official DVT revenue / complete daily Budget Tracker goals. Missing or nonpositive goal stays pending. POS-first financial displays may differ from official scoring. |
| Conversion | 10 | Site Performance Official DVT conversion / 10%. No opportunities gives N/A. |
| Sold P-Mix | 5 | Official Better and Best share / 60%. No sales gives N/A. |
| Growth | 10 | Official closing less opening membership balance / twice open days. Missing balance stays pending. |
| Hourly labor | 15 | Sum ADP Regular and Overtime by worked site for Saturdays in month, excluding oil and salary. Divide by sum of Sunday-month hourly budgets adjusted by holiday_budget for approved closures, shortened days and extra hours. Through 100, 102, 105 and 110 percent earn 15, 13, 10 and 5. Above earns zero. Missing imports or unusable budgets stay pending. Percentage-only sites have no comparable hourly target. Compare GM 1:1 without salary for the same weeks. |
| Daily | 10 | Checklist Compliance days with Opening, Mid-Day and Closing submitted / eligible open days. Late submissions count. Exclude pilot, pending days and excused Mid-Day. |
| Weekly | 5 | On-time Administrative and PM submissions / eligible checks by local Monday deadline. Preserve historical period IDs and Tuesday–Monday collection. Group deadlines into Sunday–Saturday weeks. Excused and pending checks carry no weight. A missing modern deadline stays pending. Compliance also reports whole-week pass rates, which differ when only one passes. |
| Appearance | 10 | Passed / Passed plus Failed on latest approved Monthly Site Assessment. Ignore working copies and inapplicable items. Missing assessment stays pending. Quarterly Safety Audit status is informational because no points were approved. |
| Administration | 5 | Daily Entry completed Budget Tracker and submitted Ownership Log / enabled open-day entries. Automated DVT coverage cannot satisfy this measure. |
| Google rating | 5 | Site Performance DVT review feed with existing activity overlay. Sum stars / count / 4.8. No reviews gives N/A. Missing coverage stays pending. |
| Google volume | 5 | Same feed / twice open days in covered dates. Verified zero earns zero. Partial dates only contribute to provisional live views. Closed months require coverage. |
| Follow-through | 5 | On-time / due finalized assignments in local time. Include published Friday tasks. Late and overdue miss credit. Reopen uses the original deadline. Excused, canceled, future and unassigned carry no weight. |
| Uptime | 5 | Union of eligible whole-site outages intersected with operating windows. Exclude weather, utility and planned outages. At 100, 99.5, 99, 98, 97 and 95 percent earn 5, 4.5, 4, 3, 2 and 1. Below earns zero. Disabled tracking is N/A. |
| Reporting | 5 | Timely downtime logs and zero-wash responses / eligible events. Allow 60 minutes, require overlapping logs for down or partial responses. No eligible events gives N/A. |

## Findings and verification

The old reader discarded all four shared reports on any rejection and required full calendar coverage to display reviews. The previous labor aggregate hid which weeks lacked payroll. Worked-site attribution and the shared adjusted budget already existed. GM action creation was hidden, the action query omitted Friday publications and the workspace had no shared progress history. The existing draft revision and meeting uniqueness constraints remain authoritative.

[Twenty synthetic cases](scorecard-synthetic.csv) compare the baseline and candidate readers for December 1–28. Each pair uses a fictional site, fixed payroll and audit inputs, and modeled action counts. Odd cases have review coverage through December 21. Every third case includes a missed Friday assignment. Every fourth uses a percentage budget. These are regression examples only. The SQL fixtures separately exercise the actual evidence functions and permissions.

Apply 20261230100000_meeting_accountability before 20261230101000_manager_evidence after authorization. The first adds private event history and assignment metadata and checks the installed writer before patching. Existing actions use the recorded reviewer as a proxy for the assigning leader and the meeting site or stored recipient location when available. Prior progress cannot be reconstructed. Evidence is an HTTPS link with access controlled by its host. No automatic conversion of free text. The second replaces live facts without rewriting published scores. No auth or SSO changes.

## Production preflight on December 29, 2026

Reconciled December 1–28 for all 20 reporting locations, each with one active store account. No December scores were sealed. The CLI read-only role has source SELECT access and lacks application RPC execution. Local runs used the baseline and PR readers, the December 29 DVT publication, site-specific review overlays, daily goals, open days, checklist timestamps, daily completion fields, worked-site payroll totals, approvals, action dates and aggregate downtime evidence. No sign-in was simulated in production. The private result files are separate from this repository.

Only review points changed. Eighteen sites had a shorter feed, two had complete coverage. December 5 payroll is absent for all sites. December 12, 19 and 26 are present, and worked departments match their sites. Keep hourly scores pending until an authorized payroll operator verifies and imports the missing week. Two sites use percentage budgets. No shared employee-week occurred in these imports. Fifteen locations lacked an approved monthly assessment. All results remain provisional.

Checked production column types, function signatures, existing grants, writer patch anchors, namespace collisions and action backfill coverage. The existing writer matched the local fixture, and the deployed scorecard and facts bodies matched the baseline. Both migrations ran together only in isolated PostgreSQL with synthetic accounts and production-shaped dependencies. The current action records all have a resolvable site. No current owner/site mismatches were found. The older workspace previously let a transferred GM see market tasks from the former location. The first migration now applies the same assignment-site check there as in Action Center. Regression checks cover both market meeting kinds, prior-site visibility and completion, and reopening with retained history.

The GitHub Actions workflow builds and publishes the client on main. It does not run these database migrations. Before release, recheck schema drift and verify the missing payroll and assessment evidence. After authorized installation, verify signed-in application parity without modifying finalized meetings. Keep production data and final meetings intact. Require explicit authorization before migration and squash merge. Verify GitHub Actions and the public app after release.
