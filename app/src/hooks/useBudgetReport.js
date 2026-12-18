import { budgetFallbackInputs } from '../utils/reportReads.js'
import { completedDvtRange, readSitePerformanceDvt, sitePerformanceDvtMetrics } from '../utils/dvtMetricAuthority.js'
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
export default function useBudgetReport(locations, reportingDate, storeReporting = false, officialOnly = false) {
  const ids = locations.filter(l => l.show_budget_tracking && !l.exclude_from_reporting).map(l => l.id).sort().join(',')
  const key = `${ids}:${reportingDate}:${storeReporting}:${officialOnly}`
  const [state, setState] = useState({ key: null, targets: [], entries: [], balances: [], dailyGoals: [], goalError: '', error: '' })
  const reload = useRef(() => {})
  useEffect(() => {
    let active = true, generation = 0
    const load = async () => {
      const request = ++generation
      try {
        const locIds = ids ? ids.split(',') : []
        const [targetResult, entries, balances, goals, authority] = locIds.length && reportingDate ? await Promise.all([
          storeReporting
            ? supabase.rpc('site_performance_goals', { p_locations: locIds, p_month: budgetMonthStart(reportingDate) })
            : supabase.from('budget_targets').select('*').in('location_id', locIds).eq('target_month', budgetMonthStart(reportingDate)),
          fetchRevenueEntries(supabase, locIds, reportingDate),
          fetchStartingBalances(supabase, locIds, reportingDate),
          fetchDailyRevenueGoals(supabase, locIds, reportingDate)
            .then(data => ({ data })).catch(() => ({ data: [], error: 'Daily revenue goals unavailable; actuals remain visible.' })),
          budgetMonthStart(reportingDate) < reportingDate
            ? readSitePerformanceDvt(supabase, locIds, { start: budgetMonthStart(reportingDate), end: shiftDate(reportingDate, -1) }) : null,
        ]) : [{ data: [] }, [], [], { data: [] }, null]
        if (targetResult.error) throw targetResult.error
        if (!active || generation !== request) return
        // Rankings require an official cutoff. Reuse this DVT response instead
        // of querying the same pool a second time just to check availability.
        if (officialOnly && (!authority?.enabled || !authority.completed_through)) {
          setState({ key, entries: [], effectiveReportingDate: null, goalError: '', error: '' })
          return
        }
        const end = reportingDate ? shiftDate(reportingDate, -1) : null
        // DVT supplies every site's financial inputs, including explicit gaps.
        // Only request legacy inputs when the official source is disabled.
        const [checkpoints, records] = await budgetFallbackInputs(authority, locIds.length && reportingDate && budgetMonthStart(reportingDate) <= end,
          () => readPosMtd(supabase, locations.filter(site => locIds.includes(site.id)), budgetMonthStart(reportingDate), end),
          () => readDailyPosMetrics(supabase, locations.filter(site => locIds.includes(site.id)), budgetMonthStart(reportingDate), end))
        if (!active || generation !== request) return
        const reportedInputs = (start, sourceCheckpoints) => records.rows.length || sourceCheckpoints.length
          ? selectedFinancialInputs(buildSitePerformance({
            locations: locations.filter(site => locIds.includes(site.id)),
            range: { start, end, preset: 'custom' }, records: records.rows, checkpoints: sourceCheckpoints,
            entries, goals: [], logs: [], budgetRows: [], budgetMode: 'daily',
          })) : new Map()
        const financialMtd = reportedInputs(reportingDate ? budgetMonthStart(reportingDate) : null, checkpoints.rows)
        const financialDaily = reportedInputs(end, checkpoints.rows.filter(row => row.period_kind === 'daily'))
        const effective = authority?.enabled && end ? completedDvtRange({ start: budgetMonthStart(reportingDate), end }, authority) : null
        const effectiveReportingDate = effective ? shiftDate(effective.end, 1) : reportingDate
        if (effective) {
          for (const id of locIds) {
            const site = authority.byId.get(id)
            const apply = (map, range) => map.set(id, {
              dvt: sitePerformanceDvtMetrics(site, range),
            })
            apply(financialMtd, effective)
            apply(financialDaily, { start: effective.end, end: effective.end })
          }
        }
        if (active && request === generation) setState({ key, targets: targetResult.data || [], entries, balances, dailyGoals: goals.data, goalError: [goals.error, ...(!effective ? [checkpoints.error, records.error] : [])].filter(Boolean).join(' '),
          financialMtd, financialDaily, effectiveReportingDate: effective && effective.end < effective.start ? null : effectiveReportingDate, error: '' })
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
    rows: current && !state.error && state.effectiveReportingDate ? buildBudgetReportRows({ locations, ...state }, state.effectiveReportingDate) : [],
    reportingDate: current ? state.effectiveReportingDate : null,
    entries: current ? state.entries : [],
    goalError: current ? state.goalError : '', loading: !current, error: current ? state.error : '', refresh: () => reload.current(),
  }
}
