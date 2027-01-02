import { supabase } from '../lib/supabase'
import { shiftDate } from '../utils/budgetRevenue'
import { withViewWrite } from '../utils/managerViewPolicy'

export const frequencies = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' }
export const statuses = { complete: 'Complete', action_required: 'Action Required', na: 'N/A' }
export const control = 'min-h-11 rounded-md border border-slate-400 bg-transparent px-3 py-2'

export function periodFor(cadence, date) {
  if (!date) return ''
  if (cadence === 'monthly') return date.slice(0, 7) + '-01'
  if (cadence === 'weekly') return shiftDate(date, -new Date(date + 'T00:00:00Z').getUTCDay())
  return date
}

export function today(zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts()
  return ['year', 'month', 'day'].map(part => parts.find(entry => entry.type === part).value).join('-')
}

export function timeLabel(time, zone) {
  return time ? new Intl.DateTimeFormat(undefined, { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(time)) : '—'
}

async function rpc(name, payload) {
  const { data, error } = await supabase.rpc(name, { payload })
  if (error) throw error
  return data
}

export async function readTimeOff() {
  const { data, error } = await supabase.rpc('read_area_manager_time_off')
  if (error) throw error
  return data
}
export const writeTimeOff = payload => withViewWrite(() => rpc('write_area_manager_time_off', payload))
export const readCompliance = payload => rpc('read_area_manager_compliance', payload)
export const writeCompliance = payload => withViewWrite(() => rpc('write_area_manager_compliance', payload))
