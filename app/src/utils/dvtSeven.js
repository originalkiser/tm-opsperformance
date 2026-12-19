import { siteHeaders } from './dvtLayout.js'

// C:CP follow the site tab's AR:EE block, including its unnamed gaps.
// Excel disambiguates repeated headings in this export with numeric suffixes.
const letters = i => (i > 26 ? String.fromCharCode(64 + Math.floor((i - 1) / 26)) : '') + String.fromCharCode(65 + (i - 1) % 26)
const labels = { A: 'Location', B: 'Date', S: 'Column1', CF: 'Column16', CK: 'Column17' }
const suffix = 'AX AY AZ BA BV BW BX BY BZ CA CB CC CD CE'.split(' ')
const ignore = new Set('A B O P S T U V CF CI CK'.split(' '))
const required = new Set('Q AD AE AF AG AH AI AJ AT AU AV AX AY AZ BA BC BD BE BF BI BW BX BY BZ'.split(' '))
export const sevenColumns = Array.from({ length: 94 }, (_, index) => {
  const col = letters(index + 1), target = letters(index + 42)
  const n = suffix.indexOf(col)
  const label = labels[col] ?? siteHeaders[target] + (n < 0 ? '' : n + 2)
  return { col, label, key: ignore.has(col) ? null : target }
})

export function sevenDayReader(capturedDate) {
  const rows = [], warnings = [], sites = new Map(), dates = new Set()
  const day = 86400000
  function visit(row, cells) {
    if (row !== rows.length + (header ? 2 : 1) || Object.keys(cells).some(c => !sevenColumns.some(x => x.col === c))) {
      throw new Error('Unexpected 7-day DVT row or column at row ' + row)
    }
    if (row === 1) {
      for (const { col, label } of sevenColumns) {
        if (cells[col]?.text.trim().replace(/\s+/g, ' ') !== label) throw new Error('Unexpected 7-day heading at ' + col)
      }
      header = true
      return
    }
    const code = /^(\d{4})-/.exec(cells.A?.text)?.[1]
    const serial = Number(cells.B?.text)
    if (!code || !Number.isInteger(serial) || serial < 36526 || serial > 73415) throw new Error('Invalid location or date at row ' + row)
    const date = new Date(Date.UTC(1899, 11, 30) + serial * day).toISOString().slice(0, 10)
    if (!sites.has(code)) sites.set(code, new Set())
    if (sites.get(code).has(date)) throw new Error('Duplicate site and date at row ' + row)
    sites.get(code).add(date)
    dates.add(date)
    const values = {}
    for (const { col, key } of sevenColumns) {
      if (!key) continue
      const cell = cells[col]
      if (!cell?.text) {
        if (required.has(col)) throw new Error('Missing saved value at ' + col + row + '. Refresh workbook links and save again.')
        continue
      }
      if (cell.type !== 'n' || !/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d{1,3})?$/.test(cell.text) || !Number.isFinite(+cell.text)) {
        throw new Error('Invalid saved number at ' + col + row)
      }
      values[key] = cell.text
    }
    const sum = keys => keys.split(' ').reduce((s,k) => s + Number(values[k] ?? 0), 0)
    if (sum('BW BX') !== +values.BY || Math.abs(sum('CI CJ') - values.CK) > 0.005) throw new Error('Wash or revenue totals disagree at row ' + row)
    const warn = reason => warnings.push(code + ' · ' + date + ' · ' + reason)
    if (sum('BR BS BT BU BV') !== +values.BW) warn('Retail tiers differ from total')
    if (sum('CM CN CO CP') !== +values.CR) warn('Sold tiers differ from total')
    if (sum('DK DL DM DN DO') !== +values.BX) warn('Redemption tiers differ from total')
    if (+values.BF && !values.CV) throw new Error('Missing conversion at BG' + row)
    if (+values.BF && Math.abs(values.CR / values.BF - values.CV) > 1e-7) warn('Published conversion differs from sales ÷ opportunities')
    if (!+values.BF && !values.CV) warn('No opportunities or published conversion')
    rows.push({ code, date, values })
  }
  let header = false
  function finish() {
    const sorted = [...dates].sort()
    if (!sites.size || dates.size !== 7 || rows.length !== sites.size * 7 ||
        Date.parse(sorted[6]) - Date.parse(sorted[0]) !== 6 * day || Date.parse(capturedDate) - Date.parse(sorted[6]) !== day) {
      throw new Error('Expected seven consecutive dates for every site ending the day before the workbook was saved (Eastern). Refresh the export or use Full DVT.')
    }
    return { rows, warnings, start: sorted[0], end: sorted[6], count: sites.size }
  }
  return { visit, finish }
}
