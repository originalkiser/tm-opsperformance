import { localChecklistDate } from './checklistRules.js'
import { isLossAnchor } from './dailyMemberships.js'
import { addDays } from './laborPlanner.js'
import { getEffectiveSchedule, localHourMinute, operatingMinutesBetween } from './operatingHours.js'

const hourMs = 3600000
const fields = ['total_washes', 'member_washes', 'opportunities']
const count = value => value != null && value !== '' && Number.isSafeInteger(Number(value)) && Number(value) >= 0
const average = values => values.reduce((a, b) => a + b, 0) / values.length

function checkpoints(rows) {
  const slots = new Map()
  for (const row of rows) {
    if (isLossAnchor(row) && row.plans_lost_today != null && !Number(row.total_washes) && !Number(row.member_washes)) continue
    if (!row.time_slot || !count(row.total_washes) || !count(row.member_washes)) continue
    const hour = Number(row.time_slot.slice(0, 2))
    if (row.time_slot.slice(3, 5) !== '00' || !Number.isInteger(hour)) continue
    if (!slots.has(hour) || (slots.get(hour).split_index ?? 0) < (row.split_index ?? 0)) slots.set(hour, row)
  }
  return slots
}

function comparableTraffic(slots, endHour) {
  const from = slots?.get(endHour - 1), to = slots?.get(endHour)
  if (!from || !to) return null
  const delta = fields.map(field => count(from[field]) && count(to[field]) ? Number(to[field]) - Number(from[field]) : null)
  const [total, member, opportunities] = delta
  if (total == null || member == null || total < member || member < 0) return null
  return { retail: total - member, member, opportunities: opportunities >= 0 ? opportunities : null }
}

export function estimateDowntimeImpact(event, site, { rows, outages, closures, pos, settings }) {
  const unknown = { retail: null, member: null, revenue: null, opportunities: null }
  const start = Date.parse(event.started_at), end = Date.parse(event.ended_at)
  if (event.scope !== 'Site' || event.status !== 'resolved' || !site.timezone || !(end > start) || end - start > 31 * 24 * hourMs) return unknown

  const schedule = getEffectiveSchedule(settings, site)
  const days = new Map()
  for (const row of rows) {
    if (!days.has(row.log_date)) days.set(row.log_date, [])
    days.get(row.log_date).push(row)
  }
  const traffic = new Map([...days].map(([day, readings]) => [day, checkpoints(readings)]))
  const posDays = new Map(pos.map(row => [row.business_date, row]))
  const closed = new Set(closures.filter(row => !row.location_id || row.location_id === site.id).map(row => row.day))
  const abnormal = new Set(closed)
  for (const outage of outages) {
    if (!outage.started_at) continue
    const first = localChecklistDate(site.timezone, new Date(outage.started_at))
    const last = localChecklistDate(site.timezone, outage.ended_at ? new Date(outage.ended_at) : new Date())
    for (const date of days.keys()) if (first <= date && date <= last) abnormal.add(date)
  }

  const estimates = { retail: 0, member: 0, revenue: 0, opportunities: 0 }
  let observedHours = 0
  for (let time = Math.floor(start / hourMs) * hourMs; time < end; time += hourMs) {
    const minutes = operatingMinutesBetween(new Date(Math.max(start, time)), new Date(Math.min(end, time + hourMs)), site.timezone, schedule)
    if (!minutes) continue
    observedHours++
    const hour = localHourMinute(site.timezone, new Date(time))
    if (hour.minute !== 0 || hour.hour === 23) return unknown
    const day = localChecklistDate(site.timezone, new Date(time))
    if (closed.has(day)) return unknown
    const samples = []
    for (let week = 1; week <= 8; week++) {
      const comparable = addDays(day, -7 * week)
      if (abnormal.has(comparable)) continue
      const slots = traffic.get(comparable)
      const counts = comparableTraffic(slots, hour.hour + 1)
      if (!counts) continue
      const report = posDays.get(comparable)
      const metrics = report?.document?.metrics
      const close = schedule[new Date(comparable + 'T12:00:00Z').getUTCDay() === 0 ? 'sun' : 'monSat']?.close
      const closing = close?.endsWith(':00') ? slots.get(Number(close.slice(0, 2))) : null
      const retail = Number(closing?.total_washes) - Number(closing?.member_washes)
      const ticket = report?.document?.quality?.revenueStatus === 'supported' && count(metrics?.retail) &&
        count(metrics?.washes) && count(metrics?.redemptions) && metrics.washes === Number(closing?.total_washes) &&
        metrics.redemptions === Number(closing?.member_washes) && retail > 0 ? metrics.retail / (100 * retail) : null
      samples.push({ ...counts, revenue: ticket == null ? null : ticket * counts.retail })
    }
    // Reject unusually low/high traffic relative to the same weekday/hour.
    const volumes = samples.map(row => row.retail + row.member).sort((a, b) => a - b)
    const middle = Math.floor(volumes.length / 2)
    const median = volumes.length % 2 ? volumes[middle] : (volumes[middle - 1] + volumes[middle]) / 2
    const retained = samples.filter(row => row.retail + row.member >= median / 2 && row.retail + row.member <= median * 2)
    if (retained.length < 4) return unknown
    for (const metric of Object.keys(estimates)) {
      const values = retained.map(row => row[metric]).filter(value => value != null)
      estimates[metric] = estimates[metric] == null || values.length < 4 ? null : estimates[metric] + average(values) * minutes / 60
    }
  }
  return observedHours ? estimates : unknown
}
