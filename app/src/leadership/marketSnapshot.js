import { weeklyPeriodStart } from '../utils/checklistRules.js'
import { addChecklistDays, checklistComplianceTotals, complianceTemplates, buildComplianceRows } from '../utils/checklistCompliance.js'
import { dailyEntryRows, dailyEntryTemplates } from '../utils/dailyEntryCompliance.js'
import { summarizeOfficialPerformance, sitePerformanceDvtKeys } from '../utils/dvtMetricAuthority.js'
import { summarizeSitePerformance } from '../utils/sitePerformance.js'

export const marketColumns = [
  ['retailRevenue', 'Retail Revenue', 'money'],
  ['retailWashes', 'Retail Washes'],
  ['retailMix', 'Retail Premium %', 'percent'],
  ['memberRevenue', 'Member Revenue', 'money'],
  ['mw', 'Member Washes'],
  ['penetration', 'Member Penetration', 'percent'],
  ['redeemMix', 'Member Redeem Premium %', 'percent'],
  ['p_mix', 'Member Sold Premium %', 'percent'],
  ['washRevenue', 'Wash Revenue', 'money'],
  ['target', 'Plan', 'money'],
  ['comparison', 'vs Plan %', 'percent'],
  ['tw', 'Total Washes'],
  ['members', 'Active Members'],
  ['gr', 'Reviews'],
  ['rating', 'Review Rating', 'average'],
  ['growth', 'Members Growth %', 'percent'],
  ['netDaily', 'Net New Daily Members', 'average'],
  ['conversion', 'Conversion Rate', 'percent'],
]

const sum = values => values.reduce((total, value) => total + value, 0)
export const siteLabel = ({ site_code, name }) => {
  const site = site_code?.split('-')[0]
  const startsWithCode = name === site || name?.startsWith(site + '-') || name?.startsWith(site + ' ')
  return site && !startsWithCode ? `${site} - ${name}` : name
}

// Interpret blank sales only on confirmed zero-sale days. Keep the published
// workbook and other reports intact. A missing row or Excel error is not zero.
function marketSales(period) {
  if (period.grain !== 'daily' || period.provisional) return period
  const v = period.values
  if (['CR', 'CO', 'CP', 'CV', 'BF'].some(key => period.invalid?.includes(key))) return period
  const zero = key => typeof v[key] === 'string' && !!v[key].trim() && Number(v[key]) === 0
  if (['CO', 'CP', 'CV'].some(key => v[key] != null && !zero(key))) return period
  if (!zero('CR') && !(v.CR == null && zero('CV') && Number(v.BF) > 0)) return period
  return { ...period, values: { ...v, CR: '0', CO: '0', CP: '0',
    ...(Number(v.BF) > 0 ? { CV: '0' } : {}) } }
}

export function marketPerformanceRows(sites, range, authority) {
  const officialData = authority && { ...authority, byId: new Map([...authority.byId].map(([id, site]) =>
    [id, { ...site, periods: site.periods.map(marketSales) }])) }
  function row(label, group, total = false) {
    const report = summarizeSitePerformance(group, { partialMembership: true })
    const availableBalances = group.filter(site => site.members != null && site.membersThrough >= range.start && site.membersThrough <= range.end)
    const keys = { growth: 'memberGrowthPct', netDaily: 'netNewDaily', comparison: 'availablePlanComparison', washRevenue: 'revenue' }
    const values = Object.fromEntries(marketColumns.map(([key]) => [key, report[keys[key] ?? key] ?? null]))
    values.members = availableBalances.length ? sum(availableBalances.map(site => site.members)) : null
    const official = officialData && summarizeOfficialPerformance(officialData, group.map(site => site.location.id), range)
    const officialKeys = { ...sitePerformanceDvtKeys, retailWashes: 'opp', members: 'members',
      washRevenue: 'revenue', gr: 'gr', rating: 'rating', growth: 'memberGrowthPct', netDaily: 'netNewDaily' }
    if (official) {
      values.comparison = official.revenue.status === 'complete' && report.target > 0
        && report.coverage.target.days === official.revenue.expectedDays
        && report.coverage.target.expected === official.revenue.expectedDays && group.every(site => site.targetComplete)
        ? (official.revenue.value - report.target) / report.target : null
      for (const key of Object.keys(values)) {
        if (Object.hasOwn(officialKeys, key)) values[key] = official[officialKeys[key]].value
      }
    }
    return {
      label, total, values, ...(!total ? { siteId: group[0].location.id } : {}),
      // Official plan variance uses DVT revenue, so its marker must too.
      partial: Object.keys(values).filter(key => official && (key === 'comparison' || Object.hasOwn(officialKeys, key))
        ? official[officialKeys[key] ?? 'revenue'].status !== 'complete' : values[key] != null && (key === 'members'
        ? availableBalances.length < group.length || availableBalances.some(site => site.membersThrough < range.end)
        : report.coverage[keys[key] ?? key]?.days < report.coverage[keys[key] ?? key]?.expected)),
      provisional: !official && group.some(site => site.provisionalFinancial),
    }
  }
  const ordered = [...sites].sort((a, b) => siteLabel(a.location).localeCompare(siteLabel(b.location), undefined, { numeric: true }))
  const rows = ordered.map(site => row(siteLabel(site.location), [site]))
  const subtotal = row('Market subtotal', ordered, true)
  // The shared report sums unrounded daily rates. Keep its comparability guard
  // and count only contributing sites for partial, non-DVT membership data.
  const contributors = rows.filter(site => Number.isFinite(site.values.netDaily)).length
  const dailySum = subtotal.values.netDaily
  subtotal.values.netDaily = contributors && Number.isFinite(dailySum) ? dailySum / contributors : null
  return [...rows, { ...subtotal, netDailyBasis: 'per-site' }]
}

