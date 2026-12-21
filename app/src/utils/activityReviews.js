const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')
const clean = value => value.trim().replace(/\s+/g, ' ')
const multiline = value => value.replace(/\r\n?/g, '\n').trim()

function reviewDate(cell) {
  if (cell.value instanceof Date) return cell.value.toISOString().slice(0, 10)
  const parts = /^([A-Za-z]{3}) (\d{1,2}), (\d{4})$/.exec(clean(cell.text))
  if (!parts) return null
  const [, month, day, year] = parts
  const iso = [year, String(months.indexOf(month) + 1).padStart(2, '0'), day.padStart(2, '0')].join('-')
  const parsed = new Date(iso + 'T00:00:00Z')
  return Number.isFinite(+parsed) && parsed.toISOString().startsWith(iso) ? iso : null
}

export function activityRows(workbook) {
  const feed = workbook.getWorksheet('Review Response Feed')
  const columns = ['Storeid', 'Address', 'Billing Id', 'Review Site', 'Rating', 'Reviewer', 'Review Date', 'Message', 'Public Response']
  if (!feed || columns.some((name, i) => clean(feed.getRow(9).getCell(i + 2).text) !== name))
    throw new Error('Choose an Activity Report with the original Review Response Feed columns.')
  const rows = []
  feed.eachRow((row, n) => {
    if (n <= 9) return
    const text = i => row.getCell(i).text
    const code = /^(\d{4})(?:\s*-\s*[^\d].*)?$/.exec(text(2).trim())?.[1]
    const date = reviewDate(row.getCell(8))
    const source = clean(text(5))
    const rating = Number(text(6))
    if (!code || !date || !source || !Number.isInteger(rating) || rating < 1 || rating > 5)
      throw new Error('Check the store, review date, platform and stars on feed row ' + n + '.')
    rows.push({ code, date, source, rating, reviewer: clean(text(7)), message: multiline(text(9)), response: multiline(text(10)) })
  })
  if (!rows.length || rows.length > 8000) throw new Error('Choose a report with 1–8,000 reviews.')
  return rows
}

export async function readActivity(file) {
  if (file.size > 20 * 1024 * 1024) throw new Error('Choose an Activity Report under 20 MB.')
  const { default: Excel } = await import('exceljs')
  const book = new Excel.Workbook()
  await book.xlsx.load(await file.arrayBuffer())
  return activityRows(book)
}
