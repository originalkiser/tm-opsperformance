import { afterDailyDeadline, dailyDueLabel, siteStamp } from './checklistDeadlines.js'
import { openingDeadlines } from './checklistCompliance.js'
import { localChecklistDate, mondayOf, weeklyPeriodStart } from './checklistRules.js'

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

export function dashboardComplianceRows(locations, { checklist, closures }, now) {
  const submissions = new Map(checklist.submissions.map(row => [`${row.location_id}:${row.template_key}:${row.period_date}`, row]))
  const weeklyPeriods = new Map((checklist.weekly_periods ?? []).map(row => [`${row.location_id}:${row.period_date}`, row.weekly_timing]))
  const middayExcused = new Set((checklist.middayExcused || []).map(row => row.location_id + ':' + row.day))
  const openingDue = openingDeadlines(checklist)
  const closureDays = new Set(closures.map(row => `${row.location_id ?? ''}:${row.day}`))
  const visible = new Set(checklist.locations.map(site => site.id))
  return locations.map(site => {
    const date = localChecklistDate(site.timezone, now)
    const key = `${site.id}:${date}`
    const due = openingDue.get(key)
    const monday = mondayOf(date) === date
    const closed = closureDays.has(key) || closureDays.has(':' + date)
    if (!visible.has(site.id)) return { site, date, closed, unavailable: !visible.has(site.id), tasks: [], expected: 0, completed: 0 }
    const week = weeklyPeriodStart(date, checklist.weekly_cycle_start)
    const tasks = complianceTasks.filter(([task]) => task !== 'midday' || !middayExcused.has(key)).map(([task, label]) => {
      const weekly = task.startsWith('weekly')
      const record = submissions.get(`${site.id}:${task}:${weekly ? week : date}`)
      const timing = weekly ? record?.weekly_timing ?? weeklyPeriods.get(`${site.id}:${week}`) : null
      const required = !weekly || monday
      const status = record?.status === 'submitted' ? 'complete'
        : (weekly ? timing && now >= new Date(timing.due_at) : afterDailyDeadline(task, date, site.timezone, now, due)) ? 'overdue' : 'pending'
      const stamp = status === 'complete' && siteStamp(record.submitted_at, site.timezone, date)
      const late = status === 'complete' && (weekly ? timing?.phase === 'completed_late'
        : afterDailyDeadline(task, date, site.timezone, record.submitted_at, due))
      return { task, label, status, required, ...(!weekly && { due: dailyDueLabel(task, due) }),
        ...(stamp && { stamp }), ...(late && { late: true }) }
    })
    if (closed) {
      const credited = tasks.filter(task => monday && task.task.startsWith('weekly') && task.status === 'complete')
      return { site, date, closed, tasks: credited, expected: credited.length, completed: credited.length }
    }
    const required = tasks.filter(task => task.required)
    return { site, date, closed,
      tasks: tasks.filter(task => task.required || task.status === 'complete'),
      expected: required.length, completed: required.filter(task => task.status === 'complete').length }
  })
}
