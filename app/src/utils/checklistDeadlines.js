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

export function dailyDueLabel(key) {
  const hour = hours[key]
  return hour ? (hour % 12) + ':00 ' + (hour < 12 ? 'AM' : 'PM') : ''
}

// Compare site wall time on the assigned business date. Submission remains
// allowed after the deadline and edits never replace the original timestamp.
export function afterDailyDeadline(key, date, zone, value) {
  if (!hours[key] || !zone || !value) return false
  const instant = new Date(value)
  if (!Number.isFinite(+instant)) return false
  const parts = clock(zone, true).formatToParts(instant)
  const part = name => parts.find(p => p.type === name).value
  const local = `${part('year')}-${part('month')}-${part('day')}`
  if (local !== date) return local > date
  const hour = Number(part('hour')), minute = Number(part('minute')), second = Number(part('second'))
  return hour > hours[key] || (hour === hours[key] && (minute > 0 || second > 0 || instant.getMilliseconds() > 0))
}

export function siteStamp(value, zone, today) {
  if (!value || !zone || !Number.isFinite(Date.parse(value))) return ''
  const instant = new Date(value)
  const date = localChecklistDate(zone, instant)
  return (date === today ? '' : date.slice(5).replace('-', '/') + ' · ') + clock(zone).format(instant)
}
