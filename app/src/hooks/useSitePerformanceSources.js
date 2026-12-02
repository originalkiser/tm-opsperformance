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

async function readPosRange(start, end) {
  const rows = []
  for (const [first, last] of posDateChunks(start, end)) rows.push(...await readStoredPos(supabase, first, last))
  return rows
}

export default function useSitePerformanceSources(locations, { start, end }, canReadPos, usesBudgetReport) {
  const ids = locations.map(location => location.id).sort().join(',')
  const key = JSON.stringify([ids, start, end, canReadPos, usesBudgetReport])
  const [state, setState] = useState(null)
  useEffect(() => {
    if (!ids || end < start) return
    let active = true
    const posStart = start < POS_START ? POS_START : start
    const sources = {
      records: canReadPos ? readPosRange(posStart, end) : [],
      goals: readPosTargets(supabase, locations, start, end),
      logs: loadPerformanceLogs(supabase, locations, { start, end }),
      entries: usesBudgetReport ? [] : readBudgetEntries(locations, start, end),
    }
    Promise.allSettled(Object.values(sources)).then(results => {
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
    return () => { active = false }
  }, [key])
  if (!ids || end < start) return { records: [], goals: [], logs: [], entries: [], errors: [] }
  return state?.key === key ? state : null
}
