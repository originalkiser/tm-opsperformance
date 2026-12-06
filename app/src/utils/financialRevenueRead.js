import { shiftDate } from './budgetRevenue.js'
import { posDateChunks } from './posPerformance.js'

async function readPages(loadPage, message) {
  const rows = []
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await loadPage(offset, offset + 249)
    if (error || !Array.isArray(data)) throw new Error(message)
    rows.push(...data)
    if (data.length < 250) return rows
  }
}

export async function readDailyPosMetrics(client, locations, start, end, companyCounts = false) {
  if (!locations.length || !start || !end || end < start) return []
  const rows = []
  const ids = locations.map(location => location.id)
  for (const [first, last] of posDateChunks(start, end)) {
    rows.push(...await readPages((from, to) => client.rpc('report_daily_pos_metrics', {
      p_location_ids: ids, p_start: first, p_end: last, p_company_counts: companyCounts,
    }).range(from, to), 'Imported daily financial metrics could not be loaded.'))
  }
  return rows
}

export async function readBudgetRevenueEntries(client, locations, start, end, fields) {
  const ids = locations.filter(site => site.show_budget_tracking).map(site => site.id)
  if (!ids.length || end < start) return []
  return readPages((from, to) => client.from('budget_daily_entries').select(fields)
    .in('location_id', ids).gte('entry_date', shiftDate(start, 1)).lte('entry_date', shiftDate(end, 1))
    .order('entry_date').order('location_id').range(from, to), 'Budget Tracker daily entries could not be loaded.')
}
