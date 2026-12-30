import test from 'node:test'
import assert from 'node:assert/strict'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { leadershipAccountability } from '../src/leadership/meetingModel.js'
import { timingLabels } from '../src/leadership/areaManagerComplianceScoring.js'
import { areaRows } from '../src/utils/dashboardAreaCompliance.js'
import { loadManagerCompliance, managerCards, monthStart, quarterStart } from '../src/leadership/managerCompliance.js'

const date = '2026-12-16' // Wednesday; the week starts Sunday 2026-12-13.
const now = new Date('2026-12-16T18:00:00Z')
const timezone = 'America/Chicago'
const site = (id, market) => ({ id, name: 'Site ' + id, market })
const sites = [site('n1', 'North'), site('n2', 'North'), site('s1', 'South')]
const north = { id: 'as-north', account_id: 'super', name: 'Morgan', market: 'North', timezone, starts_on: '2026-01-01', ends_before: null }
const south = { id: 'as-south', account_id: 'am', name: 'Avery', market: 'South', timezone, starts_on: '2026-01-01', ends_before: null }
const meeting = (kind, reviewer_id, extra) => ({ kind, reviewer_id, status: 'complete', site_ids: [], recipients: [], can_open: true, ...extra })
const entries = [
  meeting('one_on_one', 'super', { location_id: 'n1', site_ids: ['n1'], recipients: [{ location_id: 'n1', acknowledged_at: 'x' }] }),
  meeting('one_on_one', 'super', { location_id: 'n2', site_ids: ['n2'], status: 'draft' }),
  meeting('monday', 'super', { market: 'North', site_ids: ['n1', 'n2'], recipients: [{ location_id: 'n1', acknowledged_at: null }] }),
  meeting('monday', 'super', { market: 'South', site_ids: ['s1'] }),
]
// Like production, the Super Admin has no site-level reviewer row.
const data = { sites, markets: ['North', 'South'], entries, assignments: [{ location_id: 's1', reviewer_id: 'am', name: 'Avery' }] }

function report(assignment, cadence, first_day, answers = {}, extra = {}) {
  const size = { daily: 7, weekly: 5, monthly: 2 }[cadence]
  return {
    id: assignment.id, account_id: assignment.account_id, name: assignment.name, market: assignment.market, timezone, cadence, first_day,
    questions: Array.from({ length: size }, (_, i) => ({ id: i + 1, text: cadence + ' ' + (i + 1) })),
    answers, review_id: Object.keys(answers).length ? 'review' : null, submitted_at: null, pending: true, as_of: now.toISOString(), timing: {}, ...extra,
  }
}
const saved = (count, status = 'complete') => Object.fromEntries(Array.from({ length: count }, (_, i) => [i + 1, { status, completed_at: 'x' }]))
const audit = (location_id, template_key, period_date, status, approval) =>
  ({ location_id, template_key, period_date, status, audit_approval: approval ? { status: approval } : null })
const compliance = {
  assignments: [north, south],
  daily: [report(north, 'daily', date, saved(6)), report(south, 'daily', date)],
  weekly: [report(north, 'weekly', '2026-12-13', saved(3)), report(south, 'weekly', '2026-12-13')],
  monthly: [report(north, 'monthly', '2026-12-01', saved(1)), report(south, 'monthly', '2026-12-01')],
  audits: [],
}
const build = (changes = {}, options = {}) => managerCards({ ...data, ...changes.data }, 'compliance' in changes ? changes.compliance : compliance, { date, today: date, now, ...options })
const card = (cards, id) => cards.find(item => item.id === id)

test('a Super Admin with a market assignment gets a card without any site-level reviewer row', () => {
  const cards = build()
  assert.deepEqual(cards.map(item => [item.name, item.market, item.sites.length]), [['Avery', 'South', 1], ['Morgan', 'North', 2]])
  const morgan = card(cards, north.id)
  assert.deepEqual([morgan.daily.completed, morgan.daily.expected], [6, 7])
  assert.deepEqual([morgan.monthly.completed, morgan.monthly.expected], [1, 2])
  // 5 checklist items + 2 GM 1:1s + Monday recap + Friday push. The draft 1:1 is not credited.
  assert.deepEqual([morgan.weekly.done, morgan.weekly.total], [3 + 1 + 1, 5 + 2 + 1 + 1])
  assert.deepEqual([morgan.acknowledged, morgan.recipients], [1, 2])
})

