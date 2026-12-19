// Local-only sample data. No authentication, writes, network transport or stored sessions.
import { shiftDate } from '../src/utils/budgetRevenue.js'
import { localChecklistDate, weeklyCycleCutover } from '../src/utils/checklistRules.js'
import { targetReminderMonths } from '../src/utils/targetsNotifications.js'

export const authConfigured = false
const timezone = 'America/Chicago'
const now = new Date()
const today = localChecklistDate(timezone, now)
const cutoff = shiftDate(today, -1)
const names = ['Cedar Point', 'Maple Ridge', 'Willow Bend', 'Stone Creek', 'Fox Run', 'Meadow Park', 'Oak Springs', 'River Walk']
export const sites = names.map((name, index) => ({
  id: 'sample-site-' + index, site_code: String(9001 + index), name: `${9001 + index}-${name}`,
  market: index % 2 ? 'South' : index % 4 ? 'North' : 'MS/MO', timezone, local_today: today,
  opportunities_formula: 'simple', show_budget_tracking: true,
}))

const totals = [], logs = [], reports = [], goals = [], targets = [], entries = []
for (const [index, site] of sites.entries()) {
  const location_id = site.id
  const periods = [], days = {}
  const goal = 1800 + 180 * (index % 5)
  let members = 1300 + index * 87, mtd = {}
  for (const target_month of targetReminderMonths(now)) {
    targets.push({ location_id, target_month, revenue_goal: goal * 30, desired_rating: 4.8, membership_daily_growth: 2 })
  }
  for (let day = 32; day >= 0; day--) {
    const date = shiftDate(today, -day)
    const washes = [234, 197, 109, 264, 217, 185, 129, 163][index] + (day ? (day * 47 + index * 79) % 127 - 48 : 0)
    const redemptions = Math.round(washes * (.56 + ((day * 17 + index * 7) % 24) / 100))
    const opportunities = washes - redemptions
    const sold = Math.round(opportunities * [.151, .113, .052, .12, .18, .143, .076, .084][index])
    const premium = Math.round(sold * [.81, .74, .45, .58, .59, .66, .62, .48][index])
    const better = Math.floor(premium / 3)
    const row = {
      location_id, log_date: date, updated_at: new Date(+now - (day * 1440 + index * 9 + 4) * 60000).toISOString(),
      total_washes: washes, member_washes: redemptions, basic: 1, good: sold - premium - 1,
      better, best: premium - better, google_reviews: 2 + (index + day) % 4,
      plans_lost_today: 5, reactivations: 0, net_members: sold - 5, reported: true,
    }
    totals.push(row)
    for (let hour = 8; hour <= 14; hour++) {
      const log = { ...row, id: [location_id, date, hour].join('-'), split_index: 0,
        time_slot: String(hour).padStart(2, '0') + ':00:00', employee_name: ['Sam', 'Casey', 'Alex'][Math.floor((hour - 8) / 3)] }
      for (const field of ['total_washes', 'member_washes', 'basic', 'good', 'better', 'best', 'google_reviews']) {
        log[field] = Math.round(row[field] * (hour - 7) / 7)
      }
      logs.push(log)
    }
    if (!day) continue
    members += row.net_members
    const revenue = washes * 11.5
    if (date.endsWith('-01')) mtd = {}
    const entry = { location_id, entry_date: shiftDate(date, 1), mtd_membership_actual: members,
      current_rating: 4.8, yesterday_total_revenue: revenue, yesterday_cc_revenue: revenue,
      yesterday_house_revenue: 0, yesterday_cash_counted: 0 }
    for (const [key, n] of Object.entries({ washes, redemptions, basic: row.basic, good: row.good, better, best: row.best })) {
      entry['yesterday_' + key] = n
      entry['mtd_' + key] = mtd[key] = (mtd[key] || 0) + n
    }
    entry.current_reviews = mtd.reviews = (mtd.reviews || 0) + row.google_reviews
    entry.mtd_revenue_actual = mtd.revenue = (mtd.revenue || 0) + revenue
    if (day !== 1 || index < 6) entries.push(entry)
    const values = { H: washes, F: opportunities, G: redemptions, T: revenue, S: opportunities * 18,
      R: revenue - opportunities * 18, CR: sold, CO: better, CP: row.best, BF: opportunities,
      CX: members, CT: 5, CS: 0, CU: 1, CV: sold / opportunities }
    periods.push({ date, grain: 'daily', values: Object.fromEntries(Object.entries(values).map(([key, n]) => [key, String(n)])) })
    days[date] = [0, 0, 0, index % 3, row.google_reviews - index % 3]
    goals.push({ location_id, business_date: date, total: String(goal), retail: String(goal / 2), recurring: String(goal / 2) })
  }
  reports.push({ location_id, takeover: periods[0].date, completed_through: cutoff, cutoff, periods,
    reviews: { start: periods[0].date, end: cutoff, days } })
}

// Only the sample account picker changes this value. The role is never persisted.
let previewRole = null
export function setPreviewRole(role) {
  previewRole = ['admin', 'area', 'store'].includes(role) ? role : null
}

const questions = [
  'Review today’s Opening and yesterday’s Mid-Day and Closing checklists and photos.',
  'Check yesterday’s Budget Tracker and Ownership Log entries.',
  'Review yesterday’s hourly scorecards.',
  'Check live hourly performance and GM coverage.',
  'Review the schedule and hours worked.',
  'Follow up on new damage claims.',
  'Check damage claim procedures.',
].map((text, index) => ({ id: index + 1, text }))

