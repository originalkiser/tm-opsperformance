import { reviewProgress } from '../utils/dashboardAreaCompliance.js'
import { localChecklistDate, checklistTimestamp } from '../utils/checklistRules.js'
import { currentAudit } from '../utils/managementAudits.js'
import { shiftDate } from '../utils/budgetRevenue.js'
import { leadershipWeek } from './meetingModel.js'

const failed = 'Checklist progress could not be verified.'

export const siteAudits = [
  { key: 'monthly_site_assessment', cadence: 'monthly', name: 'Monthly Site Assessments', path: '/management-audits/monthly-site-assessment' },
  { key: 'quarterly_safety_audit', cadence: 'quarterly', name: 'Quarterly Safety Audits', path: '/management-audits/quarterly-safety-audit' },
]

export const monthStart = date => date.slice(0, 7) + '-01'
export const quarterStart = date =>
  date.slice(0, 5) + String(Math.floor((Number(date.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0') + '-01'

// The server limits a Super Admin to every assignment and anyone else to their own.
export async function loadManagerCompliance(client, { id, reviewer, date, sites }) {
  const week = leadershipWeek(date)
  const read = async payload => {
    const { data, error } = await client.rpc('read_area_manager_compliance', { payload })
    if (error) throw new Error(failed)
    return data
  }
  const report = async (cadence, from, through) => {
    const rows = await read({ mode: 'report', cadence, from, through, ...(reviewer === true ? {} : { account: id }) })
    if (!Array.isArray(rows) || rows.some(row => !row?.id || row.cadence !== cadence || !row.first_day ||
      (reviewer !== true && row.account_id !== id))) throw new Error(failed)
    return rows
  }
  // Audits stay separate so a failed read never hides the manager's own work.
  const audits = async () => {
    if (!sites.length) return []
    const { data, error } = await client.from('checklist_submissions')
      .select('id,location_id,template_key,period_date,status,audit_approval,created_at,submitted_at')
      .in('location_id', sites.map(site => site.id)).in('template_key', siteAudits.map(audit => audit.key))
      .in('period_date', [...new Set([monthStart(date), quarterStart(date)])])
    return error || !Array.isArray(data) ? null : data
  }
  const [directory, daily, weekly, monthly, submissions] = await Promise.all([
    // One extra day covers a market that is still on Saturday when the viewer's Sunday begins.
    read({ mode: 'directory' }), report('daily', shiftDate(week, -1), shiftDate(week, 6)),
    report('weekly', week, week), report('monthly', monthStart(date), monthStart(date)),
    audits().catch(() => null),
  ])
  if (!Array.isArray(directory?.assignments)) throw new Error(failed)
  return { assignments: directory.assignments, daily, weekly, monthly, audits: submissions }
}

const count = (label, items) => ({ label, items, done: items.filter(item => item.done).length, total: items.length })

function checklist(rows, assignmentId, day) {
  const row = rows.find(item => item.id === assignmentId && item.first_day === day)
  return row ? { date: day, ...reviewProgress(row) } : null
}

// Same credit rule as the weekly totals: a finalized meeting counts for its reviewer.
function meetings({ entries, market, sites, accountId }) {
  const finalized = entries.filter(entry => entry.status !== 'draft')
  const state = (label, matches) => {
    const meeting = matches.find(entry => entry.reviewer_id === accountId)
    const done = !!meeting
    return { label, done, ...(meeting?.finished_at && { timestamp: checklistTimestamp(meeting.finished_at, 'UTC') }),
      status: done ? 'Complete' : matches.length ? 'Led by another reviewer' : 'Not complete' }
  }
  const marketMeeting = kind => finalized.filter(entry => entry.kind === kind && entry.market === market)
  const oneOnOnes = sites.map(site =>
    state(site.name, finalized.filter(entry => entry.kind === 'one_on_one' && entry.location_id === site.id)))
  const recipients = finalized.filter(entry => entry.reviewer_id === accountId && entry.can_open !== false &&
    (entry.market === market || sites.some(site => site.id === entry.location_id))).flatMap(entry => entry.recipients || [])
  return {
    parts: [
      count('GM 1:1s', oneOnOnes),
      count('Monday Market Recap', [state(market, marketMeeting('monday'))]),
      count('Friday Weekend Push', [state(market, marketMeeting('friday'))]),
    ],
    acknowledged: recipients.filter(item => item.acknowledged_at).length, recipients: recipients.length,
  }
}

// Matches Manager Scorecard: the audit counts once approved, and audits
// submitted before approvals existed have no approval record.
function auditProgress(audit, submissions, sites, date) {
  const period = audit.cadence === 'monthly' ? monthStart(date) : quarterStart(date)
  const items = sites.map(site => {
    const row = currentAudit(submissions.filter(item => item.location_id === site.id && item.template_key === audit.key && item.period_date === period))
    const submitted = row?.status === 'submitted'
    const done = submitted && (row.audit_approval?.status ?? 'approved') === 'approved'
    return { label: site.name, done,
      ...(submitted && { timestamp: checklistTimestamp(row.submitted_at, site.timezone) }),
      status: done ? 'Approved' : submitted && row.audit_approval.status === 'rejected' ? 'Rejected' : submitted ? 'Pending approval' : row ? 'In progress' : 'Not started' }
  })
  return { ...audit, period, ...count(audit.name, items), waiting: items.filter(item => item.status === 'Pending approval').length }
}

// One card per manager and assigned market. Assignments come from the same
// directory as Home, so a Super Admin without site-level rows is included.
export function managerCards(data, compliance, { date, today, now = new Date() }) {
  const week = leadershipWeek(date)
  const assignments = (compliance?.assignments ?? []).filter(row =>
    row.starts_on <= shiftDate(week, 6) && (!row.ends_before || date < row.ends_before))
  const covered = new Set(assignments.map(row => row.account_id + '/' + row.market))
  const siteById = new Map(data.sites.map(site => [site.id, site]))
  const others = new Map()
  for (const row of data.assignments) {
    const site = siteById.get(row.location_id)
    const key = row.reviewer_id + '/' + site?.market
    if (!site?.market || covered.has(key)) continue
    if (!others.has(key)) others.set(key, { id: key, accountId: row.reviewer_id, name: row.name, market: site.market, sites: [] })
    others.get(key).sites.push(site)
  }
  const cards = [
    ...assignments.map(row => ({ id: row.id, accountId: row.account_id, name: row.name, market: row.market,
      timezone: row.timezone, assigned: true, sites: data.sites.filter(site => site.market === row.market) })),
    ...others.values(),
  ]
  return cards.map(card => {
    const { parts, acknowledged, recipients } = meetings({ ...card, entries: data.entries })
    // Follow each market's own calendar for today, exactly as Home does.
    const day = card.assigned && date === today ? localChecklistDate(card.timezone, now) : date
    const daily = card.assigned ? checklist(compliance.daily, card.id, day) : null
    const weekly = card.assigned ? checklist(compliance.weekly, card.id, week) : null
    const monthly = card.assigned ? checklist(compliance.monthly, card.id, monthStart(date)) : null
    const weekdays = card.assigned ? compliance.daily.filter(row => row.id === card.id && row.first_day >= week)
      .map(reviewProgress).filter(row => row.required) : []
    return {
      ...card, day, daily, monthly, acknowledged, recipients,
      partial: card.assigned && !data.markets.includes(card.market),
      signed: { done: weekdays.filter(row => ['complete', 'late'].includes(row.status)).length, total: weekdays.length },
      weekly: {
        checklist: weekly, parts,
        done: parts.reduce((sum, part) => sum + part.done, weekly?.required ? weekly.completed : 0),
        total: parts.reduce((sum, part) => sum + part.total, weekly?.required ? weekly.expected : 0),
      },
      audits: compliance?.audits ? siteAudits.map(audit => auditProgress(audit, compliance.audits, card.sites, date)) : null,
    }
  }).sort((a, b) => (a.name || '').localeCompare(b.name || '') || a.market.localeCompare(b.market))
}
