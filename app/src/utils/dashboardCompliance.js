import { addChecklistDays } from './checklistCompliance.js'
import { localChecklistDate, weeklyPeriodStart } from './checklistRules.js'

export const complianceTasks = [
  ['opening', 'Opening Checklist'],
  ['midday', 'Mid-Day Checklist'],
  ['closing', 'Closing Checklist'],
  ['weekly', 'Weekly Administrative Checklist'],
  ['weekly_pm', 'Weekly PM Checklist'],
]

export function complianceDateRange(locations, now) {
  const dates = locations.map(site => localChecklistDate(site.timezone, now)).sort()
  return { start: dates[0], end: dates.at(-1) }
}

export function dashboardComplianceRows(locations, { checklist, closures, templateKeys }, now) {
  const submissions = new Map(checklist.submissions.map(row => [`${row.location_id}:${row.template_key}:${row.period_date}`, row]))
  const weeklyPeriods = new Map((checklist.weekly_periods ?? []).map(row => [`${row.location_id}:${row.period_date}`, row.weekly_timing]))
  const closureDays = new Set(closures.map(row => `${row.location_id ?? ''}:${row.day}`))
  const visible = new Set(checklist.locations.map(site => site.id))
  const enabled = new Set(templateKeys)
  return locations.map(site => {
    const date = localChecklistDate(site.timezone, now)
    const key = `${site.id}:${date}`
    const closed = closureDays.has(key) || closureDays.has(':' + date)
    if (closed || !visible.has(site.id)) return { site, date, closed, unavailable: !visible.has(site.id), tasks: [], completed: 0 }
    const tasks = complianceTasks.filter(([task]) => enabled.has(task)).map(([task, label]) => {
      const weekly = task.startsWith('weekly')
      const period = weekly ? weeklyPeriodStart(date, checklist.weekly_cycle_start) : date
      const record = submissions.get(`${site.id}:${task}:${period}`)
      if (weekly) {
        const prior = weeklyPeriodStart(addChecklistDays(period, -1), checklist.weekly_cycle_start)
        const priorRecord = submissions.get(`${site.id}:${task}:${prior}`)
        const timing = priorRecord?.weekly_timing ?? weeklyPeriods.get(`${site.id}:${prior}`)
        if (timing && priorRecord?.status !== 'submitted' && now >= new Date(timing.due_at)) {
          return { task, label, status: 'overdue', period: prior }
        }
      }
      // Daily occurrences stay open through their local date. Use the server's weekly deadline.
      const timing = weekly ? record?.weekly_timing ?? weeklyPeriods.get(`${site.id}:${period}`) : null
      const status = record?.status === 'submitted' ? 'complete'
        : timing && now >= new Date(timing.due_at) ? 'overdue' : 'pending'
      return { task, label, status }
    })
    return { site, date, closed, tasks, completed: tasks.filter(task => task.status === 'complete').length }
  }).sort((a, b) => {
    const priority = row => row.tasks.some(task => task.status === 'overdue') ? 0
      : row.unavailable ? 1 : row.tasks.some(task => task.status === 'pending') ? 2 : 3
    return priority(a) - priority(b) || (a.site.name || a.site.site_code || '').localeCompare(b.site.name || b.site.site_code || '')
  })
}
