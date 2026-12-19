import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { buildBudgetReportRows, completedBudgetReportPeriod } from '../src/utils/budgetReportRows.js'
import { budgetMonthStart, shiftDate } from '../src/utils/budgetRevenue.js'
import { SCORE_LABELS, SCORE_WEIGHTS } from '../src/utils/budgetScoring.js'
import { budgetFallbackInputs } from '../src/utils/reportReads.js'
import { completedDvtRange, sitePerformanceDvtMetrics } from '../src/utils/dvtMetricAuthority.js'

const admin = { id: 'a', role: 'admin', is_active: true }
const gm = { id: 'g', role: 'store', location_id: 'South', is_active: true }
const eligible = ['North', 'South', 'West'].map(name => ({
  id: name, name, market: 'River', show_budget_tracking: true, timezone: 'America/Chicago',
}))
const sites = [...eligible, { id: 'excluded', show_budget_tracking: true, exclude_from_reporting: true }, { id: 'disabled' }]
const reportingDate = '2026-12-15'
const rows = buildBudgetReportRows({
  locations: sites, targets: [{ location_id: 'North', target_month: '2026-12-01', desired_rating: 5 }],
  entries: [{ location_id: 'North', entry_date: reportingDate, current_rating: 4.5 }],
  balances: [], dailyGoals: [],
}, reportingDate)

function ratings({ profile = admin, managerPreview, locations = sites, report = {}, document } = {}) {
  const reads = [], links = []
  const harness = locationHelpHarness('components/DashboardRatings', {
    document, budgetMonthStart, shiftDate, SCORE_WEIGHTS,
    useDisplayAuth: () => ({ profile, managerPreview }),
    completedBudgetReportPeriod: (range, pool) => completedBudgetReportPeriod(range, pool, new Date('2026-12-17T12:00:00Z')),
    useBudgetReport: (...args) => {
      reads.push(args)
      return { rows: [...rows].reverse(), reportingDate, ...report }
    },
    Link: ({ to, state, children }) => { links.push({ to, state }); return React.createElement('a', { href: to }, children) },
    BudgetScoreDetails: props => locationHelpHarness('components/BudgetScoreDetails', { SCORE_LABELS, SCORE_WEIGHTS }, props).render(),
  }, { locations, scoringLocations: sites })
  return { html: () => renderToStaticMarkup(harness.render()), reads, links, unmount: harness.unmount }
}

test('ratings use the full authorized pool for both roles, with GM reads explicitly restricted and original tied ranks preserved', () => {
  for (const profile of [admin, gm]) {
    const { html, reads, links } = ratings({ profile, locations: eligible.slice(1) })
    const result = html()
    assert.equal(reads.length, 1)
    assert.deepEqual(reads[0], [eligible, '2026-12-17', profile.role === 'store', true])
    assert.match(result, /Showing 2 of 3 ranked locations/)
    assert.doesNotMatch(result, /North|excluded|disabled/)
    assert.equal(result.match(/Official score: 0.0 \/ 100 · Rank: 2/g)?.length, 2)
    assert.match(result, /0 of 7 categories supported/)
    assert.match(result, /2026-12-14/)
    assert.deepEqual(links, [{ to: '/reports', state: {
      report: 'sites', dateRange: { preset: 'month_to_date', start: '2026-12-01', end: '2026-12-14' },
    } }])
  }
})

test('ratings reuse the sortable report and expandable scoring details, with rank ascending by default', () => {
  const result = ratings().html()
  assert.ok(result.indexOf('North') < result.indexOf('West'))
  assert.match(result, /data-column="rank" aria-sort="ascending"/)
  assert.match(result, /Reset Layout/)
  assert.match(result, /Resize Location/)
  assert.match(result, /Official score: 9.0 \/ 100 · Rank: 1/)
  assert.match(result, /<details class="report-cell-details">/)
  assert.match(result, /Google Rating: 9.00 \/ 10/)
})

test('no ratings data is requested in preview, for invalid accounts, or for empty selections', () => {
  for (const config of [{ managerPreview: true }, { profile: null }, { profile: { ...gm, is_active: false } },
    { profile: { ...admin, deleted_at: 'today' } }, { profile: { ...admin, role: 'unknown' } },
    { locations: [] }, { locations: sites.slice(3) }]) {
    const page = ratings(config)
    assert.doesNotMatch(page.html(), /<table/)
    assert.equal(page.reads.length, 0)
  }
})

