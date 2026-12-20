import JSZip from 'jszip'
import { SaxesParser } from 'saxes'
import { blankDvtMetric, siteHeaders } from './dvtLayout.js'
import { fingerprintReviewFeed } from './customerReviewFeed.js'

export const DVT_LAYOUT = 'dvt-2026-12-v1'
const supportTabs = ['DATA', 'Weekly Recap', 'Mid-Day Stats', 'Weekend Push', 'ReviewResponseFeed', 'Finance-Credit&Cash']
// Optional reporting-only worksheet; never used as an import data source.
const optionalSupportTabs = ['Last7Days']
const excluded = new Set('A B BD BE BI BJ BK DX'.split(' '))
const metricColumns = Object.keys(siteHeaders).filter(column => !excluded.has(column))
const numericPattern = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d{1,3})?$/
const normalize = value => String(value ?? '').trim().replace(/\s+/g, ' ')
const day = 86400000
function serialDate(value) {
  const serial = Number(value)
  return Number.isInteger(serial) && serial >= 36526 && serial <= 73415
    ? new Date(Date.UTC(1899, 11, 30) + serial * day).toISOString().slice(0, 10)
    : null
}
const monthEnd = value => new Date(Date.parse(value) + day).getUTCDate() === 1
const siteCode = name => /^([0-9]{4})-/.exec(name)?.[1]

async function readXml(zip, path, limit, configure) {
  const part = zip.file(path)
  if (!part) throw new Error('Missing workbook part ' + path)
  const parser = new SaxesParser()
  parser.on('doctype', () => { throw new Error('Unsupported workbook XML declaration') })
  configure(parser)
  await new Promise((resolve, reject) => {
    let size = 0, failed = false
    const stream = part.internalStream('string')
    function stop(error) {
      failed = true
      stream.pause()
      reject(error)
    }
    stream.on('data', chunk => {
      if (failed) return
      try {
        size += chunk.length
        if (size > limit) throw new Error('Workbook part exceeds the supported size')
        parser.write(chunk)
      } catch (error) { stop(error) }
    }).on('error', stop).on('end', () => {
      if (failed) return
      try { parser.close(); resolve() } catch (error) { reject(error) }
    }).resume()
  })
}

async function sheetRows(zip, path, strings, visit) {
  let row, cells, cell, mode
  await readXml(zip, path, 35_000_000, parser => {
    parser.on('opentag', ({ name, attributes }) => {
      const local = name.split(':').at(-1)
      if (local === 'row') {
        row = Number(attributes.r)
        cells = {}
      } else if (cells && local === 'c') {
        cell = { address: attributes.r, type: attributes.t ?? 'n', text: '', formula: false }
      } else if (cell && local === 'f') cell.formula = true
      else if (cell && (local === 'v' || (local === 't' && cell.type === 'inlineStr'))) {
        mode = local
        if (local === 'v') cell.hasValue = true
      }
    })
    parser.on('text', text => { if (mode && cell) cell.text += text })
    parser.on('closetag', ({ name }) => {
      const local = name.split(':').at(-1)
      if (local === mode) mode = null
      if (local === 'c' && cell) {
        const match = /^([A-Z]{1,3})([0-9]+)$/.exec(cell.address)
        if (!match || Number(match[2]) !== row || Object.hasOwn(cells, match[1])) throw new Error('Invalid or duplicate cell address')
        if (cell.type === 's' && cell.text !== '') {
          cell.text = strings[Number(cell.text)]
          if (cell.text == null) throw new Error('Invalid shared string reference')
        }
        if (cell.text !== '' || cell.formula || cell.type === 'e') cells[match[1]] = cell
        cell = null
      }
      if (local === 'row' && cells) { visit(row, cells); cells = null }
    })
  })
}

export async function readDvtSourceTime(buffer) {
  if (buffer.byteLength > 90_000_000) throw new Error('Choose a DVT .xlsx workbook under 90 MB')
  const zip = await JSZip.loadAsync(buffer)
  let modified = '', reading = false
  await readXml(zip, 'docProps/core.xml', 65_536, parser => {
    parser.on('opentag', ({ name }) => { if (name === 'dcterms:modified') reading = true })
    parser.on('text', value => { if (reading) modified += value })
    parser.on('closetag', ({ name }) => { if (name === 'dcterms:modified') reading = false })
  })
  const time = Date.parse(modified)
  if (!/^20\d{2}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(modified) || !Number.isFinite(time) || time > Date.now()) {
    throw new Error('Could not read a valid save timestamp from the workbook. Use Download in SharePoint to get a fresh copy.')
  }
  return new Date(time).toISOString()
}