function dailyReview(account_id, name, market, status) {
  const stamp = minutes => new Date(+now + minutes * 60000).toISOString()
  const draft = status === 'draft'
  const due_at = stamp(status === 'late' ? -20 : 120)
  const submitted_at = draft ? null : stamp(-5)
  const timing = Object.fromEntries(questions.map(({ id }) => [id, {
    opens_at: stamp(-90), due_at: id === 2 ? stamp(-30) : due_at,
  }]))
  const answers = Object.fromEntries(questions.slice(0, draft ? 3 : questions.length).map(({ id }) => [id, {
    status: 'complete', completed_at: stamp(-40), timing_status: 'on_time',
  }]))
  return {
    id: 'assignment-' + account_id, account_id, market, name, timezone, cadence: 'daily',
    first_day: today, as_of: now.toISOString(), due_at, timing, questions, answers,
    review_id: 'review-' + account_id, submitted_at, pending: draft,
    completed_at: draft ? null : stamp(-40), submission_timing: draft ? null : status,
    actions: [], updated_at: submitted_at || stamp(-40), revision: 1,
  }
}

const dailyReviews = [
  dailyReview('sample-admin', 'Chris Morgan', 'MS/MO', 'on_time'),
  dailyReview('sample-area', 'Lisa Avery', 'North', 'draft'),
  dailyReview('sample-south', 'Devon Ellis', 'South', 'late'),
]

// Generate once in company order so filtering never changes a site's progress.
const checklistSubmissions = sites.flatMap(({ id }, index) =>
  ['opening', 'midday'].slice(0, index % 3 ? 2 : 1).map(template_key =>
    ({ location_id: id, template_key, period_date: today, status: 'submitted', is_pilot: false })))

function areaCompliance(payload) {
  const reviewer = previewRole === 'admin'
  const assigned = reviewer || previewRole === 'area'
  if (payload.mode === 'access') return { data: { reviewer, assigned } }
  if (payload.mode === 'directory' && reviewer) {
    return { data: { assignments: dailyReviews.map(({ id }) => ({ id, ends_before: null })) } }
  }
  if (payload.mode !== 'report' || payload.cadence !== 'daily') return { error: { message: 'Unavailable in preview.' } }
  return { data: dailyReviews.filter(row =>
    assigned && (reviewer || row.account_id === 'sample-area') &&
    row.first_day >= payload.from && row.first_day <= payload.through &&
    (!payload.account || row.account_id === payload.account) && (!payload.market || row.market === payload.market)) }
}

// Read-only subset of the table interface used by the dashboard. Unpopulated
// reports are empty, and no method can reach a real database.
function rows(data) {
  let count = null
  return {
    select() { return this },
    abortSignal() { return this },
    in(key, values) { data = data.filter(row => values.includes(row[key])); return this },
    eq(key, value) { return this.in(key, [value]) },
    not(key, _, value) { data = data.filter(row => row[key] !== value); return this },
    gte(key, value) { data = data.filter(row => row[key] >= value); return this },
    lte(key, value) { data = data.filter(row => row[key] <= value); return this },
    order(key, options) {
      const dir = options?.ascending === false ? -1 : 1
      data = [...data].sort((a, b) => dir * String(a[key]).localeCompare(String(b[key])))
      return this
    },
    range(from, to) { count = data.length; data = data.slice(from, to + 1); return this },
    limit(n) { return this.range(0, n - 1) },
    maybeSingle() { return Promise.resolve({ data: data[0] ?? null }) },
    then(resolve, reject) { return Promise.resolve({ data, count: count ?? data.length }).then(resolve, reject) },
  }
}

const tables = { locations: sites, daily_logs: logs, daily_performance_totals: totals,
  budget_daily_entries: entries, budget_targets: targets, budget_daily_revenue_goals: goals }
export const supabase = {
  from(table) { return rows(tables[table] ?? []) },
  rpc(name, args) {
    if (name === 'read_area_manager_compliance') return areaCompliance(args.payload)
    if (name === 'dashboard_dvt' || name === 'site_performance_dvt') {
      return { data: { enabled: true, snapshot: 'sample', source_at: now.toISOString(), published_at: now.toISOString(),
        completed_through: cutoff, sites: reports.filter(site => args.p_locations.includes(site.location_id)) } }
    }
    if (name === 'site_performance_goals') return rows(targets).in('location_id', args.p_locations).eq('target_month', args.p_month)
    if (name === 'dashboard_membership_snapshots') return { data: reports.filter(site => args.p_location_ids.includes(site.location_id)).map(site => {
      const members = date => site.periods.find(period => period.date === date)?.values.CX
      return { location_id: site.location_id, starting_members: members(shiftDate(args.p_month_start, -1)),
        active_members: members(args.p_through_date), covered_through: args.p_through_date }
    }) }
    if (name === 'pos_membership_report') return { data: { people: [], coverage: [] } }
    if (name === 'get_checklist_compliance') {
      const locations = sites.filter(site => {
        if (previewRole === 'admin') return true
        if (previewRole === 'store') return site.id === sites[0].id
        return previewRole === 'area' && dailyReviews.some(row =>
          row.account_id === 'sample-area' && !row.ends_before && row.market === site.market)
      })
      const allowed = new Set(locations.map(site => site.id))
      return { data: {
        range_start: args.p_start, range_end: args.p_end, generated_at: now.toISOString(), weekly_cycle_start: weeklyCycleCutover,
        locations, closures: [], submissions: checklistSubmissions.filter(row => allowed.has(row.location_id)),
      } }
    }
    return rows([])
  },
}
