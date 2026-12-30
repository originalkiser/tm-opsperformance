import { completionColumns, complianceTimestamp, compliancePeriodLabel, complianceStatusLabels, complianceTemplates, checklistComplianceTotals } from './checklistCompliance.js'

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
const credited = cell => ['submitted', 'submitted_on_time', 'submitted_late'].includes(cell.displayStatus || cell.status)

function totals(rows, templates) {
  const values = checklistComplianceTotals(rows, templates)
  return { ...values, percent: values.percent ?? 'N/A' }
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

function locationSection(sheet, entry, templates, labels, period, cadence, offset, entryReport = false) {
  const { site, rows, metrics } = entry
  const unit = cadence === 'daily' ? 'days' : 'weeks'
  const item = entryReport ? 'entries' : 'checklists'
  const columnCount = templates.length + 4
  band(sheet, offset + 1, `${site.site_code} · ${site.name} | ${cadence === 'daily' ? 'Daily' : 'Weekly'}`, navy, 17)
  const effectivePeriod = rows.length ? periodText({ start: rows[0].period, end: rows.at(-1).end }) : 'No included periods'
  band(sheet, offset + 2, `Report: ${period}   •   Included: ${effectivePeriod}`, pale)
  writeRow(sheet, offset + 4, [`Expected ${unit}`, 'Fully compliant', 'Incomplete', 'Compliance', 'Missing ' + item], 'header')
  percentage(writeRow(sheet, offset + 5, [metrics.total, metrics.complete, metrics.incomplete, metrics.percent, metrics.missing], 'total'), [4])
  band(sheet, offset + 7, 'Green = completed   •   Yellow = in progress, late or partially complete   •   Red = missing', pale)
  writeRow(sheet, offset + 9, [cadence === 'daily' ? 'Business date' : 'Reporting week', ...labels, 'Compliance status', 'Missed / unfinished ' + item, 'Missing count', ...completionColumns(templates)], 'header')
  rows.forEach((row, i) => {
    const missed = row.cells.filter(cell => !credited(cell) && !cell.pending && cell.status !== 'not_applicable')
    const status = compliancePeriodLabel(row)
    const detail = writeRow(sheet, offset + i + 10, [
      cadence === 'daily' ? row.period : `${row.period} to ${row.end}`,
      ...row.cells.map(cell => complianceStatusLabels[cell.displayStatus || cell.status]),
      status, missed.map(cell => labels[templates.findIndex(t => t.key === cell.key)]).join(', ') || '—', row.missing.length,
      ...row.cells.map(cell => complianceTimestamp(cell, site.timezone) || null),
    ])
    detail.height = 32
    row.cells.forEach((cell, j) => {
      detail.getCell(j + 2).fill = fill(cell.displayStatus === 'submitted_late' ? yellow : credited(cell) ? green : cell.status === 'not_applicable' ? pale : cell.status === 'missing' && cell.displayStatus !== 'pending' ? red : yellow)
    })
    detail.getCell(columnCount - 2).fill = fill(row.score === 100 ? green : !row.pending && row.missing.length === row.cells.length ? red : yellow)
  })
  const end = offset + rows.length + 10
  writeRow(sheet, end, ['Completed ' + item, ...metrics.counts, metrics.complete, 'Fully compliant periods / missing ' + item, metrics.missing], 'total')
  percentage(writeRow(sheet, end + 1, ['Completion %', ...metrics.counts.map((count, i) => ratio(count, metrics.applicable?.[i] ?? metrics.total)), metrics.percent], 'total'),
    Array.from({ length: templates.length + 1 }, (_, i) => i + 2))
  return end + 2
}

export function reportEntries(rows, locations, templates, exclusions) {
  return locations.map(site => {
    const included = rows.filter(row => row.site.id === site.id && (row.score !== null || row.pending) && !exclusions.has(row.period))
      .sort((a, b) => a.period.localeCompare(b.period))
    return { site, rows: included, metrics: totals(included, templates) }
  }).sort((a, b) => (typeof b.metrics.percent === 'number' ? b.metrics.percent : -1)
    - (typeof a.metrics.percent === 'number' ? a.metrics.percent : -1)
    || a.site.site_code.localeCompare(b.site.site_code, undefined, { numeric: true }))
}

function networkSection(sheet, entries, cadence, range, market, exclusions, offset, entryTemplates) {
  const templates = entryTemplates || complianceTemplates[cadence]
  const item = entryTemplates ? 'entries' : 'checklists'
  const labels = cadence === 'daily' ? templates.map(t => t.label) : ['Weekly Administrative', 'Weekly PM']
  const network = totals(entries.flatMap(entry => entry.rows), templates)
  const period = periodText(range)
  const title = cadence === 'daily' ? 'Daily' : 'Weekly'
  const unit = cadence === 'daily' ? 'days' : 'weeks'
  band(sheet, offset + 1, `${entryTemplates ? 'Daily Entry compliance' : title + ' checklist compliance'} | Network summary`, navy, 17)
  band(sheet, offset + 2, `${period}   •   TM Ops   •   ${market || 'All markets'}   •   ${entries.length} locations`, pale)
  band(sheet, offset + 3, `Overall compliance: ${typeof network.percent === 'number' ? (network.percent * 100).toFixed(1) + '%' : 'N/A'}`, pale, 15)
  band(sheet, offset + 4, `Excluded dates: ${[...exclusions].sort().join(', ') || 'None'}`, pale)
  sheet.getRow(offset + 4).height = Math.max(24, Math.ceil(exclusions.size / 23) * 21)
  band(sheet, offset + 5, entryTemplates ? 'Full compliance requires all enabled entries. Pending days are excluded from totals.' : cadence === 'daily' ? 'Pending days are excluded. Late daily submissions count. Mid-Day is excused for a scheduled close before 3 PM.'
    : 'Weekly checklists must be on time under the deadline policy. A closed deadline excuses unfinished items. Pending and fully excused weeks are excluded.', pale)
  writeRow(sheet, offset + 7, ['Location', `Full ${unit}`, `Expected ${unit}`, 'Incomplete', 'Compliance', ...labels.map(label => `${label} completed`), 'Missing ' + item, ...labels.map(label => `${label} %`)], 'header')
  const pctColumns = [5, ...labels.map((_, i) => 7 + labels.length + i)]
  const summaryRow = (index, name, m, style) => percentage(writeRow(sheet, index,
    [name, m.complete, m.total, m.incomplete, m.percent, ...m.counts, m.missing, ...m.counts.map((count, i) => ratio(count, m.applicable?.[i] ?? m.total))], style), pctColumns)
  entries.forEach((entry, i) => summaryRow(offset + i + 8, `${entry.site.site_code} · ${entry.site.name}`, entry.metrics))
  const last = offset + entries.length + 8
  summaryRow(last, 'Network totals', network, 'footer')
  if (entries.length) sheet.addConditionalFormatting({ ref: `E${offset + 8}:E${last - 1}`, rules: [{
    type: 'dataBar', cfvo: [{ type: 'num', value: 0 }, { type: 'num', value: 1 }], color: { argb: teal },
  }] })
  if (entries.length) sheet.addConditionalFormatting({
    ref: `${sheet.getColumn(6 + labels.length).letter}${offset + 8}:${sheet.getColumn(6 + labels.length).letter}${last - 1}`,
    rules: [{ type: 'cellIs', operator: 'greaterThan', formulae: [0], style: { fill: fill(red) } }],
  })
  pctColumns.slice(1).forEach(i => {
    const letter = sheet.getColumn(i).letter
    if (entries.length) percentageScale(sheet, `${letter}${offset + 8}:${letter}${last - 1}`)
  })
  return last + 1
}

export async function buildChecklistComplianceWorkbook({ dailyRows, weeklyRows, locations, range, excludedDates = [], market = '', entryTemplates }) {
  const { default: ExcelJS } = await import('exceljs')
  const workbook = new ExcelJS.Workbook()
  const exclusions = new Set(excludedDates)
  const dailyTemplates = entryTemplates || complianceTemplates.daily
  const daily = reportEntries(dailyRows, locations, dailyTemplates, exclusions)
  const weekly = entryTemplates ? [] : reportEntries(weeklyRows, locations, complianceTemplates.weekly, new Set())
  const summary = workbook.addWorksheet('Network Summary')
  layout(summary, [30, 14, 15, 16, 18, 22, 22, 19, 19, 18, 18, 18], 7)
  const nextSection = networkSection(summary, daily, 'daily', range, market, exclusions, 0, entryTemplates)
  if (!entryTemplates) networkSection(summary, weekly, 'weekly', range, market, new Set(), nextSection)

  const names = new Set([summary.name.toLowerCase()])
  const period = periodText(range)
  const weeklyBySite = new Map(weekly.map(entry => [entry.site.id, entry]))
  for (const entry of daily) {
    const label = `${entry.site.site_code} · ${entry.site.name}`
    const base = label.replace(/[\\/*?:\[\]]/g, '').replace(/^'+|'+$/g, '')
    let name = base.slice(0, 31).replace(/'+$/g, '')
    for (let n = 2; names.has(name.toLowerCase()); n++) {
      const suffix = ` (${n})`
      name = base.slice(0, 31 - suffix.length) + suffix
    }
    names.add(name.toLowerCase())
    const sheet = workbook.addWorksheet(name)
    layout(sheet, entryTemplates ? [26, 24, 24, 22, 44, 16, 32, 32] : [26, 24, 24, 22, 44, 52, 16, 32, 32, 32], 9)
    const next = locationSection(sheet, entry, dailyTemplates, dailyTemplates.map(t => t.label), period, 'daily', 0, !!entryTemplates)
    if (!entryTemplates) locationSection(sheet, weeklyBySite.get(entry.site.id), complianceTemplates.weekly, ['Weekly Administrative', 'Weekly PM'], period, 'weekly', next)
  }
  return workbook
}

export async function downloadChecklistComplianceWorkbook(options) {
  const workbook = await buildChecklistComplianceWorkbook(options)
  const buffer = await workbook.xlsx.writeBuffer()
  const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `TM Ops - ${options.entryTemplates ? 'Daily Entry Compliance' : 'Checklist Compliance'} - ${periodText(options.range)}.xlsx`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
