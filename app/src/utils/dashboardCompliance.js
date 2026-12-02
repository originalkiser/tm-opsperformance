import { localChecklistDate, mondayOf, weeklyPeriodStart } from './checklistRules.js'
import { isDayComplete } from './budgetDailyFields.js'
import { getEffectiveSchedule, localHourMinute } from './operatingHours.js'
import { OVERDUE_START_HOUR } from './morningStatus.js'

export const complianceTasks = [
  ['opening', 'Opening Checklist'],
  ['budget', 'Budget Tracker'],
  ['ownership', 'Ownership Log'],
  ['midday', 'Mid-Day Checklist'],
  ['closing', 'Closing Checklist'],
  ['weekly', 'Weekly Administrative Checklist'],
  ['weekly_pm', 'Weekly PM Checklist'],
]

const minutes = time => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

export function complianceDateRange(locations, now) {
  const dates = locations.map(site => localChecklistDate(site.timezone, now)).sort()
  return { start: dates[0], end: dates.at(-1) }
}

export function dashboardComplianceRows(locations, { checklist, budgets, ownership, closures, hours }, now) {
  const submissions = new Map(checklist.submissions.map(row => [`${row.location_id}:${row.template_key}:${row.period_date}`, row]))
  const budgetDays = new Map(budgets.map(row => [`${row.location_id}:${row.entry_date}`, row]))
  const ownershipDays = new Map(ownership.map(row => [`${row.location_id}:${row.log_date}`, row]))
  const closureDays = new Set(closures.map(row => `${row.location_id ?? ''}:${row.day}`))
  const visible = new Set(checklist.locations.map(site => site.id))
  return locations.map(site => {
    const date = localChecklistDate(site.timezone, now)
    const key = `${site.id}:${date}`
    const day = new Date(date + 'T12:00:00Z').getUTCDay()
    const monday = mondayOf(date) === date
    const closed = closureDays.has(key) || closureDays.has(':' + date)
    if (closed || !visible.has(site.id)) return { site, date, closed, unavailable: !visible.has(site.id), tasks: [], completed: 0 }
    const schedule = getEffectiveSchedule(hours, site)
    const window = day === 0 ? schedule.sun : schedule.monSat
    const open = minutes(window.open)
    const close = minutes(window.close)
    const { hour, minute } = localHourMinute(site.timezone, now)
    const nowMinutes = hour * 60 + minute
    const deadlines = { opening: open, midday: (open + close) / 2, closing: close,
      budget: OVERDUE_START_HOUR * 60, ownership: OVERDUE_START_HOUR * 60 }
    const budget = budgetDays.get(key)
    const work = ownershipDays.get(key)
    const tasks = complianceTasks.slice(0, monday ? 7 : 5).map(([task, label]) => {
      const weekly = task.startsWith('weekly')
      const period = weekly ? weeklyPeriodStart(date, checklist.weekly_cycle_start) : date
      const record = submissions.get(`${site.id}:${task}:${period}`)
      const unavailable = task === 'budget' && !site.show_budget_tracking ||
        task === 'ownership' && !site.show_ownership_tools
      const complete = task === 'budget' ? !!budget && isDayComplete(budget)
        : task === 'ownership' ? !!work?.submitted_at : record?.status === 'submitted'
      const overdue = !weekly && nowMinutes >= deadlines[task]
      return { task, label, status: unavailable ? 'unavailable' : complete ? 'complete' : overdue ? 'overdue' : 'pending' }
    })
    return { site, date, closed, tasks, completed: tasks.filter(task => task.status === 'complete').length }
  })
}
