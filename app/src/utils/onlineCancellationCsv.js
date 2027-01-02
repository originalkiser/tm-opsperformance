const columns = [
  'ticket_id', 'location_name', 'membership_start_date', 'cancellation_request_date',
  'days_as_member', 'cancellation_reason', 'member_comments',
]

// The report groups by the generated normalized_reason column in
// online_cancellation_requests. Keep this list and that column in step.
const reasons = new Map([
  ['usage', 'Usage'], ['moved', 'Moved'], ['cost', 'Cost'], ['service', 'Service'],
  ['service experience', 'Service'], ['service quality', 'Service'], ['service staff', 'Service'],
  ['other', 'Other'], ['no real reason', 'Other'],
])

export function csvRecords(text) {
  const records = []
  let row = [], value = '', quoted = false, closed = false
  const field = () => {
    row.push(value)
    value = ''
    closed = false
  }
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char !== '"') value += char
      else if (text[index + 1] === '"') {
        value += '"'
        index++
      } else {
        quoted = false
        closed = true
      }
    } else if (char === ',') {
      field()
    } else if (char === '\r' || char === '\n') {
      if (char === '\r' && text[index + 1] === '\n') index++
      field()
      if (row.length > 1 || row[0]) records.push(row)
      row = []
    } else if (char === '"' && !value && !closed) {
      quoted = true
    } else if (closed || char === '"') {
      throw new Error('Invalid CSV quoting.')
    } else {
      value += char
    }
  }
  if (quoted) throw new Error('Unclosed quoted CSV field.')
  if (row.length || value || closed) {
    field()
    records.push(row)
  }
  return records
}

function sourceDate(value) {
  // Exports use YYYY-MM-DD or M/D/YYYY. Excel shortens years to M/D/YY when it
  // saves a CSV; those are always 20YY.
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value)
  const match = iso ? [value, iso[2], iso[3], iso[1]] : /^(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})$/.exec(value)
  if (!match) return null
  const [, month, day, year] = match
  const date = [year.padStart(4, '20'), month.padStart(2, '0'), day.padStart(2, '0')].join('-')
  const parsed = new Date(date + 'T00:00:00Z')
  return Number.isFinite(+parsed) && parsed.toISOString().slice(0, 10) === date ? date : null
}

export function parseOnlineCancellationCsv(text) {
  if (text.length > 10_000_000 || text.includes('\0')) throw new Error('Invalid CSV size or contents.')
  const [header, ...records] = csvRecords(text.replace(/^\uFEFF/, ''))
  if (header?.length !== columns.length || new Set(header).size !== columns.length ||
      columns.some(column => !header.includes(column))) throw new Error('Unexpected cancellation CSV headers.')
  const tickets = new Set()
  return records.map((fields, index) => {
    const fail = reason => { throw new Error(`CSV record ${index + 2}: ${reason}.`) }
    if (fields.length !== columns.length) fail('unexpected column count')
    const get = key => fields[header.indexOf(key)]
    const ticket = get('ticket_id').trim()
    if (!/^\d{1,40}$/.test(ticket) || tickets.has(ticket)) fail('invalid or duplicate ticket ID')
    tickets.add(ticket)
    const site = /^(\d{4})(?!\d)/.exec(get('location_name').trim())?.[1]
    if (!site) fail('missing four-digit site code')
    const requested = sourceDate(get('cancellation_request_date').trim())
    const startText = get('membership_start_date').trim()
    const start = sourceDate(startText)
    const daysText = get('days_as_member').trim()
    const days = daysText === '' ? null : Number(daysText)
    if (!requested || (startText && !start) || (start && start > requested) ||
        (daysText && !/^\d{1,6}$/.test(daysText))) fail('invalid date or tenure')
    if (start && days !== null && (Date.parse(requested) - Date.parse(start)) / 86400000 !== days)
      fail('membership dates disagree with tenure')
    const original = get('cancellation_reason')
    const comments = get('member_comments')
    if (original.length > 500 || comments.length > 10000) fail('reason or comments exceed the supported length')
    return {
      ticket_id: ticket, site_code: site, membership_start_date: start,
      cancellation_request_date: requested, days_as_member: days,
      cancellation_reason: original, normalized_reason: reasons.get(original.trim().toLowerCase()) ?? null,
      member_comments: comments,
    }
  })
}
