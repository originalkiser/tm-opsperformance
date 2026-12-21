import { dailyLogCounts, validCount, hasCount, membershipTiers, positiveCount, runningDailyCounts } from './dailyLogCounts.js'

export const toInt = (v) => Math.max(0, parseInt(v) || 0)
export const pct   = (num, den) => den > 0 ? (num / den * 100).toFixed(1) + '%' : ''
export const pctN  = (num, den) => den > 0 ? parseFloat((num / den * 100).toFixed(1)) : null
export const parsePct = (v) => parseFloat(v) || 0

export function sumReactivations(rows) {
  return rows.reduce((sum, row) => validCount(row.reactivations)
    ? (sum ?? 0) + Number(row.reactivations) : sum, null)
}

export function agg(rows) {
  const tw  = rows.reduce((s, r) => s + toInt(r.total_washes),    0)
  const mw  = rows.reduce((s, r) => s + toInt(r.member_washes),   0)
  const ms  = rows.reduce((s, r) => s + toInt(r.memberships_sold),0)
  const opp = rows.reduce((s, r) => s + toInt(r.opportunities),   0)
  const btr = rows.reduce((s, r) => s + toInt(r.better),          0)
  const bst = rows.reduce((s, r) => s + toInt(r.best),            0)
  const gr  = rows.reduce((s, r) => s + toInt(r.google_reviews),  0)
  const mix = [0, 0], conv = [0, 0]
  for (const row of rows) {
    if (row.checkpointConversion) {
      conv[0] += row.checkpointConversion[0]
      conv[1] += row.checkpointConversion[1]
    }
    if (row.checkpointPmix) {
      mix[0] += row.checkpointPmix[0]
      mix[1] += row.checkpointPmix[1]
    }
    const sourceSales = row.mtdOriginalSales ?? row.memberships_sold
    const sourceOpp = row.mtdOriginalOpportunities ?? row.opportunities
    if (!row.skipConversion && (!row.gsr || Number.isInteger(sourceSales) && Number.isInteger(sourceOpp))) {
      conv[0] += toInt(sourceSales)
      conv[1] += toInt(sourceOpp)
    }
    if (!row.skipPmix && (!row.gsr || Number.isInteger(sourceSales)
      && Number.isInteger(row.premium_sold) && row.unclassified_sold === 0)) {
      mix[0] += row.gsr ? row.premium_sold : toInt(row.better) + toInt(row.best)
      mix[1] += toInt(sourceSales)
    }
  }
  return {
    tw, mw, ms, opp, gr, btr, bst,
    p_mix:      pct(...mix),
    conversion: pct(...conv),
    pmixN:      pctN(...mix),
    convN:      pctN(...conv),
  }
}

// One row per (location, date) — latest time_slot with any data. A "split
// hour" (see logMath.js) can hold more than one row per time_slot, so ties
// break on split_index — the last split of the latest hour holds the day's
// true final cumulative totals.
export function toDayTotals(rows, locations = []) {
  const formulas = new Map(locations.map(location => [location.id, location.opportunities_formula ?? 'detailed']))
  const map = {}
  rows.forEach(r => {
    const key = `${r.location_id}::${r.log_date}`
    if (!map[key]) map[key] = []
    map[key].push(r)
  })
  return Object.values(map).map(dayRows => {
    const fields = [...dailyLogCounts, 'memberships_sold', 'opportunities']
    let latest, effective
    for (const [row, counts] of runningDailyCounts(dayRows, fields)) {
      if (!latest || fields.some(field => positiveCount(row[field]))) {
        latest = row
        effective = counts
      }
    }
    // Old report fixtures/rows without underlying tier fields may only carry
    // the stored derived totals. Normal Daily Logs use the cumulative inputs.
    const hasTiers = membershipTiers.every(field => dayRows.some(row => Object.hasOwn(row, field)))
    const hasWashes = dayRows.some(row => hasCount(row.total_washes) || hasCount(row.member_washes))
    const sales = hasTiers ? membershipTiers.reduce((total, field) => total + effective[field], 0) : effective.memberships_sold
    const formula = formulas.get(latest.location_id)
    return { ...latest, ...effective, memberships_sold: sales,
      opportunities: hasWashes && hasTiers && formula ? Math.max(0, effective.total_washes - effective.member_washes + (formula === 'simple' ? 0 : sales)) : effective.opportunities,
    }
  })
}

export const thCls = 'px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide cursor-pointer select-none hover:bg-tm-navy/80 dark:hover:bg-tm-dark-border/60 transition-colors whitespace-nowrap'
