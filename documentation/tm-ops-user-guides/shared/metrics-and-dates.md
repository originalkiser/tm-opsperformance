# Metrics, calculations and reporting dates

[Contents](../README.md)

## Opening an hourly log

1. In **Site Entry → Daily Entry**, check the site and date. A clean hourly log left open overnight advances to the new day using the site’s time zone. A sleeping computer checks again when you return.
2. If another date appears, leave its numbers intact. Select **Go to today**. If work is pending, wait for the save or resolve the warning first.
3. To correct an earlier entry, select its date and choose **Edit selected date**. Verify the location and date in the confirmation. Changes save to that date. Return to today after the correction saves.

After 15 minutes without interaction, automatic report and briefing inbox checks pause. Click, type or scroll to resume. Saving and the hourly date check continue independently.

## Site Performance

The active official DVT publication supplies completed site metrics. The report cuts off the selected period at the latest completed DVT business date. Site Performance shows coverage in **Source details**. Employee attribution, live operations, and configured targets use their established sources.

| Site Performance metric | Source and calculation |
| --- | --- |
| Total, retail and recurring revenue | DVT T, S and R, respectively. |
| Total, member and retail washes | DVT H, G and F, respectively. |
| Memberships sold, reactivations, cancellations and declines | DVT CR, CS, CT and CU, respectively. |
| Opportunities and conversion | DVT BF gives opportunities. Daily conversion uses CV. Period conversion divides CR sales by BF opportunities. |
| Sold, retail and member-redeem P-Mix | Better plus Best divided by the corresponding total. DVT CO+CP over CR, BU+BV over BW, and DN+DO over BX, respectively. |
| Active members and membership growth | DVT CX on the final completed date. Growth subtracts the prior-day opening balance. Daily growth divides the difference by the period length, and growth percentage divides by the opening balance. Growth requires both balances. |
| Revenue per car | Total DVT revenue divided by total DVT washes over matching dates. |
| Revenue Target and vs Target | Configured daily goals summed over the completed reporting dates. The comparison measures actual revenue above or below that cumulative target. |
| % of Monthly Revenue Goal and MTD Goal % | Actual revenue or elapsed daily goals, respectively, divided by the configured full-month goal. |
| Expected Growth, score and rank | Configured membership growth targets and existing weighted scoring over the eligible reporting sites. |
| Review count and rating | Published aggregate review counts by star. The review feed date follows its own schedule. |
| Top Seller | Employee-attributed POS sales. The DVT site totals lack employee-level attribution. |

| Metrics | Calculation and source |
|---|---|
| Total Washes, Member Washes, Memberships Sold | DRB completed site metrics use saved GSRs. ARM Plans Sold supplies membership sales. Other Budget-enabled sites use the Budget Tracking checkpoint or dated entries. |
| Retail Washes | Total Washes less Member Washes, using matching business dates. Detailed Conversion may further reduce its denominator for wash overrides. |
| Conversion | Memberships sold divided by positive opportunities. DRB site conversion uses the ARM Plans Sold numerator and total washes less member redemptions from the same GSR. Budget Tracker Simple Reporting subtracts member redemptions from total washes. Detailed Reporting also subtracts wash overrides. Daily, MTD and subtotal conversion use matched inputs. MTD divides total sales by total opportunities. |
| Membership Sold P-Mix | For completed DRB site reporting, divide GSR Better plus Best sales by total ARM Plans Sold, including Non-Tier sales. Military and Best Fam 10 count as Best. Budget Tracker divides Better plus Best by sales across all four tiers. Micrologic POS excludes Non-Tier sales from its denominator. POS P-Mix can be unavailable when classifications are unresolved. |
| Retail P-Mix and Member Redeem P-Mix | Premium retail divided by eligible retail, and premium redeemed divided by eligible classified redemptions. Important distinctions include Non-Tier exclusions and unresolved classifications. |
| Total Revenue, Retail Revenue, Member Revenue | For DRB and Micrologic, Total Revenue uses a supported financial checkpoint that fits the date range, then supported daily POS revenue outside that checkpoint, then Budget Tracker revenue for uncovered dates. Retail and Member Revenue come from supported POS detail and have separate coverage. |
| RPC (Revenue Per Car) | Total Revenue divided by Total Washes. Each site must have matching revenue and wash date coverage. Network RPC divides summed matched revenue by summed washes. |
| Revenue Target and vs Target (%) | Read approved daily goals for selected site/business dates. Variance is (revenue − target) ÷ target when target and revenue coverage are adequate. |
| % of Monthly Revenue Goal and MTD Goal % | Budget pace against the monthly goal and against the elapsed-period plan respectively. Approved daily goals inform the elapsed plan where configured. |
| Google Reviews and Rating | Dated Budget Tracker observations are preferred. Supported Daily Log Google Review counts can supply the applicable fallback. Rating is a dated observation, not an activity total. |
| Total Members, Membership Growth, Expected Growth | Latest supported dated membership balance, growth against the approved opening baseline, and approved daily growth pace over elapsed calendar days. Membership balance snapshots are not summed across days. |
| Net New Daily Members and Member Growth % | Subtract starting active memberships from the latest dated active membership balance in the selected range. Divide that change by calendar days through the balance date for daily growth, or by starting active memberships for percentage growth. Use the approved opening balance at month start when available and the prior business date balance otherwise. Missing balances leave both results blank. A zero starting balance leaves the percentage blank. Subtotals require balances through the same date for every included site. |
| Net Members | The latest supported MTD value per location with its own coverage date. Missing snapshots or losses are not zero. The provisional network subtotal combines available dated location values. |
| Top Seller | Available POS seller information, with source/coverage restrictions. |
| Score and Rank | Budget scoring uses all eligible sites. Weights are conversion 20, revenue 20, P-Mix 10, washes 10, revenue plan 15, growth 15 and rating 10. Competitive revenue and washes are allocated across qualifying sites. Target categories cap their points. Missing categories receive zero points in the displayed score with incomplete reporting flagged. Equal scores share a rank. |