test('the daily total is the one Home shows for the same review', () => {
  const home = areaRows(compliance.daily, { id: 'super', reviewer: true })
  for (const row of home) {
    const { daily } = card(build(), row.assignmentId)
    assert.deepEqual([daily.completed, daily.expected, daily.status], [row.completed, row.expected, row.status])
  }
})

test('meeting credits add up to the page totals when each market is led by its own manager', () => {
  const own = entries.filter(entry => entry.market !== 'South')
  const totals = leadershipAccountability({ ...data, entries: own })
  const sum = label => build({ data: { entries: own } }).flatMap(item => item.weekly.parts)
    .filter(part => part.label === label).reduce((value, part) => [value[0] + part.done, value[1] + part.total], [0, 0])
  assert.deepEqual(sum('GM 1:1s'), [totals.oneOnOnes, sites.length])
  assert.deepEqual(sum('Monday Market Recap'), [totals.monday, data.markets.length])
  assert.deepEqual(sum('Friday Weekend Push'), [totals.friday, data.markets.length])
})

test('a meeting led by someone else is named but never credited to the assigned manager', () => {
  const recap = card(build(), south.id).weekly.parts.find(part => part.label === 'Monday Market Recap')
  assert.deepEqual([recap.done, recap.items[0].status], [0, 'Led by another reviewer'])
})

test('N/A items leave the total and an all-N/A checklist never reads as missing', () => {
  const answers = { ...saved(4), 5: { status: 'na', completed_at: 'x' } }
  const one = card(build({ compliance: { ...compliance, daily: [report(north, 'daily', date, answers)] } }), north.id)
  assert.deepEqual([one.daily.completed, one.daily.expected], [4, 6])
  const all = card(build({ compliance: { ...compliance, monthly: [report(north, 'monthly', '2026-12-01', saved(2, 'na'))] } }), north.id)
  assert.equal(all.monthly.expected, 0)
  assert.match(html(all), /All N\/A/)
})

test('signed weekday reviews skip weekends and unsigned drafts', () => {
  const signed = day => report(north, 'daily', day, Object.fromEntries(Array.from({ length: 7 }, (_, i) => [i + 1, { status: 'complete', timing_status: 'on_time' }])),
    { submitted_at: 'x', submission_timing: 'on_time', pending: false })
  const daily = [report(north, 'daily', '2026-12-12'), report(north, 'daily', '2026-12-13'), signed('2026-12-14'), signed('2026-12-15'), report(north, 'daily', date, saved(6))]
  assert.deepEqual(card(build({ compliance: { ...compliance, daily } }), north.id).signed, { done: 2, total: 3 })
})

test('today follows the market calendar while a past date is used as chosen', () => {
  const late = new Date('2026-12-17T03:00:00Z') // Still Wednesday evening in Chicago.
  assert.equal(card(build({}, { date: '2026-12-17', today: '2026-12-17', now: late }), north.id).day, date)
  assert.equal(card(build({}, { date: '2026-12-15' }), north.id).day, '2026-12-15')
})

test('ended and future assignments do not produce cards', () => {
  const assignments = [{ ...north, ends_before: date }, { ...south, starts_on: '2026-12-20' }]
  const cards = build({ compliance: { ...compliance, assignments } })
  assert.equal(card(cards, north.id), undefined)
  assert.equal(card(cards, south.id), undefined)
  // The site-level reviewer still shows meetings, never an invented checklist.
  assert.deepEqual(cards.map(item => [item.name, !!item.assigned, item.daily, item.weekly.total]), [['Avery', false, null, 3]])
})

test('site audits count approved and legacy submissions for the right month and quarter only', () => {
  const audits = [
    audit('n1', 'monthly_site_assessment', '2026-12-01', 'submitted', 'approved'),
    audit('n2', 'monthly_site_assessment', '2026-12-01', 'submitted', 'pending'),
    audit('n1', 'quarterly_safety_audit', '2026-10-01', 'submitted', null),
    audit('n2', 'quarterly_safety_audit', '2026-10-01', 'draft', null),
    audit('n2', 'quarterly_safety_audit', '2026-07-01', 'submitted', 'approved'),
  ]
  const [monthly, quarterly] = card(build({ compliance: { ...compliance, audits } }), north.id).audits
  assert.deepEqual([monthly.done, monthly.total, monthly.waiting], [1, 2, 1])
  assert.deepEqual([quarterly.done, quarterly.total, quarterly.period], [1, 2, '2026-10-01'])
  assert.deepEqual(quarterly.items.map(item => item.status), ['Approved', 'In progress'])
  assert.deepEqual([monthStart('2026-12-31'), ...['2026-01-31', '2026-06-30', '2026-07-01', '2026-12-31'].map(quarterStart)],
    ['2026-12-01', '2026-01-01', '2026-04-01', '2026-07-01', '2026-10-01'])
})