test('a background tab defers the initial report until visible', () => {
  let show
  const document = { visibilityState: 'hidden',
    addEventListener: (_, listener) => { show = listener }, removeEventListener: () => { show = undefined } }
  const page = ratings({ document })
  assert.equal(page.html(), '')
  assert.deepEqual(page.reads, [])
  document.visibilityState = 'visible'
  show()
  assert.match(page.html(), /Month-to-date rankings/)
  assert.equal(page.reads.length, 1)
  assert.equal(show, undefined)
  page.unmount()
})

test('no stale scores are shown while loading, on failure, or without a completed period', () => {
  for (const [report, text] of [[{ loading: true }, /Loading rankings/], [{ error: 'failed' }, /Retry/],
    [{ reportingDate: null }, /No completed results/]]) {
    const result = ratings({ report }).html()
    assert.match(result, text)
    assert.doesNotMatch(result, /<table/)
  }
  assert.match(ratings({ report: { goalError: 'Goals unavailable' } }).html(), /role="alert">Goals unavailable/)
})

// Exercise the actual shared loader so the dashboard can't silently broaden
// the GM target query or enable legacy POS requests for an unpublished month.
async function loadBudget(authority, officialOnly) {
  const src = readFileSync(new URL('../src/hooks/useBudgetReport.js', import.meta.url), 'utf8').replace(/^import .*\n/gm, '')
  const mod = { exports: {} }, reads = []
  let state, effect
  const bindings = {
    useState: initial => [state ?? initial, value => { state = value }],
    useEffect: run => { effect = run }, useRef: current => ({ current }),
    budgetMonthStart, shiftDate, budgetFallbackInputs, buildBudgetReportRows, completedDvtRange, sitePerformanceDvtMetrics,
    supabase: { rpc: async name => { reads.push(name); return { data: [] } } },
    fetchRevenueEntries: async () => [], fetchStartingBalances: async () => [], fetchDailyRevenueGoals: async () => [],
    readSitePerformanceDvt: async () => { reads.push('DVT'); return authority },
    readPosMtd: async () => { reads.push('POS MTD'); return [] },
    readDailyPosMetrics: async () => { reads.push('POS daily'); return [] },
    watchBudgetReport: () => () => {},
  }
  new Function('module', 'exports', ...Object.keys(bindings), transformSync(src, { format: 'cjs' }).code)(mod, mod.exports, ...Object.values(bindings))
  const render = () => mod.exports.default(eligible, '2026-12-17', true, ...officialOnly === undefined ? [] : [officialOnly])
  render()
  const stop = effect()
  await new Promise(resolve => setImmediate(resolve))
  const report = render()
  stop()
  assert.equal(report.loading, false)
  assert.equal(report.error, '')
  return { reads, report }
}

test('official-only GM rankings use one DVT read, preserve its cutoff and never fall back to legacy sources', async () => {
  for (const authority of [{ enabled: false }, { enabled: true, completed_through: null },
    { enabled: true, completed_through: '2026-11-30', byId: new Map() }]) {
    const { reads, report } = await loadBudget(authority, true)
    assert.deepEqual(reads, ['site_performance_goals', 'DVT'])
    assert.equal(report.reportingDate, null)
    assert.deepEqual(report.rows, [])
  }
  const { reads, report } = await loadBudget({ enabled: true, completed_through: '2026-12-14', byId: new Map() }, true)
  assert.deepEqual(reads, ['site_performance_goals', 'DVT'])
  assert.equal(report.reportingDate, '2026-12-15')
  assert.equal(report.rows.length, eligible.length)
})

test('other reports using three arguments keep their legacy fallback when DVT is disabled', async () => {
  const { reads, report } = await loadBudget({ enabled: false })
  assert.deepEqual(reads, ['site_performance_goals', 'DVT', 'POS MTD', 'POS daily'])
  assert.equal(report.reportingDate, '2026-12-17')
  assert.equal(report.rows.length, eligible.length)
})