**Source details.** Site Performance and Budget Tracking use the same completed business-date cutoff. An MTD checkpoint contributes once through its saved date. Coverage labels identify the source and highlight partial data.

## Team Performance and Daily Entry

- **DRB site sales and employee attribution.** ARM Plans Sold includes all site membership sales. The DRB membership export captures sales with an entered employee ID for attribution and potential commission eligibility. Its count can differ from the GSR without a missing transaction or import issue. Site sales, conversion, and sold P-Mix use GSR data. Sold P-Mix divides Better plus Best by total ARM Plans Sold. The count difference alone requires no reconciliation or reimport.

- **TM Ops Sales** sums Basic, Good, Better and Best attributable sales. **POS Verified Sales** is a separate reconciliation measure, and **Difference** is TM Ops Sales minus POS Verified Sales. The POS count can be incomplete or have unresolved identities.
- Daily Log times mark the end of the interval in site-local time for every date. A 9 AM cumulative reading minus the 8 AM reading gives 8–9 AM volume. Use zero at opening when the opening baseline is absent. Hourly charts include handoffs within the interval. The planner and downtime estimates skip incomplete hourly comparisons. The original recorded times and employee credits stay intact.
- Daily Log values are cumulative checkpoints. Employee reporting attributes the supported increase, with a preceding employee used for a missing name when supported within the same site-day. Missing or invalid attribution can leave a result provisional. Approved historical mappings resolve identities without rewriting the source row. Same names at different sites remain distinct.
- **Team Conversion** is sales / positive opportunities. **Team P-Mix** is (Better + Best) / sales, shown as zero for a supported zero-sale case. **Total Points** is TM Ops Sales + Conversion percentage points + P-Mix percentage points. Only reliable qualifying rows receive official rank. Ties share rank. Unsupported opportunity formulas, invalid counts or missing data can disqualify a row.
- **Monthly Rollup, Daily Trends, Day of Week, Daily Snapshot and Network Day View** reuse the dated Daily Log/performance summaries relevant to their date or scope. Snapshots and Network Day View are single-day views. A daily grid of running totals is not a series of amounts to add together.
- **Downtime** reports incidents, durations and resolution attributes for the selected scope. Incident date/time and type/scope come from the saved event.
- **Management audit score** is passed ÷ (passed + failed), excluding eligible N/A, text-only and inactive items. Drafts do not receive a submitted audit score.

## Date and deadline conventions

