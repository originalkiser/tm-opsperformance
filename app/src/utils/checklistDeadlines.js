import { localChecklistDate } from './checklistRules.js'

const hours = { opening: 9, midday: 15, closing: 21 }
const clocks = new Map()

function clock(timeZone, seconds = false) {
  const key = timeZone + ':' + seconds
  if (!clocks.has(key)) clocks.set(key, new Intl.DateTimeFormat('en-US', {
    timeZone, hour: seconds ? '2-digit' : 'numeric', minute: '2-digit',
    ...(seconds ? { hourCycle: 'h23', second: '2-digit', year: 'numeric', month: '2-digit', day: '2-digit' } : {}),
  }))
  return clocks.get(key)
}

// A delayed opening moves only the Opening deadline. `openingDue` is the HH:MM
// site time supplied by the server, and is absent on a regular day.
function dueMinutes(key, openingDue) {
  if (key === 'opening' && /^([01]\d|2[0-3]):[0-5]\d$/.test(openingDue ?? '')) {
    return Number(openingDue.slice(0, 2)) * 60 + Number(openingDue.slice(3))
  }
  return hours[key] * 60
}

// Preview only. Mirrors configuration_private.opening_due, including its 9 PM limit.
export function delayedOpeningDue(opens, regular) {
  const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
  if (!opens || !regular || opens <= regular) return null
  const due = Math.min(hours.opening * 60 + minutes(opens) - minutes(regular), hours.closing * 60)
  return String(Math.floor(due / 60)).padStart(2, '0') + ':' + String(due % 60).padStart(2, '0')
}

export function dailyDueLabel(key, openingDue) {
  if (!hours[key]) return ''
  const due = dueMinutes(key, openingDue), hour = Math.floor(due / 60)
  return (hour % 12 || 12) + ':' + String(due % 60).padStart(2, '0') + ' ' + (hour < 12 ? 'AM' : 'PM')
}

// Compare site wall time on the assigned business date. Submission remains
// allowed after the deadline and edits never replace the original timestamp.
export function afterDailyDeadline(key, date, zone, value, openingDue) {
  if (!hours[key] || !zone || !value) return false
  const instant = new Date(value)
  if (!Number.isFinite(+instant)) return false
  const parts = clock(zone, true).formatToParts(instant)
  const part = name => parts.find(p => p.type === name).value
  const local = `${part('year')}-${part('month')}-${part('day')}`
  if (local !== date) return local > date
  const minute = Number(part('hour')) * 60 + Number(part('minute')), due = dueMinutes(key, openingDue)
  return minute > due || (minute === due && (Number(part('second')) > 0 || instant.getMilliseconds() > 0))
}

export function siteStamp(value, zone, today) {
  if (!value || !zone || !Number.isFinite(Date.parse(value))) return ''
  const instant = new Date(value)
  const date = localChecklistDate(zone, instant)
  return (date === today ? '' : date.slice(5).replace('-', '/') + ' · ') + clock(zone).format(instant)
}
