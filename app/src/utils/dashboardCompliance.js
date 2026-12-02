import { localChecklistDate, mondayOf, weeklyPeriodStart } from './checklistRules.js'
import { isDayComplete } from './budgetDailyFields.js'
import { morningEntryStatus } from './morningStatus.js'

export const complianceTasks = [
  ['opening', 'Opening Checklist'],
  ['budget', 'Budget Tracker'],
  ['ownership', 'Ownership Log'],
  ['midday', 'Mid-Day Checklist'],
  ['closing', 'Closing Checklist'],
  ['weekly', 'Weekly Administrative Checklist'],
  ['weekly_pm', 'Weekly PM Checklist'],
]

export function complianceDateRange(locations, now) {
  const dates = locations.map(site => localChecklistDate(site.timezone, now)).sort()
  return { start: dates[0], end: dates.at(-1) }
}

export function dashboardComplianceRows(locations, { checklist, budgets, ownership, closures }, now) {
  const submissions = new Map(checklist.submissions.map(row => [`${row.location_id}:${row.template_key}:${row.period_date}`, row]))
  const weeklyPeriods = new Map((checklist.weekly_periods ?? []).map(row => [`${row.location_id}:${row.period_date}`, row.weekly_timing]))
  const budgetDays = new Map(budgets.map(row => [`${row.location_id}:${row.entry_date}`, row]))
  const ownershipDays = new Map(ownership.map(row => [`${row.location_id}:${row.log_date}`, row]))
  const closureDays = new Set(closures.map(row => `${row.location_id ?? ''}:${row.day}`))
  const visible = new Set(checklist.locations.map(site => site.id))
  return locations.map(site => {
    const date = localChecklistDate(site.timezone, now)
    const key = `${site.id}:${date}`
    const monday = mondayOf(date) === date
    const closed = closureDays.has(key) || closureDays.has(':' + date)
    if (closed || !visible.has(site.id)) return { site, date, closed, unavailable: !visible.has(site.id), tasks: [], completed: 0 }
    const budget = budgetDays.get(key)
    const work = ownershipDays.get(key)
    const tasks = complianceTasks.slice(0, monday ? 7 : 5)
      .filter(([task]) => (task !== 'budget' || site.show_budget_tracking) &&
        (task !== 'ownership' || site.show_ownership_tools))
      .map(([task, label]) => {
        if (task === 'budget' || task === 'ownership') {
          const done = task === 'budget' ? isDayComplete(budget) : !!work?.submitted_at
          return { task, label, status: morningEntryStatus(done, site.timezone, now) }
        }
        const weekly = task.startsWith('weekly')
        const period = weekly ? weeklyPeriodStart(date, checklist.weekly_cycle_start) : date
        const record = submissions.get(`${site.id}:${task}:${period}`)
        const timing = weekly ? record?.weekly_timing ?? weeklyPeriods.get(`${site.id}:${period}`) : null
        // Daily occurrences remain open through the site's local date.
        // The weekly report supplies the authoritative deadline for its cycle.
        const status = record?.status === 'submitted' ? 'complete'
          : timing && now >= new Date(timing.due_at) ? 'overdue' : 'pending'
        return { task, label, status }
      })
    return { site, date, closed, tasks, completed: tasks.filter(task => task.status === 'complete').length }
  })
}