export function weeklyCoverage(table) {
  if (table.cadence !== 'weekly' || table.progress) return []
  const periods = new Map()
  for (const row of table.rows) {
    for (const detail of row.details ?? []) {
      if (!periods.has(detail.period)) periods.set(detail.period, {
        start: detail.period, end: detail.dueDate || detail.end, pending: [],
      })
      if (detail.score === null && table.pending) periods.get(detail.period).pending.push(row.label)
    }
  }
  return [...periods.values()].sort((a, b) => a.start.localeCompare(b.start))
}

function weeklyProgressTotals(rows) {
  const cells = rows.flatMap(row => row.cells).filter(cell => cell.status !== 'not_applicable')
  const submitted = cells.filter(cell => cell.status === 'submitted')
  const overdue = cells.filter(cell => cell.status !== 'submitted' && cell.displayStatus === 'overdue').length
  return {
    expected: cells.length,
    counts: complianceTemplates.weekly.map(({ key }) => submitted.filter(cell => cell.key === key).length),
    completed: submitted.length,
    pending: cells.length - submitted.length - overdue,
    overdue,
  }
}

export function marketChecklistTables(data, locations, range, entryData, cadences = ['daily', 'weekly'], weeklyMode) {
  const allowed = new Set(locations.map(location => location.id))
  const scoped = { ...data, locations: data.locations.filter(site => allowed.has(site.id)) }
  const covered = new Set(scoped.locations.map(location => location.id))
  const ordered = [...locations].sort((a, b) => siteLabel(a).localeCompare(siteLabel(b), undefined, { numeric: true }))
  const entryDays = new Map((entryData ? dailyEntryRows(entryData, range) : [])
    .map(row => [row.site.id + ':' + row.period, row.cells]))
  return cadences.map(cadence => {
    const allRows = buildComplianceRows(scoped, cadence, range)
    const period = cadence === 'weekly' && weeklyMode
      ? weeklyPeriodStart(range.end, data.weekly_cycle_start ?? null) : null
    const source = period ? allRows.filter(row => row.period === period) : allRows
    const progress = weeklyMode === 'progress' && !!period
    const summarize = progress ? weeklyProgressTotals : rows => checklistComplianceTotals(rows, complianceTemplates[cadence])
    const tableRange = progress ? {
      start: period, end: source.find(row => row.weeklyTiming)?.weeklyTiming.due_date || addChecklistDays(period, 6),
    } : range
    return { cadence, range: tableRange, ...(progress ? { progress: true } : {}), pending: source.filter(row => row.pending).length,
      rows: [...ordered.map(location => ({
        ...(entryData !== undefined ? { details: source.filter(row => row.site.id === location.id && (progress || row.score !== null || row.pending))
          .map(({ period, end, score, cells, weeklyTiming }) => ({
            period, end, score, ...(weeklyTiming ? { dueDate: weeklyTiming.due_date } : {}),
            cells: cadence === 'daily' ? [...cells, ...(entryDays.get(location.id + ':' + period) ?? dailyEntryTemplates.map(template => ({
              key: template.key, label: template.label, status: 'not_applicable',
            })))] : progress ? cells.map(cell => cell.status === 'missing' && cell.displayStatus !== 'overdue'
              ? { ...cell, displayStatus: 'pending' } : cell) : cells,
          })) } : {}),
        label: siteLabel(location),
        locationId: location.id,
        values: covered.has(location.id) ? summarize(source.filter(row => row.site.id === location.id)) : null,
      })), { label: 'Market total', total: true, values: covered.size === allowed.size ? summarize(source) : null }],
    }
  })
}
