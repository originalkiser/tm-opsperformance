import { readSitePerformanceDvt, sitePerformanceDvtMetrics } from '../utils/dvtMetricAuthority.js'
import { readDailyPosMetrics } from '../utils/financialRevenueRead.js'
import { readPosMtd } from '../utils/posMtd.js'
import { buildSitePerformance, selectedFinancialInputs } from '../utils/sitePerformance.js'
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
        const [targetResult, entries, balances, goals, checkpoints, records, authority] = locIds.length && reportingDate ? await Promise.all([
          supabase.from('budget_targets').select('*').in('location_id', locIds).eq('target_month', budgetMonthStart(reportingDate)),
          fetchRevenueEntries(supabase, locIds, reportingDate),
          fetchStartingBalances(supabase, locIds, reportingDate),
          fetchDailyRevenueGoals(supabase, locIds, reportingDate)
            .then(data => ({ data })).catch(() => ({ data: [], error: 'Daily revenue goals unavailable; actuals remain visible.' })),
          readPosMtd(supabase, locations.filter(site => locIds.includes(site.id)), budgetMonthStart(reportingDate), shiftDate(reportingDate, -1))
            .then(rows => ({ rows })).catch(() => ({ rows: [], error: 'Financial MTD checkpoints unavailable. Showing available Budget data.' })),
          readDailyPosMetrics(supabase, locations.filter(site => locIds.includes(site.id)), budgetMonthStart(reportingDate), shiftDate(reportingDate, -1))
            .then(rows => ({ rows })).catch(() => ({ rows: [], error: 'Daily POS metrics are unavailable.' })),
          budgetMonthStart(reportingDate) < reportingDate
            ? readSitePerformanceDvt(supabase, locIds, { start: budgetMonthStart(reportingDate), end: shiftDate(reportingDate, -1) }) : null,
        ]) : [{ data: [] }, [], [], { data: [] }, { rows: [] }, { rows: [] }, null]
        if (targetResult.error) throw targetResult.error
        const end = reportingDate ? shiftDate(reportingDate, -1) : null
        const reportedInputs = (start, sourceCheckpoints) => records.rows.length || sourceCheckpoints.length
          ? selectedFinancialInputs(buildSitePerformance({
            locations: locations.filter(site => locIds.includes(site.id)),
            range: { start, end, preset: 'custom' }, records: records.rows, checkpoints: sourceCheckpoints,
            entries, goals: [], logs: [], budgetRows: [], budgetMode: 'daily',
          })) : new Map()
        const financialMtd = reportedInputs(reportingDate ? budgetMonthStart(reportingDate) : null, checkpoints.rows)
        const financialDaily = reportedInputs(end, checkpoints.rows.filter(row => row.period_kind === 'daily'))
        if (authority?.enabled) {
          const start = budgetMonthStart(reportingDate)
          for (const id of locIds) {
            const site = authority.byId.get(id)
            const apply = (map, range) => map.set(id, {
              ...map.get(id), dvt: sitePerformanceDvtMetrics(site, range),
            })
            apply(financialMtd, { start, end })
            apply(financialDaily, { start: end, end })
          }
        }
        if (active && request === generation) setState({ key, targets: targetResult.data || [], entries, balances, dailyGoals: goals.data, goalError: [goals.error, checkpoints.error, records.error].filter(Boolean).join(' '),
          financialMtd, financialDaily, error: '' })
      } catch {
        if (authority?.enabled) {
          const start = budgetMonthStart(reportingDate)
          for (const id of locIds) {
            const site = authority.byId.get(id)
            const apply = (map, range) => map.set(id, {
              ...map.get(id), dvt: sitePerformanceDvtMetrics(site, range),
            })
            apply(financialMtd, { start, end })
            apply(financialDaily, { start: end, end })
          }
        }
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
