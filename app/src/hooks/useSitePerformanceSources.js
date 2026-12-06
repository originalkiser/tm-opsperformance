import { watchBudgetReport } from '../utils/budgetReportRefresh.js'
import { readPosMtd } from '../utils/posMtd.js'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadPerformanceLogs } from '../utils/dashboardPerformance.js'
import { posDateChunks, readPosTargets } from '../utils/posPerformance.js'
import { readStoredPos, POS_START } from '../utils/posImportStorage.js'
import { shiftDate } from '../utils/budgetRevenue.js'

async function readBudgetEntries(locations, start, end) {
  const ids = locations.filter(location => location.show_budget_tracking).map(location => location.id)
  if (!ids.length) return []
  const rows = []
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await supabase.from('budget_daily_entries').select('*')
      .in('location_id', ids).gte('entry_date', shiftDate(start, 1)).lte('entry_date', shiftDate(end, 1))
      .order('entry_date').order('location_id').range(offset, offset + 249)
    if (error || !data) throw new Error('Budget Tracker daily entries could not be loaded.')
    rows.push(...data)
    if (data.length < 250) return rows
  }
}

async function readOpeningMemberships(locations, start) {
  const ids = locations.filter(location => location.show_budget_tracking).map(location => location.id)
  if (!ids.length || !start.endsWith('-01')) return []
  const { data, error } = await supabase.from('budget_targets').select('location_id,starting_members')
    .in('location_id', ids).eq('target_month', start)
  if (error || !data) throw new Error('Opening membership balances could not be loaded.')
  return data
}

async function readPosRange(start, end) {
  const rows = []
  for (const [first, last] of posDateChunks(start, end)) rows.push(...await readStoredPos(supabase, first, last))
  return rows
}

export default function useSitePerformanceSources(locations, { start, end, provisionalEnd }, canReadPos, usesBudgetReport, includeMembershipGrowth = false) {
  const ids = locations.map(location => location.id).sort().join(',')
  const key = JSON.stringify([ids, start, end, provisionalEnd, canReadPos, usesBudgetReport, includeMembershipGrowth])
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!ids || end < start && !provisionalEnd) return
    let active = true
    const posStart = start < POS_START ? POS_START : start
    function load() {
      const sources = {
        provisional: provisionalEnd ? readPosMtd(supabase, locations, posStart, provisionalEnd) : [],
        checkpoints: readPosMtd(supabase, locations, posStart, end),
        records: canReadPos ? readPosRange(posStart, end) : [],
        goals: end < start ? [] : readPosTargets(supabase, locations, start, end),
        logs: end < start ? [] : loadPerformanceLogs(supabase, locations, { start, end }),
        entries: end < start || usesBudgetReport && !includeMembershipGrowth ? []
          : readBudgetEntries(locations, includeMembershipGrowth ? shiftDate(start, -1) : start, end),
        openingMemberships: includeMembershipGrowth ? readOpeningMemberships(locations, start) : [],
      }
      return Promise.allSettled(Object.values(sources)).then(results => {
        if (!active) return
        const errors = []
        const data = Object.fromEntries(Object.keys(sources).map((name, index) => {
          const result = results[index]
          if (result.status === 'fulfilled') return [name, result.value]
          errors.push(name === 'records' ? 'Imported POS results could not be loaded. Showing available TM Ops fallback.' : result.reason.message)
          return [name, []]
        }))
        setState({ key, ...data, errors })
      })
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { active = false; stop() }
  }, [key])
  if (!ids || end < start && !provisionalEnd) return { records: [], goals: [], logs: [], entries: [], errors: [] }
  return state?.key === key ? state : null
}
