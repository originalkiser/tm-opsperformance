import test from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import { buildComplianceRows } from '../src/utils/checklistCompliance.js'
import { buildChecklistComplianceWorkbook } from '../src/utils/checklistComplianceWorkbook.js'

const range = { start: '2026-11-01', end: '2026-11-03' }
const locations = ['Plano', 'Allen', 'Fort Mohave'].map((name, i) => ({
  id: name, name, site_code: String(1500 + i), local_today: '2026-11-02',
}))
const submissions = ['opening', 'midday', 'closing'].map(template_key => ({
  status: 'submitted', template_key, location_id: 'Allen', period_date: '2026-11-01',
}))
submissions.push({ ...submissions[0], location_id: 'Plano', status: 'draft' })

test('Excel ranks selected locations, excludes holidays and future days, and preserves status detail', async () => {
  const rows = buildComplianceRows({ locations, submissions }, 'daily', range)
  const workbook = await buildChecklistComplianceWorkbook({
    rows, locations: locations.slice(0, 2), cadence: 'daily', range, excludedDates: ['2026-11-02'],
  })
  const readback = new ExcelJS.Workbook()
  await readback.xlsx.load(await workbook.xlsx.writeBuffer())
  assert.deepEqual(readback.worksheets.map(sheet => sheet.name), ['Network Summary', '1501 · Allen', '1500 · Plano'])
  const [summary, allen, plano] = readback.worksheets
  assert.equal(summary.getCell('A4').value, 'Excluded dates: 2026-11-02')
  assert.deepEqual(summary.getRow(10).values.slice(1), ['Network totals', 1, 2, 1, 0.5, 1, 1, 1, 2, 0.5, 0.5, 0.5])
  assert.equal(summary.views[0].ySplit, 7)
  assert.equal(allen.getCell('E10').value, 'Compliant')
  assert.equal(plano.getCell('B10').fill.fgColor.argb, 'FFFFEDB5')
  assert.equal(plano.getCell('C10').fill.fgColor.argb, 'FFFCE3E3')
  assert.equal(plano.getCell('F10').value, 'Opening, Mid-Day, Closing')
  assert.equal(plano.getCell('A11').value, 'Completed checklists')
})

test('weekly export uses existing score and identifies a late checklist without treating it as missing', async () => {
  const site = locations[0]
  const rows = [{ site, period: '2026-11-02', end: '2026-11-08', score: 0, late: ['Weekly PM'], missing: [], inProgress: [],
    cells: [{ key: 'weekly', status: 'submitted', displayStatus: 'submitted_on_time' },
      { key: 'weekly_pm', status: 'submitted', displayStatus: 'completed_late' }],
  }]
  const [summary, detail] = (await buildChecklistComplianceWorkbook({ rows, locations: [site], cadence: 'weekly', range })).worksheets
  assert.equal(summary.getCell('E8').value, 0)
  assert.equal(summary.getCell('H8').value, 0)
  assert.equal(detail.getCell('C10').value, 'Completed Late')
  assert.equal(detail.getCell('E10').value, 'Weekly PM')
})
