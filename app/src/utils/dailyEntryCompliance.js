import { ALL_DAILY_FIELDS, isDayComplete } from './budgetDailyFields.js'
import { localChecklistDate } from './checklistRules.js'
import { addChecklistDays, complianceRange, complianceShortcutRange } from './checklistCompliance.js'
import { morningEntryStatus } from './morningStatus.js'

const budgetFields = ['location_id', 'entry_date', ...ALL_DAILY_FIELDS.map(field => field.key), 'mtd_revenue_actual'].join(',')

export const dailyEntryTemplates = [
  { key: 'budget', label: 'Budget Tracker', enabled: 'show_budget_tracking' },
  { key: 'ownership', label: 'Ownership Log', enabled: 'show_ownership_tools' },
]

export function dailyEntrySites(locations, profile, managerPreview, previewSiteId) {
  return locations.filter(site => !site.exclude_from_reporting &&
    (profile?.role === 'admin' || site.id === profile?.location_id) &&
    (!managerPreview || site.id === previewSiteId) &&
    dailyEntryTemplates.some(template => site[template.enabled]))
}

async function readEntries(client, locations, range, template, table, dateField, fields) {
  const ids = locations.filter(site => site[template.enabled]).map(site => site.id)
  if (!ids.length) return []
  const rows = []
  const size = 250
  for (let offset = 0; ; offset += size) {
    const { data, error } = await client.from(table).select(fields).in('location_id', ids)
      .gte(dateField, range.start).lte(dateField, range.end)
      .order(dateField).order('location_id').range(offset, offset + size - 1)
    if (error || !Array.isArray(data)) throw new Error(`${template.label} completion could not be loaded. Refresh to try again.`)
    rows.push(...data)
    if (data.length < size) return rows
  }
}

export async function fetchDailyEntryCompliance(client, locations, range, now = new Date()) {
  complianceRange('daily', range.start, range.end)
  const sites = locations.map(site => ({ ...site, local_today: localChecklistDate(site.timezone, now) }))
  const [budget, ownership] = await Promise.all([
    readEntries(client, sites, range, dailyEntryTemplates[0], 'budget_daily_entries', 'entry_date', budgetFields + ',updated_at'),
    readEntries(client, sites, range, dailyEntryTemplates[1], 'ownership_log_entries', 'log_date', 'location_id,log_date,submitted_at'),
  ])
  return { locations: sites, budget, ownership, generated_at: now.toISOString() }
}

export function dailyEntryRows(data, range, shortcut) {
  const budget = new Map(data.budget.map(row => [row.location_id + ':' + row.entry_date, row]))
  const ownership = new Map(data.ownership.map(row => [row.location_id + ':' + row.log_date, row]))
  const now = new Date(data.generated_at)
  return data.locations.flatMap(site => {
    const rows = []
    const pastMorningDeadline = morningEntryStatus(false, site.timezone, now) === 'overdue'
    const selected = shortcut ? complianceShortcutRange(shortcut, site.local_today) : range
    for (let period = selected.start; period <= selected.end && period <= site.local_today; period = addChecklistDays(period, 1)) {
      const key = site.id + ':' + period
      const current = period === site.local_today
      const cells = dailyEntryTemplates.map(template => {
        const entry = (template.key === 'budget' ? budget : ownership).get(key)
        const complete = template.key === 'budget' ? isDayComplete(entry) : !!entry?.submitted_at
        const status = !site[template.enabled] ? 'not_applicable' : complete ? 'submitted' : entry ? 'draft' : 'missing'
        const displayStatus = status === 'missing' || status === 'draft'
          ? !current || pastMorningDeadline ? 'overdue'
            : status === 'draft' ? 'draft' : 'pending'
          : status
        return { key: template.key, label: template.label, status, displayStatus,
          ...(status === 'submitted' && (template.key === 'budget'
            ? { updated_at: entry.updated_at } : { submitted_at: entry.submitted_at })) }
      })
      const required = cells.filter(cell => cell.status !== 'not_applicable')
      const complete = required.every(cell => cell.status === 'submitted')
      const pending = !complete && current && !required.some(cell => cell.displayStatus === 'overdue')
      rows.push({ entryReport: true, site, period, end: period, current, pending, score: complete ? 100 : pending ? null : 0,
        cells, overdue: required.filter(cell => cell.displayStatus === 'overdue').map(cell => cell.label),
        missing: required.filter(cell => cell.status === 'missing' && cell.displayStatus === 'overdue').map(cell => cell.label),
        inProgress: required.filter(cell => cell.status === 'draft').map(cell => cell.label) })
    }
    return rows
  })
}
