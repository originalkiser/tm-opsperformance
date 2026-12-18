import { sectionBriefingBlocks } from './fridayBriefing.js'
import { lastCompletedBusinessDate, shiftDate } from '../utils/budgetRevenue.js'
import { sunday } from '../utils/laborPlanner.js'

export const meetingTypes = {
  one_on_one: 'Weekly GM 1:1',
  monday: 'Monday Market Recap',
  friday: 'Friday Weekend Push',
}

export const meetingStandards = [
  ['consistent_schedule', "Consistent Schedule: Call held on consistent day/time fitting GM's schedule; never late and never rescheduled."],
  ['full_focus', 'Full Focus: Full time block dedicated without distractions.'],
  ['constructive_tone', 'Constructive Tone: Stayed on topic, kept tone positive and forward-looking, and positioned yourself as a resource for success.'],
]

export const agenda = [
  ['1. Scheduling & Performance', [
    ['labor_budget', 'Labor Budget: Are we meeting the labor budget?', 'yesno'],
    ['pto', 'PTO Check: Is anyone taking PTO?', 'yesno'],
    ['pto_details', 'Who & Dates'],
    ['shift_coverage', 'Shift Coverage: Do we have enough sales talent to cover all shifts?', 'yesno'],
    ['optimal_times', 'TM Ops Review — Optimal times to place top performers & maximize results'],
    ['performers', 'Top Performers vs. Bottom Performers (and what non-sales value bottom performers offer)'],
  ]],
  ['2. Compliance', [
    ['daily_trackers', 'Daily Trackers: Budget tracker & ownership log completed daily before 10:00 AM?', 'yesno'],
    ['shift_checklists', 'Shift Checklists: Are Open, Mid, and Close checklists current?', 'yesno'],
    ['missed_checklists', 'If any checklists were missed — Which ones, who was responsible, was it documented, and was GM already aware?'],
    ['pm_admin', 'PM & Admin Checklists: Are PM checklists and Administrative checklists current?', 'yesno'],
  ]],
  ['3. Current Challenges & Support', [
    ['challenges', 'What challenges is the GM currently facing, and how can you help?'],
  ]],
  ['4. Staffing & Coaching', [
    ['coaching', 'How has the GM been coaching bottom performers, and what documentation has been completed on them?'],
    ['interviews', 'Interviews Scheduled This Week: Count (Reminder: Zero is unacceptable)', 'count'],
  ]],
  ['5. Ownership Log & Site Goals', [
    ['goals', "What are the site's current goals? Do you agree with them, and are they trackable & measurable?"],
    ['progress', 'Progress & Action Plan: Has progress been made with an active action plan?', 'yesno'],
    ['team_visibility', 'Team Visibility: Is anyone else on site aware of these goals?', 'yesno'],
    ['goal_awareness', 'Who is aware of these goals?'],
  ]],
  ['6. Reviews & Cancellations', [
    ['service_cancellations', "'Service' Cancellations This Week: Count", 'count'],
    ['negative_reviews', 'Negative reviews received this week, any noticeable patterns, and changes needed for a favorable outcome'],
  ]],
  ['7. Damage Claims', []],
  ['8. Improper Sales Audit', [
    ['double_sold', 'Double-Sold Member: Who double-sold a member?'],
    ['a_number', "'A' Number on List: Who put an 'A' number on the list?"],
    ['early_cancellations', 'Early Cancellations: Cancellations within first 5 days of initial sale this week', 'count'],
  ]],
]

const legacyPtoFields = new Set(['pto', 'pto_details'])

export function meetingAgenda(coaching, locked) {
  return agenda.map(([title, fields]) => [title, fields.filter(([key]) =>
    !legacyPtoFields.has(key) || (locked && Object.hasOwn(coaching, key)))])
}

export function gmMeetingWeeks(date) {
  const scheduleStart = sunday(date)
  return {
    scheduleStart,
    trends: { start: shiftDate(scheduleStart, -28), end: shiftDate(scheduleStart, -1) },
  }
}

// Team Member Sales is a live coaching view, not a fixed meeting-week snapshot.
export function gmTeamSalesRange(timeZone, now = new Date()) {
  const end = lastCompletedBusinessDate(timeZone, now)
  return { start: shiftDate(end, -13), end }
}

export const sharedFields = {
  one_on_one: [['summary', 'GM-visible recap'], ['support', 'Support commitments']],
  monday: [
    ['leadership', 'Leadership meeting updates'], ['marketing', 'Marketing'], ['hr', 'HR'],
    ['newsletters', 'Newsletters'], ['operations', 'Operational announcements'], ['priorities', 'Weekly priorities'],
  ],
  friday: [
    ['company', 'Company updates'], ['market', 'Market updates'],
    ['revenue_target', 'Weekend revenue target'], ['membership_target', 'Weekend membership target'],
    ['staffing', 'Staffing readiness'], ['sales', 'Sales readiness'],
    ['equipment', 'Equipment readiness'], ['expectations', 'Weekend expectations'],
  ],
}

