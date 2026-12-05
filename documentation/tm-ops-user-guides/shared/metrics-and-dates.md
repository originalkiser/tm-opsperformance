# Metrics, calculations and reporting dates

[Contents](../README.md)

## Site Performance

| Metrics | Calculation and source |
|---|---|
| Total Washes, Member Washes, Memberships Sold | Completed financial reports use supported POS inputs for operating POS locations. Gaps remain visible. Dashboard current-day figures continue to use operational data. |
| Retail Washes, Conversion Opportunities | Retail Washes uses total vehicles less member redemptions on the same supported POS date. Opportunities and conversion require a supported POS definition. DRB opportunities, conversion and Retail P-Mix remain unavailable pending reconciliation. |
| Google Reviews (period), MTD Reviews Snapshot | The period column uses dated Daily Log entries. The separate MTD snapshot shows the latest stored Budget Tracker input and its supported date. |
| Conversion | Eligible memberships sold divided by opportunities. Use matching inputs and aggregate the numerator and denominator before dividing. Site-configured Daily Log opportunities are total washes minus member washes, with memberships sold added for the detailed formula. |
| Membership Sold P-Mix | Better and Best membership sales divided by eligible classified sales. POS denominator excludes Non-Tier and unresolved sold tier data can leave the ratio unavailable. |
| Retail P-Mix and Member Redeem P-Mix | Premium retail divided by eligible retail, and premium redeemed divided by eligible classified redemptions. Important distinctions include Non-Tier exclusions and unresolved classifications. |
| Total Revenue, Retail Revenue, Member Revenue | Use supported imported POS amounts. Provisional POS financial amounts do not automatically qualify as approved revenue. Budget Tracker supplements available total revenue using appropriate completed business dates and supported historical coverage. A source split is available only where supported. |
| RPC (Revenue Per Car) | Total Revenue divided by Total Washes. Each site must have matching revenue and wash date coverage. Network RPC divides summed matched revenue by summed washes. |
| Revenue Target and vs Target (%) | Read approved daily goals for selected site/business dates. Variance is (revenue − target) ÷ target when target and revenue coverage are adequate. |
| % of Monthly Revenue Goal and MTD Goal % | Budget pace against the monthly goal and against the elapsed-period plan respectively. Approved daily goals inform the elapsed plan where configured. |
| Google Rating | This is a dated Budget Tracker observation. The report does not add ratings across days or sites. |
| Total Members, Membership Growth, Expected Growth | Latest supported dated membership balance, growth against the approved opening baseline, and approved daily growth pace over elapsed calendar days. Membership balance snapshots are not summed across days. |
| Net Members | The latest supported MTD value per location with its own coverage date. Missing snapshots or losses are not zero. The provisional network subtotal combines available dated location values. |
| Top Seller | Available POS seller information, with source/coverage restrictions. |
| Score and Rank | Budget scoring uses all eligible sites. Weights are conversion 20, revenue 20, P-Mix 10, washes 10, revenue plan 15, growth 15 and rating 10. Competitive revenue and washes are allocated across qualifying sites. Target categories cap their points. Missing categories receive zero points in the displayed score with incomplete reporting flagged. Equal scores share a rank. |

**Source precedence.** Each usable daily value is attributed to one supported source. A correctly dated daily Budget Tracker value can fill an unavailable POS day. An eligible historical MTD balance describes a covered interval rather than another daily value and must not overlap already counted activity. Coverage labels distinguish imported, fallback, partial and absent data. Location/market scope and date range determine the displayed provisional totals.

## Team Performance and Daily Entry

- **TM Ops Sales** sums Basic, Good, Better and Best attributable sales. **POS Verified Sales** is a separate reconciliation measure, and **Difference** is TM Ops Sales minus POS Verified Sales. The POS count can be incomplete or have unresolved identities.
- Daily Log values are cumulative checkpoints. Employee reporting attributes the supported increase, with a preceding employee used for a missing name when supported within the same site-day. Missing or invalid attribution can leave a result provisional. Approved historical mappings resolve identities without rewriting the source row. Same names at different sites remain distinct.
- **Team Conversion** is sales / positive opportunities. **Team P-Mix** is (Better + Best) / sales, shown as zero for a supported zero-sale case. **Total Points** is TM Ops Sales + Conversion percentage points + P-Mix percentage points. Only reliable qualifying rows receive official rank. Ties share rank. Unsupported opportunity formulas, invalid counts or missing data can disqualify a row.
- **Monthly Rollup, Daily Trends, Day of Week, Daily Snapshot and Network Day View** reuse the dated Daily Log/performance summaries relevant to their date or scope. Snapshots and Network Day View are single-day views. A daily grid of running totals is not a series of amounts to add together.
- **Downtime** reports incidents, durations and resolution attributes for the selected scope. Incident date/time and type/scope come from the saved event.
- **Management audit score** is passed ÷ (passed + failed), excluding eligible N/A, text-only and inactive items. Drafts do not receive a submitted audit score.

## Date and deadline conventions

- POS import uses the reported workbook business date, which can differ from download/upload time. Date windows are inclusive, and history is filtered by overlap between declared report dates and the chosen coverage dates. Closures, zero-sale exceptions and unverified coverage are distinct.
- Budget Tracker morning entry date and completed business date are distinct. Morning reporting for December 1 can describe November 30 for revenue and month-close context. A December 1 business-day report needs activity dated to December 1, rather than the cumulative value within a morning row. The Site Performance MTD banner distinguishes entry date and data-through date.
- Monthly baseline is the approved opening membership count. The standard goal adds two members per calendar day unless an approved policy or target sets a different rate. Pending baselines depend on the required first-day source, and established baselines or approved overrides are preserved. December’s standard increase is 62.
- Checklist and Ownership Log business dates follow the location’s time zone. Checklist Compliance reports whole intersecting weekly periods when applicable. Before the December 8, 2026 cutover, use the earlier weekly cycle. From that date, the cycle is Tuesday through Monday. Earlier weekly completion can count toward Monday when it belongs to the applicable cycle.
- The Admin dashboard tracks actual Opening, Budget Tracker, Ownership Log, Mid-Day and Closing completion, plus Weekly Administrative and Weekly PM on Mondays. Counts are out of five or seven when all tasks apply. Disabled budget and ownership tasks reduce the applicable denominator, and confirmed closed sites are excluded. Budget and ownership morning completion is due by 10 a.m. site-local time. Checklist deadlines use saved operating and reporting rules. Pending means the deadline has not passed.

## Leadership reporting dates

Meeting accountability uses a Monday week key. Snapshot date windows reuse the POS-first Site Performance calculations and existing site-local completed business date. A market window stops at the earliest last completed business date across the selected locations. WTD starts on Monday, Last Week is the prior Monday through Sunday, and MTD follows the latest completed activity month. Checklist snapshots use existing daily and weekly eligibility and cycle rules. Coverage notes distinguish missing days from supported values. Weekend briefing targets are entered as commitments and are separate from existing Budget Tracker targets.
