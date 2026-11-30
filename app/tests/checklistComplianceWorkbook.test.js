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
    dailyRows: rows, weeklyRows: [], locations: locations.slice(0, 2), range, excludedDates: ['2026-11-02'],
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
  const weeklyRows = [{ site, period: '2026-11-02', end: '2026-11-08', score: 0, late: ['Weekly PM'], missing: [], inProgress: [],
    cells: [{ key: 'weekly', status: 'submitted', displayStatus: 'submitted_on_time' },
      { key: 'weekly_pm', status: 'submitted', displayStatus: 'completed_late' }],
  }]
  weeklyRows.push({ ...weeklyRows[0], period: '2026-11-09', end: '2026-11-15', score: null, pending: true, late: [],
    cells: [{ key: 'weekly', status: 'draft' }, { key: 'weekly_pm', status: 'missing' }], missing: ['Weekly PM'] })
  const [summary, detail] = (await buildChecklistComplianceWorkbook({
    dailyRows: [], weeklyRows, locations: [site], range, excludedDates: ['2026-11-02'],
  })).worksheets
  assert.equal(summary.getCell('E8').value, 'N/A')
  assert.equal(summary.getCell('E18').value, 0)
  assert.equal(summary.getCell('C18').value, 1)
  assert.equal(summary.getCell('H18').value, 0)
  assert.equal(detail.getCell('C22').value, 'Completed Late')
  assert.equal(detail.getCell('E22').value, 'Weekly PM')
  assert.equal(detail.getCell('D23').value, 'Pending')
})