function client(calls, { fail, rows = compliance } = {}) {
  const query = result => {
    const chain = { select: () => chain, in: (...args) => { calls.push(args); return chain }, then: (done, stop) => Promise.resolve(result).then(done, stop) }
    return chain
  }
  return {
    async rpc(_, { payload }) {
      calls.push(payload)
      if (fail === payload.mode) return { error: { message: 'secret detail' } }
      return { data: payload.mode === 'directory' ? { assignments: rows.assignments } : rows[payload.cadence] }
    },
    from: () => query(fail === 'audits' ? { error: {} } : { data: [] }),
  }
}

test('an area manager reads only their own reviews and rejects anyone else’s', async () => {
  const calls = []
  const own = { assignments: [south], ...Object.fromEntries(['daily', 'weekly', 'monthly'].map(key => [key, compliance[key].filter(row => row.account_id === 'am')])) }
  await loadManagerCompliance(client(calls, { rows: own }), { id: 'am', reviewer: false, date, sites })
  const reports = calls.filter(call => call.mode === 'report')
  assert.deepEqual(reports.map(call => [call.cadence, call.account, call.from, call.through]), [
    ['daily', 'am', '2026-12-12', '2026-12-19'], ['weekly', 'am', '2026-12-13', '2026-12-13'], ['monthly', 'am', '2026-12-01', '2026-12-01'],
  ])
  await assert.rejects(loadManagerCompliance(client([]), { id: 'am', reviewer: false, date, sites }), /could not be verified/)
})

test('a failed audit read keeps manager progress, but a failed checklist read is an error', async () => {
  const options = { id: 'super', reviewer: true, date, sites }
  const result = await loadManagerCompliance(client([], { fail: 'audits' }), options)
  assert.equal(result.audits, null)
  assert.equal(result.daily.length, 2)
  for (const fail of ['directory', 'report']) {
    await assert.rejects(loadManagerCompliance(client([], { fail }), options), error => !/secret/.test(error.message))
  }
})

const Link = ({ to, state, children }) => React.createElement('a', { href: to, 'data-cadence': state.complianceCadence }, children)
const ui = props => ({
  Link, timingLabels, quarterStart, managerCards, reviewPath: '/review', reviewStatuses: { draft: 'Draft', pending: 'Pending' }, reviewStatusStyle: () => '',
  DashboardSiteCard: ({ name, children }) => React.createElement('article', null, name, children),
  DashboardSiteGrid: ({ children }) => React.createElement('div', null, children), supabase: {}, ...props,
})
function html(item, props = {}) {
  return renderToStaticMarkup(locationHelpHarness('leadership/ManagerComplianceCards', ui(), { card: item, date, verified: true, ...props }, 'ManagerCard').render())
}

test('a card shows each total and offers checklist links only to its owner or a reviewer', () => {
  const morgan = card(build(), north.id)
  const open = html(morgan, { canOpen: true, mine: true })
  for (const text of ['Morgan (you)', '>6/7<', '>5/9<', '>1/2<', 'GM 1:1s 1/2', 'Quarterly Safety Audit', 'Open my daily checklist']) assert.ok(open.includes(text), text)
  assert.deepEqual([...open.matchAll(/data-cadence="(\w+)"/g)].map(match => match[1]), ['daily', 'weekly', 'monthly'])
  assert.doesNotMatch(html(morgan), /<a /)
})

test('a failed checklist read is announced and never shown as a smaller complete total', async () => {
  let fail = true
  const props = { data, access: { id: 'super', reviewer: true, visible: true }, date, today: date, revision: 0, retry() {} }
  const h = locationHelpHarness('leadership/ManagerComplianceCards', ui({
    loadManagerCompliance: async () => { if (fail) throw Error('no'); return { ...compliance, audits: null } },
  }), props)
  assert.match(renderToStaticMarkup(h.render()), /Loading manager progress/)
  await h.flush()
  const failed = renderToStaticMarkup(h.render())
  assert.match(failed, /Unable to verify checklist progress/)
  assert.match(failed, /Weekly meetings/)
  assert.doesNotMatch(failed, /No market checklist is visible/)
  fail = false
  h.props({ ...props, revision: 1 })
  await h.flush()
  const loaded = renderToStaticMarkup(h.render())
  assert.match(loaded, /Site audit status is unavailable/)
  assert.match(loaded, /Morgan \(you\)/)
  h.unmount()
})
