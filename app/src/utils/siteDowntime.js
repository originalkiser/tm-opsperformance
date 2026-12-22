import { DEFAULT_TIMEZONE } from './operatingHours.js'

export const entireSite = event => !!event && (!event.scope || event.scope === 'Site')
export const activeSite = event => entireSite(event) && event.status === 'active' && !event.ended_at

// Each checkpoint closes the interval since the preceding checkpoint. A handoff divides the interval, and two
// sellers sharing a checkpoint share its downtime indicator.
export function downtimeBySlot(events, day, zone, slots, now = Date.now()) {
  const labels = new Map()
  if (!events.length) return labels
  let clock
  try {
    clock = new Intl.DateTimeFormat('sv-SE', { timeZone: zone || DEFAULT_TIMEZONE,
      year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
      second: '2-digit', fractionalSecondDigits: 3, hourCycle: 'h23' })
  } catch { return downtimeBySlot(events, day, DEFAULT_TIMEZONE, slots, now) }
  const local = ms => {
    const p = Object.fromEntries(clock.formatToParts(ms).map(({ type, value }) => [type, value]))
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}.${p.fractionalSecond}`
  }
  const label = value => {
    const h = Number(value.slice(11, 13))
    return (h % 12 || 12) + value.slice(13, 16) + (h < 12 ? ' AM' : ' PM')
  }
  const ranges = []
  for (const event of events) {
    if (!entireSite(event)) continue
    const live = activeSite(event)
    if (!live && event.status !== 'resolved') continue
    const start = Date.parse(event.started_at)
    const end = live ? now : Date.parse(event.ended_at)
    if (!(start < end)) continue
    const from = local(start), to = local(end)
    if (from.slice(0, 10) > day || to.slice(0, 10) < day) continue
    const left = from.slice(0, 10) < day ? 'Midnight' : label(from)
    const right = to.slice(0, 10) > day ? 'midnight' : live ? 'now' : label(to)
    ranges.push({ from, to, text: left + ' – ' + right })
  }
  const ordered = [...new Set(slots)].sort()
  ordered.forEach((slot, index) => {
    const hour = Number(slot.slice(0, 2))
    const floor = String(hour - (slot.slice(3, 5) === '00' ? 1 : 0)).padStart(2, '0') + ':00:00'
    const previous = ordered[index - 1]
    const start = day + ' ' + (previous > floor ? previous : floor) + '.000'
    const close = day + ' ' + slot + '.000'
    const hits = ranges.filter(r => r.from < close && r.to > start)
    if (hits.length) labels.set(slot, hits.map(r => r.text).join(', '))
  })
  return labels
}
