import { checklistComplianceTotals, complianceTemplates, buildComplianceRows } from '../utils/checklistCompliance.js'
import { dashboardDailyNet } from '../utils/dashboardNetMembers.js'
import { shiftDate } from '../utils/budgetRevenue.js'
import { posMetric } from '../utils/posPerformance.js'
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
  ['growth', 'Members Growth %', 'percent'],
  ['netDaily', 'Net New Daily Members', 'average'],
  ['conversion', 'Conversion Rate', 'percent'],
]

const sum = values => values.reduce((total, value) => total + value, 0)
const completeSum = values => values.length && values.every(Number.isFinite) ? sum(values) : null
const nonnegative = value => Number.isSafeInteger(value) && value >= 0
export const siteLabel = ({ site_code, name }) => {
  const site = site_code?.split('-')[0]
  return site ? `${site} - ${name}` : name
}

export function marketPerformanceRows(sites, range, logs, budgetRows) {
  const dates = []
  for (let day = range.start; day <= range.end; day = shiftDate(day, 1)) dates.push(day)
  const inputs = new Map(sites.map(site => {
    const budget = budgetRows.find(row => row.loc.id === site.location.id)
    const baseline = budget?.target?.starting_members
    const result = budget?.scoringResult
    const growth = result?.componentSources?.growth?.throughDate === range.end && baseline != null &&
      baseline !== '' && nonnegative(Number(baseline)) && Number.isFinite(result.growth)
      ? [result.growth, Number(baseline)] : null
    const exactMemberBalance = range.start <= range.end && site.membersThrough === range.end ? site.members : null
    const siteLogs = logs.filter(row => row.location_id === site.location.id)
    const daily = completeSum(dates.map(day => dashboardDailyNet(
      siteLogs.filter(row => row.log_date === day), site.location.opportunities_formula)))
    return [site.location.id, {
      growth, members: exactMemberBalance,
      netDaily: daily,
    }]
  }))
  function row(label, group, total = false) {
    const values = summarizeSitePerformance(group)
    const extras = group.map(site => inputs.get(site.location.id))
    const records = group.flatMap(site => site.records)
    const expected = sum(group.map(site => site.expected))
    const washes = records.map(record => [posMetric(record, 'redemptions'), posMetric(record, 'washes')])
    const validPairs = washes.filter(([member, all]) => nonnegative(member) && nonnegative(all) && member <= all)
    const matchedWashes = validPairs.length === expected && expected > 0
    const revenueComplete = values.coverage.retailRevenue.days === expected && values.coverage.memberRevenue.days === expected
    const totalNet = completeSum(extras.map(item => item.netDaily))
    const growthBaseline = completeSum(extras.map(item => item.growth?.[1]))
    const denominator = sum(validPairs.map(([, all]) => all))
    return {
      label, total,
      values: {
        ...Object.fromEntries(['retailRevenue', 'retailMix', 'memberRevenue', 'mw', 'redeemMix', 'p_mix',
          'target', 'comparison', 'tw', 'conversion'].map(key => [key, values[key]])),
        retailWashes: matchedWashes ? sum(validPairs.map(([member, all]) => all - member)) : null,
        penetration: denominator > 0 && matchedWashes
          ? sum(validPairs.map(([member]) => member)) / denominator : null,
        // Match the reference's combined retail and membership revenue only
        // when both verified components cover every site-day.
        washRevenue: revenueComplete && expected > 0 ? values.retailRevenue + values.memberRevenue : null,
        members: completeSum(extras.map(item => item.members)),
        growth: growthBaseline > 0 ? sum(extras.map(item => item.growth[0])) / growthBaseline : null,
        netDaily: totalNet != null && expected > 0 ? totalNet / expected : null,
      },
      partial: ['retailRevenue', 'retailMix', 'memberRevenue', 'mw', 'redeemMix', 'p_mix', 'target', 'tw', 'conversion']
        .filter(key => values[key] != null && values.coverage[key].days < expected),
    }
  }
  const ordered = [...sites].sort((a, b) => siteLabel(a.location).localeCompare(siteLabel(b.location), undefined, { numeric: true }))
  return [...ordered.map(site => row(siteLabel(site.location), [site])), row('Market subtotal', ordered, true)]
}

export function marketChecklistTables(data, locations, range) {
  const allowed = new Set(locations.map(location => location.id))
  const scoped = { ...data, locations: data.locations.filter(site => allowed.has(site.id)) }
  const covered = new Set(scoped.locations.map(location => location.id))
  const ordered = [...locations].sort((a, b) => siteLabel(a).localeCompare(siteLabel(b), undefined, { numeric: true }))
  return ['daily', 'weekly'].map(cadence => {
    const source = buildComplianceRows(scoped, cadence, range)
    const summarize = rows => checklistComplianceTotals(rows, complianceTemplates[cadence])
    return { cadence, range, pending: source.filter(row => row.pending).length,
      rows: [...ordered.map(location => ({
        label: siteLabel(location),
        values: covered.has(location.id) ? summarize(source.filter(row => row.site.id === location.id)) : null,
      })), { label: 'Market total', total: true, values: covered.size === allowed.size ? summarize(source) : null }],
    }
  })
}
