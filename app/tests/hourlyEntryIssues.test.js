import assert from 'node:assert/strict'
import test from 'node:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { hourlyEntryIssues } from '../src/utils/hourlyEntryIssues.js'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const date = '2027-01-01', site = { id: 'a', opportunities_formula: 'detailed' }
const row = (time, values) => ({ location_id: 'a', log_date: date, time_slot: time + ':00', split_index: 0,
  total_washes: 0, member_washes: 0, basic: 0, good: 0, better: 0, best: 0, ...values })
const clean = [row('09:00', { total_washes: 10, member_washes: 6, good: 1 }), row('10:00', { total_washes: 20, member_washes: 12, good: 2 })]

test('a clean day has no issues, and a day without entries is not reported as clean', () => {
  assert.deepEqual(hourlyEntryIssues(clean, site, date), [])
  assert.equal(hourlyEntryIssues([], site, date), null)
  assert.equal(hourlyEntryIssues([row('08:00', { plans_lost_today: 2 })], site, date), null)
  assert.equal(hourlyEntryIssues(clean.map(r => ({ ...r, location_id: 'b' })), site, date), null)
  assert.equal(hourlyEntryIssues(clean, site, '2027-01-02'), null)
})

test('reports the Site Entry checks with the hour to review', () => {
  const [decrease] = hourlyEntryIssues([...clean, row('11:00', { total_washes: 25, member_washes: 14, good: 1 })], site, date)
  assert.equal(decrease.checkpoint, '11:00 AM')
  assert.match(decrease.message, /Good decreased: previous 2 at 10:00 AM → current 1/)
  const sale = [...clean, row('11:00', { total_washes: 21, member_washes: 13, good: 3, employee_name: 'Sam' })]
  assert.deepEqual(hourlyEntryIssues(sale, site, date), [])
  const [flagged] = hourlyEntryIssues(sale, { ...site, opportunities_formula: 'simple' }, date)
  assert.match(flagged.message, /Sales without opportunities \(Sam\)/)
})

test('the indicator separates loading, failed, missing, clean and flagged entries', () => {
  const html = rows => {
    const view = locationHelpHarness('leadership/AreaComplianceEvidence', { hourlyEntryIssues }, { rows, site, date }, 'HourlyEntryStatus')
    return renderToStaticMarkup(view.render())
  }
  assert.match(html(undefined), /Checking hourly entries/)
  assert.match(html(null), /could not be checked/)
  assert.match(html([]), /No hourly entries saved/)
  assert.match(html(clean), /No hourly entry errors found/)
  assert.match(html([...clean, row('11:00', { total_washes: 15, member_washes: 12, good: 2 })]), /⚠ \d hourly entry errors/)
})
