import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadPerformanceLogs } from '../utils/dashboardPerformance.js'
import { latestDailyNetMembers, loadMembershipSnapshots, selectMtdNetMembers } from '../utils/dashboardNetMembers.js'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'

// Both range boundaries are business dates; the optional morning entry selects MTD.
export default function useReportNetMembers(locations, range, reportingDate) {
  const ids = locations.map(l => `${l.id}:${l.timezone}:${l.opportunities_formula}:${l.show_budget_tracking}`).sort().join(',')
  const key = `${ids}:${range.start}:${range.end}:${reportingDate}`
  const [state, setState] = useState({ key: null, values: {}, error: null })
  useEffect(() => {
    let live = true, generation = 0
    const load = async () => {
      const request = ++generation
      try {
        const logs = range.end >= range.start ? await loadPerformanceLogs(supabase, locations, range) : []
        const snapshots = reportingDate && range.end >= range.start
          ? await loadMembershipSnapshots(supabase, locations, range, reportingDate) : []
        const values = reportingDate ? selectMtdNetMembers(logs, snapshots, locations, range, new Date(), reportingDate)
          : Object.fromEntries(locations.map(loc => [loc.id, latestDailyNetMembers(logs, loc, range.end)]))
        if (live && request === generation) setState({ key, values, error: null })
      } catch (error) {
        if (live && request === generation) setState({ key, values: {}, error: error.message })
      }
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { live = false; generation++; stop() }
  }, [key])
  return { values: state.key === key ? state.values : {}, error: state.key === key ? state.error : null }
}
