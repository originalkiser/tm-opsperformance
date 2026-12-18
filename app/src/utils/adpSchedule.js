import { addDays, days, sunday, breakLength } from './laborPlanner.js'

const key = value => String(value || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const display = name => name.includes(',') ? name.split(',').reverse().map(x => x.trim()).join(' ') : name
const invalid = message => { throw new Error(message) }
const format = 'Use the original one-page ADP Employee Schedules PDF with seven days and total hours.'
const dateISO = value => {
  const [month, day, year] = value.split('/')
  return [year, month.padStart(2, '0'), day.padStart(2, '0')].join('-')
}
const at = (hour, minute, ampm) => Number(hour) % 12 * 60 + Number(minute) + (ampm === 'PM' ? 720 : 0)
const time = '(0?[1-9]|1[0-2]):([0-5]\\d) (AM|PM)'
const range = new RegExp('^' + time + '\\s*[-–]\\s*' + time + '$')

// The ADP export emits cells in row order. Verify the physical row and column
// independently so a wrapped name or a reordered text stream cannot shift hours.
export function parseSchedule(items, location, week) {
  const cells = items.filter(i => i.str?.trim()).map(i => ({
    text: i.str.trim().replace(/\s+/g, ' '), x: i.transform[4] + i.width / 2, y: i.transform[5],
  }))
  const title = cells.shift()?.text.match(/^Employee Schedules from (\d{1,2}\/\d{1,2}\/\d{4}) to (\d{1,2}\/\d{1,2}\/\d{4})$/)
  if (!title || cells.shift()?.text !== 'Employee') invalid(format)
  const start = dateISO(title[1])
  if (start !== week || sunday(start) !== start || dateISO(title[2]) !== addDays(start, 6))
    invalid('Select the week of Sunday ' + start + ' and check the PDF date range.')
  const headers = cells.splice(0, 7)
  if (headers.length !== 7 || headers.some(({ text, x }, d) =>
    text !== days[d].slice(0, 3) + ' ' + addDays(start, d).slice(5).replace('-', '/') ||
    (d && x <= headers[d - 1].x))) invalid(format)
  const spacing = (headers[6].x - headers[0].x) / 6
  const column = x => {
    const day = Math.round((x - headers[0].x) / spacing)
    if (!headers[day] || Math.abs(headers[day].x - x) > spacing * .28) invalid(format)
    return day
  }
  // Some ADP PDFs emit a separate text item per name token. Join only
  // left-to-right tokens on the same baseline inside the employee column.
  const nameBoundary = headers[0].x - spacing / 2
  const totals = cells.splice(-7)
  const footer = cells.pop()
  const total = footer?.text.match(/^Total Hours:\s*(\d+\.\d\d)$/)
  if (!total || !Number.isFinite(Number(total[1])) || totals.length !== 7 ||
      totals.some((c, d) => column(c.x) !== d || !/^\d+\.\d\d$/.test(c.text) || !Number.isFinite(Number(c.text)))) invalid(format)
  for (let i = cells.length - 1; i > 0; i--) {
    const left = cells[i - 1], right = cells[i]
    if (left.x < right.x && right.x < nameBoundary && Math.abs(left.y - right.y) < 0.5) {
      left.text += ' ' + right.text
      cells.splice(i, 1)
    }
  }
  const rows = [], departments = new Set(), minutes = Array(7).fill(0)
  for (let i = 0; i < cells.length; i++) {
    let { text, x, y } = cells[i]
    const next = cells[i + 1]
    // A long surname can wrap before the comma in portrait exports.
    if (x < headers[0].x - spacing / 2 && !text.includes(',') && next &&
        next.x < headers[0].x - spacing / 2 && next.text.includes(',') &&
        y > next.y && y - next.y < spacing * .15) {
      text += ' ' + next.text
      y = (y + next.y) / 2
      i++
    }
    if (y <= footer.y || y >= headers[0].y) invalid(format)
    if (x < headers[0].x - spacing / 2) {
      if (text.includes(',')) {
        if (!/^[^,]+,\s*[^,]+$/.test(text) || (rows.length && y >= rows.at(-1).y)) invalid(format)
        rows.push({ name: text, y, slots: [] })
      } else {
        const prev = rows.at(-1)
        if (!prev || prev.slots.length || prev.y - y > 13 || prev.y <= y) invalid(format)
        prev.name += text
        prev.y = (prev.y + y) / 2
      }
      continue
    }
    const row = rows.at(-1)
    if (!row || Math.abs(row.y - y) > 7) invalid(format)
    const day = column(x)
    if (text.startsWith('D:')) {
      if (!row.slots.some(s => s.day === day)) invalid(format)
      departments.add(text.slice(2).trim())
      continue
    }
    if (text === 'Paid Time Off' || text === 'Sick') {
      const slot = row.slots.at(-1)
      if (!slot || slot.day !== day || slot.pto || !range.test(cells[i - 1]?.text)) invalid(format)
      slot.pto = true
      if (text === 'Sick') slot.sick = true
      continue
    }
    const match = text.match(range)
    if (!match || row.slots.some(s => s.day === day)) invalid(format)
    const begin = at(...match.slice(1, 4)), end = at(...match.slice(4))
    if (end <= begin) invalid('Check for overnight or invalid shifts.')
    row.slots.push({ day, start: begin, end })
    minutes[day] += end - begin
  }
  const names = [location.name, location.site_code].map(s => key(s).replace(/^\d{4}/, '')).filter(Boolean)
  const department = key([...departments][0])
  const code = key(location.site_code || location.name).match(/^\d{4}/)?.[0]
  if (departments.size && (departments.size !== 1 || (/^\d{4}/.test(department) && department.slice(0, 4) !== code) ||
      !names.includes(department.replace(/^\d{4}/, ''))))
    invalid('The ADP department must match the selected location. Check the site and export again.')
  const sum = minutes.reduce((a, b) => a + b, 0)
  const adpDaily = totals.map(c => c.text)
  const adpTotal = total[1]
  // A difference in hours can be reviewed. A missing day of shifts cannot.
  if (!sum || adpDaily.some((value, d) => !minutes[d] && Number(value) > 0))
    invalid('ADP shows hours without readable shifts. Check the schedule and export it again.')
  const totalsMismatch = (sum / 60).toFixed(2) !== adpTotal ||
    adpDaily.some((value, d) => (minutes[d] / 60).toFixed(2) !== value)
  const ptoMinutes = rows.flatMap(r => r.slots).reduce((m, s) => m + (s.pto ? s.end - s.start : 0), 0)
  if (ptoMinutes === sum) invalid('This PDF only contains leave. No working shifts to apply.')
  const sickMinutes = rows.flatMap(r => r.slots).reduce((m, s) => m + (s.sick ? s.end - s.start : 0), 0)
  return { week, minutes, sum, adpDaily, adpTotal, totalsMismatch, ptoMinutes, sickMinutes,
    needsSiteConfirmation: !departments.size, rows: rows.filter(r => r.slots.length).map(r => ({
    name: display(r.name), slots: r.slots,
  })) }
}

export function matchRoster(name, roster) {
  const matches = roster.filter(e => key(display(e.name)) === key(name))
  return matches.length === 1 ? matches[0].id : ''
}

export function suggestedPosition(id, policy, shifts) {
  if (!id || policy.trainees.includes(id) || policy.interim === id) return ''
  const assigned = Object.entries(policy.assigned || {}).find(([, value]) => value === id)
  if (assigned) return assigned[0]
  const previous = shifts.find(s => s.employeeId === id)?.role
  if (previous?.startsWith('CWA ')) return 'CWA'
  return previous && !policy.vacant.includes(previous) && !policy.assigned?.[previous] &&
    !(policy.interim && previous === 'GM') ? previous : ''
}

export function buildShifts(rows, roster, leadership) {
  const used = new Set(), positions = new Set()
  return rows.flatMap(({ slots, employeeId, role }, index) => {
    if (!employeeId || !roster.some(e => e.id === employeeId)) invalid('Match each scheduled employee to the active site roster.')
    if (used.has(employeeId)) invalid('Each employee can only be matched once.')
    used.add(employeeId)
    const working = slots.filter(s => !s.pto)
    if (!working.length) return []
    const interim = employeeId === leadership.interim
    const trainee = leadership.trainees?.includes(employeeId)
    if (!role && !interim && !trainee) invalid('Choose a position for each employee.')
    if (role === 'GM' && leadership.interim && !interim) invalid('An hourly interim GM is already assigned.')
    const position = interim ? 'GM' : trainee || role === 'CWA' ? 'CWA ' + (index + 1) : role
    if (positions.has(position)) invalid('Each leadership position needs a single employee.')
    positions.add(position)
    return working.map(slot => {
      const shift = { ...slot, employeeId, role: position, breakStart: null, adminStart: null }
      const length = slot.end - slot.start
      if (position === 'GM' && slot.day === 1 && length >= 210) shift.adminStart = slot.start
      if (interim || position !== 'GM') {
        const duration = breakLength({ ...shift, role: 'CWA' })
        const first = shift.adminStart == null ? slot.start : slot.start + 210
        if (slot.end - first >= duration) shift.breakStart = Math.max(first, slot.start + Math.floor((length - duration) / 30) * 15)
      }
      return shift
    })
  })
}

// Keep saved exceptions until explicitly removed or superseded by a regular assignment.
export function remainingExceptions(policy, assigned, removed = []) {
  const replaced = new Set([...Object.values(assigned), ...removed])
  return {
    interim: assigned.GM || replaced.has(policy.interim) ? '' : policy.interim || '',
    trainees: (policy.trainees || []).filter(id => id && !replaced.has(id)),
  }
}
