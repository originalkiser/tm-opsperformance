import { laborBudget } from './laborBudget.js'
import { partnerRoster } from './partnerRoster.js'
export async function read(result) {
  const { data, error } = await result
  if (error) throw error
  return data
}

export async function paged(readPage) {
  const rows = []
  const size = 250
  for (let offset = 0; ; offset += size) {
    const page = await read(readPage().range(offset, offset + size - 1))
    rows.push(...page)
    if (page.length < size) return rows
  }
}

export function readWeeklyLaborPlan(client, siteId, week) {
  return read(client.rpc('weekly_labor_planner', { p_location: siteId, p_week: week }))
}

const hoursOf = value => value == null ? null : Number(value)
export function plannerBudget({ target: saved, cap }) {
  const target = laborBudget(saved)
  return { method: target.method, hourly: hoursOf(target.hours),
    combined: hoursOf(target.method === 'percentage' ? cap : target.hoursWithManager), percentage: target.percentage }
}

export async function readWeeklyLaborRoster(client, siteId) {
  const local = await paged(() => client.from('employees').select('id,name')
    .eq('location_id', siteId).eq('is_active', true).order('name').order('id'))
  return local.concat(await partnerRoster(client, siteId))
}
