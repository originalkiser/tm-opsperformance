import { compliancePeriodLabel, complianceStatusLabels, complianceTemplates, summarizeCompliance } from './checklistCompliance.js'

const navy = 'FF17344D'
const pale = 'FFE8F2F5'
const teal = 'FF087E83'
const white = 'FFFFFFFF'
const green = 'FFDDF2E4'
const yellow = 'FFFFEDB5'
const red = 'FFFCE3E3'
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } })
const ratio = (count, expected) => expected ? count / expected : 'N/A'
const periodText = ({ start, end }) => `${start} to ${end}`
const credited = cell => ['submitted', 'submitted_on_time'].includes(cell.displayStatus || cell.status)

function totals(rows, templates) {
  const { total, complete, incomplete, missing } = summarizeCompliance(rows)
  const counts = templates.map(({ key }) => rows.filter(row => row.cells.some(cell => cell.key === key && credited(cell))).length)
  return { total, complete, incomplete, missing, counts, percent: ratio(complete, total) }
}

function band(sheet, index, text, background, size = 11) {
  sheet.mergeCells(index, 1, index, sheet.columns.length)
  const cell = sheet.getCell(index, 1)
  cell.value = text
  cell.fill = fill(background)
  cell.font = { name: 'Carlito', bold: size > 11, size, color: { argb: background === navy ? white : navy } }
  cell.alignment = { vertical: 'middle', wrapText: true, indent: 1 }
  sheet.getRow(index).height = index === 1 ? 32 : 24
}

function writeRow(sheet, index, values, style = 'body') {
  const row = sheet.getRow(index)
  row.values = values
  const dark = style === 'header' || style === 'footer'
  row.height = style === 'header' ? 32 : 22
  row.eachCell(cell => {
    cell.font = { name: 'Carlito', size: 11, bold: style !== 'body', color: { argb: dark ? white : navy } }
    cell.fill = fill(dark ? navy : style === 'total' ? pale : index % 2 ? 'FFF4F8FA' : white)
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFD5DCE4' } } }
    cell.alignment = { horizontal: typeof cell.value === 'number' ? 'right' : cell.col === 1 ? 'left' : 'center', vertical: 'middle', wrapText: true }
  })
  return row
}

function layout(sheet, widths, frozenRows) {
  sheet.columns = widths.map(width => ({ width }))
  sheet.views = [{ state: 'frozen', ySplit: frozenRows, showGridLines: false }]
  sheet.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `1:${frozenRows}` }
}

function percentage(row, columns) {
  columns.forEach(column => { row.getCell(column).numFmt = '0.0%' })
}

function percentageScale(sheet, ref) {
  sheet.addConditionalFormatting({ ref, rules: [{
    type: 'colorScale', cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 0.5 }, { type: 'num', value: 1 }],
    color: [red, yellow, green].map(argb => ({ argb })),
  }] })
}

function locationSheet(workbook, entry, templates, labels, period, cadence) {
  const { site, rows, metrics, name } = entry
  const sheet = workbook.addWorksheet(name)
  const unit = cadence === 'daily' ? 'days' : 'weeks'
  const columnCount = templates.length + 4
  layout(sheet, [24, ...templates.map(() => 22), 20, 52, 16], 9)
  band(sheet, 1, `${site.site_code} · ${site.name}`, navy, 17)
  const effectivePeriod = rows.length ? periodText({ start: rows[0].period, end: rows.at(-1).end }) : 'No included periods'
  band(sheet, 2, `Report: ${period}   •   Included: ${effectivePeriod}`, pale)
  writeRow(sheet, 4, [`Expected ${unit}`, 'Fully compliant', 'Incomplete', 'Compliance', 'Missing checklists'], 'header')
  percentage(writeRow(sheet, 5, [metrics.total, metrics.complete, metrics.incomplete, metrics.percent, metrics.missing], 'total'), [4])
  band(sheet, 7, 'Green = completed   •   Yellow = in progress, late or partially complete   •   Red = missing', pale)
  writeRow(sheet, 9, [cadence === 'daily' ? 'Business date' : 'Reporting week', ...labels, 'Compliance status', 'Missed / unfinished checklists', 'Missing count'], 'header')
  rows.forEach((row, i) => {
    const missed = row.cells.filter(cell => !credited(cell))
    const status = compliancePeriodLabel(row)
    const detail = writeRow(sheet, i + 10, [
      cadence === 'daily' ? row.period : `${row.period} to ${row.end}`,
      ...row.cells.map(cell => complianceStatusLabels[cell.displayStatus || cell.status]),
      status, missed.map(cell => labels[templates.findIndex(t => t.key === cell.key)]).join(', ') || '—', row.missing.length,
    ])
    detail.height = 32
    row.cells.forEach((cell, j) => {
      detail.getCell(j + 2).fill = fill(credited(cell) ? green : cell.status === 'missing' ? red : yellow)
    })
    detail.getCell(columnCount - 2).fill = fill(row.score === 100 ? green : row.missing.length === row.cells.length ? red : yellow)
  })
  const end = rows.length + 10
  writeRow(sheet, end, ['Completed checklists', ...metrics.counts, metrics.complete, 'Fully compliant periods / missing checklists', metrics.missing], 'total')
  percentage(writeRow(sheet, end + 1, ['Completion %', ...metrics.counts.map(count => ratio(count, metrics.total)), metrics.percent], 'total'),
    Array.from({ length: templates.length + 1 }, (_, i) => i + 2))
}