- POS import uses the reported workbook business date, which can differ from download/upload time. Date windows are inclusive, and history is filtered by overlap between declared report dates and the chosen coverage dates. Closures, zero-sale exceptions and unverified coverage are distinct.
- Budget Tracker morning entry date and completed business date are distinct. Morning reporting for December 1 can describe November 30 for revenue and month-close context. A December 1 business-day report needs activity dated to December 1, rather than the cumulative value within a morning row. The Site Performance MTD banner distinguishes entry date and data-through date.
- Monthly baseline is the approved opening membership count. The standard goal adds two members per calendar day unless an approved policy or target sets a different rate. Pending baselines depend on the required first-day source, and established baselines or approved overrides are preserved. December’s standard increase is 62.
- Checklist and Ownership Log business dates follow the location’s time zone. For LW, WTD and manual reporting weeks, Checklist Compliance counts the cycle due in the selected range. MTD includes intersecting cycles. Before the December 8, 2026 cutover, use the earlier weekly cycle. From that date, the cycle is Tuesday through Monday. Earlier weekly completion can count toward Monday when it belongs to the applicable cycle.
- The Admin dashboard tracks actual Opening, Budget Tracker, Ownership Log, Mid-Day and Closing completion, plus Weekly Administrative and Weekly PM on Mondays. Counts are out of five or seven when all tasks apply. Disabled budget and ownership tasks reduce the applicable denominator, and confirmed closed sites are excluded. Budget and ownership morning completion is due by 10 a.m. site-local time. Checklist deadlines use saved operating and reporting rules. Pending means the deadline has not passed.

## Leadership reporting dates

Reporting and meeting accountability use Sunday through Saturday. Sunday begins the new week. Weekly Administrative and PM checklists retain their Monday end-of-day deadline in local time. Monday market recaps use the previous Sunday through Saturday and MTD through that Saturday. Friday WTD starts Sunday. MTD starts on the first of the month. Both use completed Official DVT dates through Thursday.

In new Monday and Friday market tables, the **Net New / Day** subtotal averages each site’s daily change in active members. A zero counts. Filtering rows keeps the same subtotal. Published meetings keep their saved dates and values. For example, three locations with daily changes of +3, −1 and +2 average +1.33 members per site per day. TM Ops averages before rounding. If official opening or closing balances do not cover comparable dates across sites, the membership change subtotal is unavailable.

With Official DVT enabled, market Member Penetration divides summed member washes by summed total washes on matching dates. Blank premium counts count as zero when membership sales are confirmed zero. A published zero conversion with positive opportunities can confirm a blank sales count. Missing reports, invalid cells and undefined ratios remain unavailable.

For GM 1:1 meetings, Last Week is the prior Sunday through Saturday, and MTD follows the latest completed activity month. Checklist snapshots use existing daily and weekly eligibility and cycle rules. Coverage notes distinguish missing days from supported values. Weekend briefing targets are entered as commitments and are separate from existing Budget Tracker targets.


## Daily and MTD financial checkpoints

A completed DRB or Micrologic MTD workbook supplies supported site metrics from the first of the month through its printed cutoff. A newer workbook replaces the previous checkpoint for those sites. Compatible daily financial records after the cutoff extend the results, while any overlapping dates use the checkpoint. Daily receipts and employee attribution remain separate. Custom ranges that start after the first use dated inputs because a cumulative export has no daily breakdown.

An open business date or source evidence of a partial cutoff keeps the workbook provisional. Site Performance displays the latest in-range financials in its main table, with a through date and a Provisional label when applicable. The Dashboard shows provisional results separately. Official scores and ranks use completed periods. An unclassified membership item can make Sold P-Mix unavailable even when the site sales count is supported. Conversion and P-Mix use summed compatible inputs. Reports retain the existing separate sources for goals, member balances, reviews, ratings and employee performance.

Micrologic daily and MTD financial imports classify blank Unlimited Signup lines with a printed $40 unit price as Best. Beaches USA House Acct remains in the financial source and its redemptions count as member washes. Its signups do not enter membership sales, conversion, sold P-Mix, or employee credit. Its redemptions are Non-Tier for redemption P-Mix.

Validated imported POS financial data (DRB GSR and Micrologic financial reports) is the preferred source for comparable legacy metrics, including valid zeros. Use the newest compatible MTD checkpoint, then daily POS data for uncovered dates. Use manual Budget Tracker or Daily Log values only where the metric has no authoritative source for that interval. Keep provisional values out of completed-only scoring, preserve finalized snapshots, and never derive employee credit or daily breakdowns from a cumulative site report.
