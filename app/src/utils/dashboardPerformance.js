import { latestDailyNetMembers } from './dashboardNetMembers.js'
import { lastCompletedBusinessDate, shiftDate } from './budgetRevenue.js'
import { toDayTotals } from './insightsHelpers.js'

export const businessToday = (location, now = new Date()) => shiftDate(lastCompletedBusinessDate(location.timezone, now), 1)

export function currentMtdRange(locations, now = new Date()) {
  const end = (locations.length ? locations : [{}]).map(l => businessToday(l, now)).sort()[0]
  return { start: `${end.slice(0, 7)}-01`, end }
}

// The existing net calculator expects daily losses at the opening anchor.
// This is a synthetic slot for a whole day, never an employee checkpoint.
const summaryRows = data => (data || []).map(row => ({
  ...row, time_slot: '08:00:00', net_members_legacy: row.net_members != null,
}))

// Read-only, paginated query. A failed page must never become a partial company total.
export async function loadPerformanceLogs(client, locations, range) {
  if (!locations.length) return []
  const rows = []
  for (let offset = 0;; offset += 1000) {
    const { data, error } = await client.from('daily_performance_totals').select('*')
      .in('location_id', locations.map(l => l.id)).gte('log_date', range.start)
      .lte('log_date', range.end).order('log_date').order('location_id').range(offset, offset + 999)
    if (error) throw new Error('Daily Logs could not be loaded. Previously displayed data may be stale.')
    rows.push(...summaryRows(data))
    if (!data || data.length < 1000) return rows
  }
}

// Scan newest dates first and stop once every site has a supported daily value.
// A page's last day may be split across pages, so only evaluate complete days.
export async function loadDailyNetHistory(client, locations, cutoff, now = new Date()) {
  const found = []
  let pending = locations
  let buffered = []
  for (let offset = 0; pending.length; offset += 1000) {
    const { data, error } = await client.from('daily_performance_totals')
      .select('location_id,log_date,plans_lost_today,net_members,basic,good,better,best,reactivations')
      .in('location_id', locations.map(l => l.id)).lte('log_date', cutoff)
      .order('log_date', { ascending: false }).order('location_id').range(offset, offset + 999)
    if (error) throw new Error('Daily Net Members history could not be loaded.')
    const page = summaryRows(data)
    buffered.push(...page)
    const complete = page.length < 1000 ? buffered : buffered.filter(r => r.log_date > page.at(-1).log_date)
    for (const loc of pending) {
      const net = latestDailyNetMembers(complete, loc, cutoff, now)
      if (net.value !== null) found.push(...complete.filter(r => r.location_id === loc.id && r.log_date === net.through))
    }
    pending = pending.filter(loc => !found.some(r => r.location_id === loc.id))
    if (page.length < 1000) break
    buffered = buffered.filter(r => pending.some(loc => loc.id === r.location_id))
  }
  return found
}

// The dashboard has already loaded every row in its current local-date range.
// Reuse those results (including legitimate zero balances). Only sites without a
// supported balance need historical reads, and those reads stop before the range.
export async function loadDashboardDailyNetMembers(client, locations, range, logs, now = new Date()) {
  const values = Object.fromEntries(locations.map(loc => [
    loc.id, latestDailyNetMembers(logs, loc, businessToday(loc, now), now),
  ]))
  const missing = locations.filter(loc => values[loc.id].value === null)
  if (!missing.length) return values
  const history = await loadDailyNetHistory(client, missing, shiftDate(range.start, -1), now)
  for (const loc of missing) {
    values[loc.id] = latestDailyNetMembers(history, loc, businessToday(loc, now), now)
  }
  return values
}

export function selectTodayPerformance(logs, locations, now = new Date()) {
  const statuses = {}, totals = [], netMembers = {}
  for (const location of locations) {
    const date = businessToday(location, now)
    const rows = logs.filter(r => r.location_id === location.id && r.log_date === date)
    netMembers[location.id] = latestDailyNetMembers(logs, location, date, now)
    // Ignore untouched future slots; explicit zero entries with an author count.
    const entered = rows.filter(r => r.reported ?? (r.plans_lost_today != null || Number(r.reactivations) > 0 || Number(r.net_members) !== 0 && r.net_members != null || r.employee_name?.trim() || r.created_by ||
      ['total_washes', 'member_washes', 'google_reviews', 'basic', 'good', 'better', 'best'].some(k => Number(r[k]) > 0)))
    const latest = toDayTotals(entered)[0]
    if (latest) {
      const n = key => Math.max(0, Number(latest[key]) || 0)
      const sales = n('basic') + n('good') + n('better') + n('best')
      totals.push({ ...latest, memberships_sold: sales,
        opportunities: Math.max(0, n('total_washes') - n('member_washes') + (location.opportunities_formula === 'simple' ? 0 : sales)) })
    }
    const updatedAt = entered.map(r => r.updated_at).filter(t => t && Number.isFinite(Date.parse(t))).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1)
    statuses[location.id] = { date, timezone: location.timezone || 'America/Chicago', updatedAt }
  }
  return { totals, statuses, netMembers, notes: [], active: false }
}
