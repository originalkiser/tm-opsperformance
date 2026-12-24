import test from 'node:test'
import assert from 'node:assert/strict'
import { gmFocusRange, gmKpiRanges, gmKpiReadRange, gmKpiPeriod, gmKpiChange, formatGmKpi } from '../src/leadership/gmPerformance.js'
import { meetingRanges } from '../src/leadership/meetingModel.js'
import { shiftDate } from '../src/utils/budgetRevenue.js'

const site = { id: 'site', name: 'Synthetic site', timezone: 'America/Chicago' }
const ranges = gmKpiRanges(meetingRanges('one_on_one', '2026-12-15', [site], new Date('2026-12-15T18:00:00Z')))
const [lastRange, mtdRange, priorRange] = ranges
const source = '2026-12-15T15:00:00Z'
const published = {
  takeover: '2020-01-01', cutoff: '2026-12-14', completed_through: '2026-12-14',
  periods: Array.from({ length: 15 }, (_, index) => ({
    date: shiftDate('2026-11-29', index), grain: 'daily', provisional: false,
    values: { H: '100', F: '30', G: '70', BF: index < 7 ? '20' : '25', CR: index < 7 ? '2' : '5',
      CO: '1', CP: '1', BU: '10', BV: '10', BW: '30', T: '1000', CX: '900' },
  })),
}
const authority = { source_at: source, completed_through: published.completed_through, byId: new Map([[site.id, published]]) }
const goals = { targetComplete: true, targets: Array(7).fill(900), target: 6300 }
const last = gmKpiPeriod(lastRange, authority, site, goals)
const prior = gmKpiPeriod(priorRange, authority, site, goals)

test('GM weekly periods keep existing Sunday–Saturday and MTD dates across month/year boundaries', () => {
  assert.deepEqual(ranges, [
    { label: 'Last Week', start: '2026-12-06', end: '2026-12-12' },
    { label: 'MTD', start: '2026-12-01', end: '2026-12-14' },
    { label: 'Prior Week', start: '2026-11-29', end: '2026-12-05' },
  ])
  assert.deepEqual(gmKpiReadRange(ranges), { start: '2026-11-29', end: '2026-12-14' })
  const jan = gmKpiRanges(meetingRanges('one_on_one', '2027-01-04', [site], new Date('2027-01-04T18:00:00Z')))
  assert.deepEqual(jan[2], { label: 'Prior Week', start: '2026-12-20', end: '2026-12-26' })
  assert.equal(meetingRanges('monday', '2026-12-14', [site]).length, 2)
})

test('opportunities use BF, sales use CR, retail washes stay distinct and conversion is weighted', () => {
  const a = last.rows[0].values, b = prior.rows[0].values
  assert.deepEqual([a.tw, a.opp, a.opportunities, a.ms, a.conversion], [700, 210, 175, 35, 35 / 175])
  assert.deepEqual([b.opp, b.opportunities, b.ms, b.conversion], [210, 140, 14, 14 / 140])
  assert.equal(a.target, 6300)
  assert.equal(a.comparison, (7000 - 6300) / 6300)
  assert.deepEqual(gmKpiChange(last, prior, 'opportunities'), { text: '+35', direction: 1 })
  assert.deepEqual(gmKpiChange(last, prior, 'ms'), { text: '+21', direction: 1 })
  assert.deepEqual(gmKpiChange(last, prior, 'conversion', 'conversion'), { text: '+10.0 pp', direction: 1 })
  assert.deepEqual(gmKpiChange(prior, last, 'ms'), { text: '—', direction: 0 })
})

test('comparison preserves zero, formats currency and percentage point decreases, and suppresses incomplete/mixed coverage', () => {
  const withValue = (period, key, value, coverage = 'complete') => ({ ...period, rows: [{ ...period.rows[0],
    values: { ...period.rows[0].values, [key]: value }, coverage: { ...period.rows[0].coverage, [key]: coverage } }] })
  assert.equal(formatGmKpi(0), '0')
  assert.equal(formatGmKpi(null), '—')
  assert.equal(formatGmKpi(0, 'percent'), '0.0%')
  assert.deepEqual(gmKpiChange(withValue(last, 'ms', 0), prior, 'ms'), { text: '−14', direction: -1 })
  assert.deepEqual(gmKpiChange(withValue(last, 'conversion', .08), prior, 'conversion', 'conversion'), { text: '−2.0 pp', direction: -1 })
  assert.deepEqual(gmKpiChange(withValue(last, 'revenue', 7050.25), prior, 'revenue', 'money'), { text: '+$50.25', direction: 1 })
  assert.deepEqual(gmKpiChange(withValue(last, 'target', 6600), prior, 'target', 'money'), { text: '+$300.00', direction: 0 })
  for (const period of [withValue(last, 'ms', null, 'unavailable'), withValue(last, 'ms', 15, 'partial'),
    { ...last, end: '2026-12-11' }, { ...last, officialSourceAt: 'different' }, { ...last, rows: [] }]) {
    assert.deepEqual(gmKpiChange(period, prior, 'ms'), { text: '—', direction: 0 })
  }
  const gapSite = { ...published, periods: published.periods.map(period => period.date === '2026-12-10'
    ? { ...period, values: { ...period.values, BF: undefined } } : period) }
  const gap = gmKpiPeriod(lastRange, { ...authority, byId: new Map([[site.id, gapSite]]) }, site, goals)
  assert.equal(gap.rows[0].coverage.opportunities, 'partial')
  assert.equal(gap.rows[0].coverage.ms, 'complete')
  assert.equal(gmKpiChange(gap, prior, 'opportunities').text, '—')
  assert.equal(gmKpiChange(gap, prior, 'ms').text, '+21')
  const truncated = gmKpiPeriod(lastRange, { ...authority, completed_through: '2026-12-11' }, site, goals)
  assert.equal(truncated.end, '2026-12-11')
  assert.equal(gmKpiChange(truncated, prior, 'ms').text, '—')
})

test('GM focus uses Sunday weeks, calendar months and the completed-date cutoff', () => {
  const select = label => gmFocusRange(label,'2026-12-15',ranges)
  assert.equal(select('comparison'),null)
  assert.deepEqual(select('Last Week'),lastRange)
  assert.deepEqual(select('Prior Week'),priorRange)
  assert.deepEqual(select('MTD'),mtdRange)
  assert.deepEqual(select('WTD'),{label:'WTD',start:'2026-12-13',end:'2026-12-14'})
  assert.deepEqual(select('Last Month'),{label:'Last Month',start:'2026-11-01',end:'2026-11-30'})
  const date='2027-01-01'
  const jan=meetingRanges('one_on_one',date,[site],new Date('2027-01-01T18:00:00Z'))
  assert.deepEqual(gmFocusRange('MTD',date,jan),{label:'MTD',start:date,end:'2026-12-31'})
  assert.deepEqual(gmFocusRange('Last Month',date,jan),{label:'Last Month',start:'2026-12-01',end:'2026-12-31'})
  const sunday=meetingRanges('one_on_one','2026-12-20',[site],new Date('2026-12-20T18:00:00Z'))
  assert.deepEqual(gmFocusRange('WTD','2026-12-20',sunday),{label:'WTD',start:'2026-12-20',end:'2026-12-19'})
})
