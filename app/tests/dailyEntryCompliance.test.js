import test from 'node:test'
import assert from 'node:assert/strict'
import { ALL_DAILY_FIELDS } from '../src/utils/budgetDailyFields.js'
import { dailyEntryRows, dailyEntrySites, dailyEntryTemplates } from '../src/utils/dailyEntryCompliance.js'
import { complianceTimestamp, complianceCsv, compliancePeriodLabel } from '../src/utils/checklistCompliance.js'
import { buildChecklistComplianceWorkbook } from '../src/utils/checklistComplianceWorkbook.js'

const site = { id: 'a', site_code: '1501', name: 'North', timezone: 'America/New_York',
  local_today: '2026-12-06', show_budget_tracking: true, show_ownership_tools: true }
const range = { start: '2026-12-05', end: '2026-12-07' }
const budget = { ...Object.fromEntries(ALL_DAILY_FIELDS.map(({ key }) => [key, 0])),
  location_id: 'a', entry_date: '2026-12-05', updated_at: '2026-12-05T14:05:00Z' }
const data = { locations: [site], budget: [budget, { location_id: 'a', entry_date: '2026-12-06' }],
  ownership: [{ location_id: 'a', log_date: '2026-12-05', submitted_at: '2026-12-05T14:00:00Z' }],
  generated_at: '2026-12-06T14:59:00Z' }

test('only enabled morning entries count; dates and the deadline are site-local', () => {
  const [saved, pending] = dailyEntryRows(data, range)
  assert.equal(dailyEntryRows(data, range).length, 2)
  assert.equal(saved.score, 100)
  assert.equal(complianceTimestamp(saved.cells[0], site.timezone), 'Last saved Dec 5, 2026, 9:05:00 AM EST')
  assert.equal(complianceTimestamp(saved.cells[1], site.timezone), 'Dec 5, 2026, 9:00:00 AM EST')
  assert.equal(complianceTimestamp(pending.cells[0], site.timezone), '')
  assert.equal(pending.score, null)
  const overdue = dailyEntryRows({ ...data, generated_at: '2026-12-06T15:00:00Z' }, range)[1]
  assert.equal(compliancePeriodLabel(overdue), 'Overdue')
  assert.deepEqual(overdue.overdue, ['Budget Tracker', 'Ownership Log'])
  assert.deepEqual(overdue.missing, ['Ownership Log'])
  assert.deepEqual(overdue.inProgress, ['Budget Tracker'])
  const budgetOnly = { ...site, show_ownership_tools: false }
  const [single] = dailyEntryRows({ ...data, locations: [budgetOnly], ownership: [] }, range)
  assert.equal(single.score, 100)
  assert.equal(single.cells[1].status, 'not_applicable')
  assert.deepEqual(dailyEntrySites([site, { ...site, id: 'b' }], { role: 'store', location_id: 'a' }), [site])
  assert.deepEqual(dailyEntrySites([site], { role: 'admin' }, true, 'b'), [])
})

test('daily entry CSV and Excel show the two sources and preserve pending/excluded dates', async () => {
  const rows = dailyEntryRows(data, range)
  const csv = complianceCsv(rows, 'daily', data.generated_at, dailyEntryTemplates)
  assert.match(csv, /"Budget Tracker","Ownership Log"/)
  assert.doesNotMatch(csv, /Mid-Day|Historical pilot/)
  assert.match(csv, /"Last saved Dec 5, 2026, 9:05:00 AM EST","Dec 5, 2026, 9:00:00 AM EST"/)
  const workbook = await buildChecklistComplianceWorkbook({
    dailyRows: rows, locations: [site], range, entryTemplates: dailyEntryTemplates,
  })
  const [summary, detail] = workbook.worksheets
  assert.equal(detail.getCell('G10').value, 'Last saved Dec 5, 2026, 9:05:00 AM EST')
  assert.equal(detail.getCell('H10').value, 'Dec 5, 2026, 9:00:00 AM EST')
  assert.equal(detail.getCell('G11').value, null)
  assert.equal(workbook.worksheets.length, 2)
  assert.equal(summary.getCell('F7').value, 'Budget Tracker completed')
  assert.equal(summary.getCell('G7').value, 'Ownership Log completed')
  assert.equal(summary.getCell('C8').value, 1)
  const excluded = await buildChecklistComplianceWorkbook({
    dailyRows: rows, locations: [site], range, entryTemplates: dailyEntryTemplates, excludedDates: ['2026-12-05'],
  })
  assert.equal(excluded.getWorksheet('Network Summary').getCell('C8').value, 0)
})
