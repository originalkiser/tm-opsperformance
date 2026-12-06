import { readPosMtd } from '../utils/posMtd.js'
import { checkpointInputs } from '../utils/sitePerformance.js'
import { shiftDate } from '../utils/budgetRevenue.js'
import { fetchDailyRevenueGoals } from '../utils/dailyRevenueGoals.js'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fetchRevenueEntries, fetchStartingBalances, budgetMonthStart } from '../utils/budgetRevenue.js'
import { buildBudgetReportRows } from '../utils/budgetReportRows.js'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'

// Filters affect display, never the competitive pool. No partial/failed reads.
export default function useBudgetReport(locations, reportingDate) {
  const ids = locations.filter(l => l.show_budget_tracking && !l.exclude_from_reporting).map(l => l.id).sort().join(',')
  const key = `${ids}:${reportingDate}`
  const [state, setState] = useState({ key: null, targets: [], entries: [], balances: [], dailyGoals: [], goalError: '', error: '' })
  const reload = useRef(() => {})
  useEffect(() => {
    let active = true, generation = 0
    const load = async () => {
      const request = ++generation
      try {
        const locIds = ids ? ids.split(',') : []
        const [targetResult, entries, balances, goals, checkpoints] = locIds.length && reportingDate ? await Promise.all([
          supabase.from('budget_targets').select('*').in('location_id', locIds).eq('target_month', budgetMonthStart(reportingDate)),
          fetchRevenueEntries(supabase, locIds, reportingDate),
          fetchStartingBalances(supabase, locIds, reportingDate),
          fetchDailyRevenueGoals(supabase, locIds, reportingDate)
            .then(data => ({ data })).catch(() => ({ data: [], error: 'Daily revenue goals unavailable; actuals remain visible.' })),
          readPosMtd(supabase, locations.filter(site => locIds.includes(site.id)), budgetMonthStart(reportingDate), shiftDate(reportingDate, -1))
            .then(rows => ({ rows })).catch(() => ({ rows: [], error: 'Financial MTD checkpoints unavailable. Showing available Budget data.' })),
        ]) : [{ data: [] }, [], [], { data: [] }, { rows: [] }]
        if (targetResult.error) throw targetResult.error
        if (active && request === generation) setState({ key, targets: targetResult.data || [], entries, balances, dailyGoals: goals.data, goalError: [goals.error, checkpoints.error].filter(Boolean).join(' '),
          financialMtd: checkpointInputs(checkpoints.rows, locations, reportingDate ? budgetMonthStart(reportingDate) : null,
            reportingDate ? shiftDate(reportingDate, -1) : null), error: '' })
      } catch {
        if (active && request === generation) setState({ key, targets: [], entries: [], balances: [], dailyGoals: [], goalError: '', error: 'Unable to load the report. Revenue totals and pace are unavailable; please reload.' })
      }
    }
    reload.current = load
    load()
    const stop = watchBudgetReport(load)
    return () => { active = false; generation++; stop() }
  }, [key])
  const current = state.key === key
  return {
    rows: current && !state.error && reportingDate ? buildBudgetReportRows({ locations, ...state }, reportingDate) : [],
    entries: current ? state.entries : [],
    goalError: current ? state.goalError : '', loading: !current, error: current ? state.error : '', refresh: () => reload.current(),
  }
}