export async function buildChecklistComplianceWorkbook({ rows, locations, cadence, range, excludedDates = [], market = '' }) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const templates = complianceTemplates[cadence]
  const labels = cadence === 'daily' ? templates.map(t => t.label) : ['Weekly Administrative', 'Weekly PM']
  const exclusions = new Set(cadence === 'daily' ? excludedDates : [])
  const entries = locations.map(site => {
    const included = rows.filter(row => row.site.id === site.id && row.score !== null && !exclusions.has(row.period))
      .sort((a, b) => a.period.localeCompare(b.period))
    return { site, rows: included, metrics: totals(included, templates) }
  }).sort((a, b) => (typeof b.metrics.percent === 'number' ? b.metrics.percent : -1)
    - (typeof a.metrics.percent === 'number' ? a.metrics.percent : -1)
    || a.site.site_code.localeCompare(b.site.site_code, undefined, { numeric: true }))
  const network = totals(entries.flatMap(entry => entry.rows), templates)
  const sheet = workbook.addWorksheet('Network Summary')
  const period = periodText(range)
  const title = cadence === 'daily' ? 'Daily' : 'Weekly'
  const unit = cadence === 'daily' ? 'days' : 'weeks'
  layout(sheet, [30, 14, 15, 16, 18, ...labels.map(() => 18), 19, ...labels.map(() => 18)], 7)
  band(sheet, 1, `${title} checklist compliance | Network summary`, navy, 17)
  band(sheet, 2, `${period}   •   TM Ops   •   ${market || 'All markets'}   •   ${entries.length} locations`, pale)
  band(sheet, 3, `Overall compliance: ${typeof network.percent === 'number' ? (network.percent * 100).toFixed(1) + '%' : 'N/A'}`, pale, 15)
  band(sheet, 4, `Excluded dates: ${[...exclusions].sort().join(', ') || 'None'}`, pale)
  sheet.getRow(4).height = Math.max(24, Math.ceil(exclusions.size / 23) * 21)
  band(sheet, 5, cadence === 'daily' ? 'Full compliance requires Opening, Mid-Day and Closing. Future dates are excluded.'
    : 'Full compliance requires both weekly checklists. Timed weeks require on-time submission; earlier weeks use completion only. Completion counts follow those same rules.', pale)
  writeRow(sheet, 7, ['Location', `Full ${unit}`, `Expected ${unit}`, 'Incomplete', 'Compliance', ...labels.map(label => `${label} completed`), 'Missing checklists', ...labels.map(label => `${label} %`)], 'header')
  const pctColumns = [5, ...labels.map((_, i) => 7 + labels.length + i)]
  const summaryRow = (index, name, m, style) => percentage(writeRow(sheet, index,
    [name, m.complete, m.total, m.incomplete, m.percent, ...m.counts, m.missing, ...m.counts.map(count => ratio(count, m.total))], style), pctColumns)
  const names = new Set([sheet.name.toLowerCase()])
  entries.forEach((entry, i) => {
    const label = `${entry.site.site_code} · ${entry.site.name}`
    const base = label.replace(/[\\/*?:\[\]]/g, '').replace(/^'+|'+$/g, '')
    let name = base.slice(0, 31).replace(/'+$/g, '')
    for (let n = 2; names.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`
      name = base.slice(0, 31 - suffix.length) + suffix
    }
    names.add(name.toLowerCase())
    summaryRow(i + 8, label, entry.metrics)
    locationSheet(workbook, { ...entry, name }, templates, labels, period, cadence)
  })
  const last = entries.length + 8
  summaryRow(last, 'Network totals', network, 'footer')
  if (entries.length) sheet.addConditionalFormatting({ ref: `E8:E${last - 1}`, rules: [{
    type: 'dataBar', cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 1 }], color: { argb: teal },
  }] })
  if (entries.length) sheet.addConditionalFormatting({
    ref: `${sheet.getColumn(6 + labels.length).letter}8:${sheet.getColumn(6 + labels.length).letter}${last - 1}`,
    rules: [{ type: 'cellIs', operator: 'greaterThan', formulae: [0], style: { fill: fill(red) } }],
  })
  pctColumns.slice(1).forEach(i => {
    const letter = sheet.getColumn(i).letter
    if (entries.length) percentageScale(sheet, `${letter}8:${letter}${last - 1}`)
  })
  return workbook
}

export async function downloadChecklistComplianceWorkbook(options) {
  const workbook = await buildChecklistComplianceWorkbook(options)
  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `TM Ops - ${options.cadence === 'daily' ? 'Daily' : 'Weekly'} Checklist Compliance - ${periodText(options.range)}.xlsx`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