export const actionGuidance = 'Define direct actions that improve KPIs rather than just restating KPIs (e.g., set weekly interview targets, zero open RAMP receipts, checklist completion improvements, accurate hourly scorecards posted every hour, reducing negative Google reviews/questionable sales).'

export function leadershipWeek(date) {
  const weekday = new Date(date + 'T00:00:00Z').getUTCDay()
  return shiftDate(date, -(weekday + 6) % 7)
}

export function meetingRanges(kind, date, locations, now = new Date()) {
  if (kind === 'monday' || kind === 'friday') {
    const monday = leadershipWeek(date)
    const primary = kind === 'monday'
      ? { label: 'Last Week', start: shiftDate(monday, -8), end: shiftDate(monday, -2) }
      : { label: 'WTD', start: shiftDate(monday, -1), end: shiftDate(date, -1) }
    return [primary, { label: 'MTD', start: (kind === 'friday' ? date : primary.end).slice(0, 7) + '-01', end: primary.end }]
  }
  const lastComplete = locations.reduce((earliest, location) => {
    const closed = lastCompletedBusinessDate(location.timezone, now)
    return closed < earliest ? closed : earliest
  }, shiftDate(date, -1))
  const monday = leadershipWeek(date)
  const primary = { label: 'Last Week', start: shiftDate(monday, -7), end: [shiftDate(monday, -1), lastComplete].sort()[0] }
  return [primary, { label: 'MTD', start: lastComplete.slice(0, 7) + '-01', end: lastComplete }]
}

// Only Friday's performance table follows the Monday-based reporting week.
// The meeting's operational windows (including checklist evidence) start Sunday.
export function meetingKpiRanges(kind, date, ranges) {
  if (kind !== 'friday') return ranges
  return [{ ...ranges[0], start: leadershipWeek(date) }, ranges[1]]
}

export function newActionItems(body) {
  return sectionBriefingBlocks(body, 'new_actions').filter(block => block.kind === 'image' || block.text.trim())
}

export function recapEmail(entry, { gm, site, reviewer }, actions) {
  const lines = [
    `Subject: Weekly GM 1:1 recap | ${site} | ${entry.meeting_date}`,
    '', `Hi ${gm},`, '', 'Thank you for meeting today. Here is our recap and what we agreed to complete before the next meeting.',
  ]
  if (entry.body.summary?.trim()) lines.push('', entry.body.summary.trim())
  if (entry.body.support?.trim()) lines.push('', 'Support commitments', entry.body.support.trim())
  const items = newActionItems(entry.body)
  if (items.length) lines.push('', 'New Action Items', ...items.map(block =>
    block.kind === 'text' ? block.text.trim() : '[View image in TM Ops] ' + block.caption.trim()))
  if (actions.length) {
    lines.push('', 'Action items')
    for (const action of actions) lines.push(`- ${action.action} | Owner: ${action.owner} | Target: ${action.target} | Due: ${action.due_date}`)
  }
  lines.push('', 'Please let me know if a blocker comes up or you need support.', '', reviewer)
  return lines.join('\n')
}

export function openActionsForMeeting(actions, { kind, location_id: site, market, meeting_date: date }) {
  return actions.filter(action => !action.completed_at && action.meeting_date <= date &&
    (kind === 'one_on_one' ? action.site_ids.includes(site) : action.market === market))
}

export function leadershipAccountability({ sites, markets, entries, assignments }) {
  const finalized = entries.filter(entry => entry.status !== 'draft')
  const rows = sites.map(site => {
    const meeting = finalized.find(entry => entry.kind === 'one_on_one' && entry.location_id === site.id)
    const monday = finalized.find(entry => entry.kind === 'monday' && entry.site_ids.includes(site.id))
    const friday = finalized.find(entry => entry.kind === 'friday' && entry.site_ids.includes(site.id))
    return { site, reviewers: assignments.filter(item => item.location_id === site.id),
      meeting, monday, friday, recipients: finalized.filter(entry => entry.can_open !== false).flatMap(entry => entry.recipients || []).filter(item => item.location_id === site.id) }
  })
  return {
    rows,
    oneOnOnes: rows.filter(row => row.meeting).length,
    monday: markets.filter(market => finalized.some(entry => entry.market === market && entry.kind === 'monday')).length,
    friday: markets.filter(market => finalized.some(entry => entry.market === market && entry.kind === 'friday')).length,
    acknowledgments: rows.flatMap(row => row.recipients).filter(row => row.acknowledged_at).length,
    recipients: rows.flatMap(row => row.recipients).length,
  }
}