export async function parseDvtWorkbook(buffer, capturedDate, approvedSites, progress = () => {}, mode = 'full') {
  if (!/^20\d{2}-\d{2}-\d{2}$/.test(capturedDate)) throw new Error('A valid published snapshot date is required')
  if (buffer.byteLength > 90_000_000) throw new Error('Choose a DVT .xlsx workbook under 90 MB')
  const digest = await crypto.subtle.digest('SHA-256', buffer)
  const sha256 = Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('')
  const zip = await JSZip.loadAsync(buffer)
  const tabs = new Map(), relationships = new Map(), strings = []
  await readXml(zip, 'xl/workbook.xml', 1_000_000, parser => parser.on('opentag', ({ name, attributes: a }) => {
    if (name === 'workbookPr' && ['1', 'true'].includes(a.date1904)) throw new Error('Unsupported Excel date system')
    if (name === 'sheet') {
      if (tabs.has(a.name) || (a.state && a.state !== 'visible')) throw new Error('Unexpected duplicate or hidden workbook tab')
      tabs.set(a.name, a['r:id'])
    }
  }))
  await readXml(zip, 'xl/_rels/workbook.xml.rels', 1_000_000, parser => parser.on('opentag', ({ name, attributes: a }) => {
    if (name === 'Relationship' && a.Type?.endsWith('/worksheet')) {
      const path = a.Target?.replace(/^\/?xl\//, '')
      if (a.TargetMode || !/^worksheets\/sheet[0-9]+\.xml$/.test(path)) throw new Error('Unexpected worksheet reference')
      relationships.set(a.Id, 'xl/' + path)
    }
  }))
  if (zip.file('xl/sharedStrings.xml')) {
    let inString = false, inText = false, value = ''
    await readXml(zip, 'xl/sharedStrings.xml', 15_000_000, parser => {
      parser.on('opentag', ({ name }) => {
        if (name === 'si') { inString = true; value = '' }
        if (inString && name === 't') inText = true
      })
      parser.on('text', text => { if (inText) value += text })
      parser.on('closetag', ({ name }) => {
        if (name === 't') inText = false
        if (name === 'si') { strings.push(value); inString = false }
      })
    })
  }
  const path = name => relationships.get(tabs.get(name))
  if (mode === 'seven-day') {
    if (tabs.size !== 1 || !tabs.has('Sheet1')) throw new Error('Choose the single-sheet 7-day export or select Full DVT.')
    const { sevenDayReader } = await import('./dvtSeven.js')
    const reader = sevenDayReader(capturedDate)
    await sheetRows(zip, path('Sheet1'), strings, reader.visit)
    return { sha256, ...reader.finish() }
  }
  const siteTabs = [...tabs.keys()].filter(siteCode)
  const unexpected = [...tabs.keys()].filter(name => !siteCode(name) && !supportTabs.includes(name) && !optionalSupportTabs.includes(name))
  const absent = supportTabs.filter(name => !tabs.has(name))
  if (unexpected.length || absent.length) throw new Error('Unexpected workbook tabs. Added: ' + (unexpected.join(', ') || 'none') + '; missing: ' + (absent.join(', ') || 'none'))
  const codes = new Set(siteTabs.map(siteCode))
  const missing = approvedSites?.filter(code => !codes.has(code)) ?? []
  const added = approvedSites ? [...codes].filter(code => !approvedSites.includes(code)) : []
  if (!siteTabs.length || missing.length || added.length || siteTabs.length !== codes.size) {
    throw new Error(`Unexpected DVT site roster. Missing: ${missing.join(', ') || 'none'}; new: ${added.join(', ') || 'none'}. Check for duplicate tabs or approve an acquisition before importing.`)
  }

  const roster = new Map()
  await sheetRows(zip, path('DATA'), strings, (row, cells) => {
    if (row === 1 && (cells.B?.text !== 'Site #' || cells.F?.text !== 'Take Over Date')) throw new Error('DATA roster columns changed')
    const code = cells.B?.text
    if (!/^\d{4}$/.test(code)) return
    const takeover = serialDate(cells.F?.text)
    if (roster.has(code) || !takeover || siteCode(cells.A?.text ?? '') !== code) throw new Error('Invalid or duplicate DATA site ' + code)
    roster.set(code, { takeover, provider: normalize(cells.E?.text), closed: normalize(cells.AK?.text).toLowerCase() === 'closed' })
  })
  if (roster.size !== codes.size || [...codes].some(code => !roster.has(code))) throw new Error('DATA roster does not match site tabs')

  const reviewDays = new Map()
  const individualReviews = []
  const reviewText = cell => (cell?.text || '').replace(/\r\n?/g, '\n').trim()
  await sheetRows(zip, path('ReviewResponseFeed'), strings, (row, cells) => {
    if (row === 9 && (cells.A?.text !== 'Store Number' || cells.B?.text !== 'Review Date' ||
      cells.H?.text !== 'Review Site' || cells.I?.text !== 'Rating' || cells.J?.text !== 'Reviewer' ||
      cells.L?.text !== 'Message' || cells.M?.text !== 'Public Response'))
      throw new Error('Unexpected review feed columns')
    if (row < 10 || !cells.B?.text) return
    const code = cells.A?.text
    const date = serialDate(Math.floor(Number(cells.B.text)))
    const stars = Number(cells.I?.text)
    if (!codes.has(code) || !date || date > capturedDate || !Number.isInteger(stars) || stars < 1 || stars > 5)
      throw new Error('Invalid store, review date, or rating in review feed row ' + row)
    individualReviews.push({
      code, date, source: normalize(cells.H?.text) || 'Unknown',
      reviewer: normalize(cells.J?.text), rating: stars,
      message: reviewText(cells.L), response: reviewText(cells.M),
    })
    const key = code + ':' + date
    const counts = reviewDays.get(key) ?? [0, 0, 0, 0, 0]
    counts[stars - 1]++
    reviewDays.set(key, counts)
  })
  const reviews = [...reviewDays].map(([key, counts]) => {
    const [code, date] = key.split(':')
    return { code, date, counts }
  })
  if (!reviews.length) throw new Error('The official workbook review feed has no rated records.')

  const sites = []
  for (const sheet of siteTabs) {
    const code = siteCode(sheet)
    const meta = roster.get(code)
    const periods = [], seen = new Set()
    let cutoff, header, firstDailyDate
    await sheetRows(zip, path(sheet), strings, (row, cells) => {
      if (row === 2) {
        cutoff = serialDate(cells.C?.text)
        if (cells.B?.text !== code || !cutoff || cutoff > capturedDate) throw new Error('Invalid site identity or reporting cutoff for ' + code)
      }
      if (row === 23) {
        header = Object.fromEntries(Object.entries(cells).filter(([, cell]) => cell.text).map(([col, cell]) => [col, normalize(cell.text)]))
        const invalid = Object.keys({ ...siteHeaders, ...header }).filter(col => header[col] !== siteHeaders[col] && !(['BJ','DU'].includes(col) && !header[col]))
        if (invalid.length) throw new Error('Metric layout changed at ' + sheet + ' row 23: ' + invalid.join(', '))
      }
      if (row < 24) return
      const date = serialDate(cells.A?.text)
      if (!date) return
      const grain = row <= 42 ? 'monthly' : 'daily'
      if (row === 43) firstDailyDate = date
      if (grain === 'monthly' && !monthEnd(date)) throw new Error('Invalid month-end date in ' + sheet)
      const key = grain + date
      if (seen.has(key)) throw new Error('Duplicate reporting date in ' + sheet + ': ' + date)
      seen.add(key)
      if (date > capturedDate) return
      const values = {}, invalid = []
      let observed = false
      for (const column of metricColumns) {
        const cell = cells[column]
        if (blankDvtMetric(cell)) continue
        if (cell.type === 'n' && numericPattern.test(cell.text) && Number.isFinite(Number(cell.text))) {
          values[column] = cell.text
          if ((Number(cell.text) !== 0 || !cell.formula) && column !== 'DW') observed = true
        } else invalid.push(column)
      }
      if (observed || Object.hasOwn(values, 'H') || Object.hasOwn(values, 'T')) {
        // Decide whether this period exists before filling blanks. A template
        // row or an absent optional column must not create reporting coverage.
        for (const column of metricColumns) {
          if (header?.[column] && blankDvtMetric(cells[column])) values[column] = '0'
        }
        periods.push({ grain, date, row, values, invalid, provisional: date > cutoff || date === capturedDate })
      }
    })
    if (!cutoff || !header || firstDailyDate !== '2022-08-01' || !periods.length) throw new Error('Unrecognized or empty site tab ' + sheet)
    const dailyDates = new Set(periods.filter(period => period.grain === 'daily').map(period => Date.parse(period.date)))
    for (const period of periods) {
      const time = Date.parse(period.date)
      if (period.grain === 'daily' && period.date < meta.takeover && monthEnd(period.date)
          && !dailyDates.has(time - day) && !dailyDates.has(time + day)) period.grain = 'unclassified'
    }
    sites.push({ code, sheet, ...meta, cutoff, periods })
    progress(sites.length, siteTabs.length)
  }
  return { sha256, layout: DVT_LAYOUT, sites, reviews, reviewFeed: await fingerprintReviewFeed(individualReviews) }
}
