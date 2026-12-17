import { toDayTotals } from '../utils/insightsHelpers.js'
import { selectFinancialRevenue, summarizeFinancialRevenue, revenuePartDays } from '../utils/financialRevenue.js'
import { readBudgetRevenueEntries, readDailyPosMetrics } from '../utils/financialRevenueRead.js'
import { provisionalPerformanceRows, readPosMtd } from '../utils/posMtd.js'
import { buildSitePerformance, selectedFinancialInputs, siteActivityRows } from '../utils/sitePerformance.js'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { shiftDate } from '../utils/budgetRevenue.js'
import { isMtdRange, selectPerformanceSources, commonReportingToday, completedCutoff } from '../utils/budgetPerformanceSource.js'
import { isDrbLocation } from '../utils/dailyPosImport.js'
import { loadDashboardDrbGsr, loadDashboardMtd } from '../utils/dashboardMtdRead.js'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'

export default function useBudgetPerformance(logs, locations, range, { companyRead = false, gsrReporting = false, financialReporting = gsrReporting, revenueSiteId = null, includeProvisional = false } = {}) {
  const gsrSites = gsrReporting && isMtdRange(range) ? locations.filter(isDrbLocation) : []
  const gsrIds = gsrSites.map(l => l.id).sort().join(',')
  const manualLocations = gsrSites.length ? locations.filter(l => !isDrbLocation(l)) : locations
  const ids = manualLocations.filter(l => l.show_budget_tracking).map(l => l.id).sort().join(',')
  const today = commonReportingToday(locations)
  const key = `${companyRead}:${today}:${ids}:${gsrIds}:${range?.start}:${range?.end}`
  const [state, setState] = useState({ key: null, entries: [], error: null })
  const [mtd, setMtd] = useState({ key: null, rows: [], error: null })
  const revenueLocations = locations.filter(site => !companyRead || site.id === revenueSiteId)
  const metricKey = range?.start && range?.end ? JSON.stringify([key, revenueLocations.map(site => site.id).sort()]) : null
  const [revenueData, setRevenueData] = useState(null)
  const [gsr, setGsr] = useState({ key: null, rows: [], error: null })
  // Hourly log changes affect local calculations below, not the Budget/GSR query scope.
  // Independent report refreshes keep the server reads up to date.
  useEffect(() => {
    let live = true
    if (!ids || !isMtdRange(range)) return
    async function load() {
      if (companyRead) {
        try {
          const entries = await loadDashboardMtd(supabase, manualLocations, range, completedCutoff(range, today))
          if (live) setState({ key, entries, error: null })
        } catch (error) {
          if (live) setState({ key, entries: [], error: error.message })
        }
        return
      }
      const entries = []
      for (let offset = 0;; offset += 1000) {
        const { data, error } = await supabase.from('budget_daily_entries').select('*')
          .in('location_id', ids.split(',')).gte('entry_date', shiftDate(range.start, 1))
          .lte('entry_date', shiftDate(range.end, 1)).order('entry_date').order('location_id').range(offset, offset + 999)
        if (error) { if (live) setState({ key, entries: [], error: 'Budget Tracking totals could not be loaded.' }); return }
        entries.push(...(data || []))
        if (!data || data.length < 1000) break
      }
      if (live) setState({ key, entries, error: null })
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { live = false; stop() }
  }, [key])
  useEffect(() => {
    let live = true
    if (!gsrIds || !isMtdRange(range)) return
    async function load() {
      try {
        const rows = await loadDashboardDrbGsr(supabase, gsrSites, range, completedCutoff(range, today))
        if (live) setGsr({ key, rows, error: null })
      } catch (error) {
        if (live) setGsr({ key, rows: [], error: error.message })
      }
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { live = false; stop() }
  }, [key])
  useEffect(() => {
    let live = true
    if (!range?.start || !range?.end) return
    async function load() {
      try {
        const rows = await readPosMtd(supabase, locations, range.start, range.end)
        if (live) setMtd({ key, rows, error: null })
      } catch (error) {
        if (live) setMtd({ key, rows: [], error: error.message })
      }
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { live = false; stop() }
  }, [key, financialReporting])
  useEffect(() => {
    if (!metricKey || !locations.length) return
    let live = true
    const end = gsrReporting ? completedCutoff(range, today) : range.end
    async function load() {
      const results = await Promise.allSettled([
        readDailyPosMetrics(supabase, companyRead && gsrReporting ? locations : revenueLocations, range.start, end, companyRead && gsrReporting),
        readBudgetRevenueEntries(supabase, revenueLocations, range.start, end,
          '*'),
      ])
      if (live) setRevenueData({ key: metricKey, results })
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { live = false; stop() }
  }, [metricKey])
  // One company-wide completed business date; never append today's partial logs.
  const manualIds = new Set(manualLocations.map(location => location.id))
  const result = selectPerformanceSources(logs.filter(row => manualIds.has(row.location_id)),
    state.key === key ? state.entries : [], manualLocations, range, today)
  const rows = (gsr.key === key ? gsr.rows : []).map(row => ({ ...row }))
  const drbReviews = selectPerformanceSources(logs.filter(row => !manualIds.has(row.location_id)),
    [], gsrSites.map(site => ({ ...site, show_budget_tracking: false })), range, today).totals
  const reviews = new Map(drbReviews.map(row => [`${row.location_id}:${row.log_date}`, row.google_reviews]))
  for (const row of rows) row.google_reviews = reviews.get(`${row.location_id}:${row.log_date}`)
  const cutoff = gsrSites.length ? completedCutoff(range, today) : null
  const notes = gsrSites.map(site => {
    const days = rows.filter(row => row.location_id === site.id && Number.isInteger(row.memberships_sold)).length
    const expected = Math.max(0, (Date.parse(cutoff) - Date.parse(range.start)) / 86400000 + 1)
    return { id: site.id, name: site.name, complete: days === expected,
      message: `DRB GSR membership coverage: ${days}/${expected} days.` }
  })
  const checkpoints = mtd.key === key ? mtd.rows : []
  const revenueResult = revenueData?.key === metricKey ? revenueData?.results : null
  const revenueRange = { start: range?.start, end: cutoff ?? result.cutoff }
  const revenueBySite = gsrReporting && metricKey ? new Map(revenueLocations.map(location => {
    const parts = selectFinancialRevenue({
      location, range: revenueRange, checkpoints, useBudgetMtd: true,
      records: revenueResult?.[0].value, entries: revenueResult?.[1].value,
    })
    return [location.id, summarizeFinancialRevenue(parts, Math.max(0, revenuePartDays(revenueRange)))]
  })) : null
  const activityRecords = revenueResult?.[0].value ?? []
  const financialEntries = revenueResult?.[1].value ?? []
  const scope = gsrReporting ? revenueRange : range
  const activeLocations = (companyRead && gsrReporting ? locations : revenueLocations).filter(site => activityRecords.some(row => row.location_id === site.id) ||
    checkpoints.some(row => row.location_id === site.id))
  const authoritative = new Set(activeLocations.map(site => site.id))
  const activeMtd = isMtdRange(range)
  const fallbackBudget = activeLocations.flatMap(loc => {
    const entry = (state.key === key ? state.entries : []).filter(row => row.location_id === loc.id)
      .sort((a,b) => b.entry_date.localeCompare(a.entry_date))[0]
    return entry ? [{ loc, entry, rev: { reported: {} } }] : []
  })
  const inputs = { locations: activeLocations, records: activityRecords, checkpoints, entries: financialEntries,
    logs, goals: [], budgetRows: fallbackBudget }
  const siteReports = scope?.start && scope.end >= scope.start ? buildSitePerformance({
    ...inputs, range: scope, budgetMode: activeMtd ? 'mtd' : 'daily', includeProvisional,
  }) : []
  const dailyReports = scope?.start && scope.end >= scope.start ? buildSitePerformance({
    ...inputs, checkpoints: checkpoints.filter(row => row.period_kind === 'daily'),
    range: { ...scope, preset: 'custom' }, budgetRows: [], budgetMode: 'daily', includeProvisional,
  }) : []
  const selected = selectedFinancialInputs(siteReports)
  const sourceNotes = [...result.notes, ...notes].filter(note => !selected.has(note.id))
  for (const site of locations) {
    const totals = selected.get(site.id)
    if (!totals || !Object.keys(totals).length) continue
    const through = totals.conversion?.through ?? totals.tw?.through ?? totals.revenue?.through
    sourceNotes.push({ id: site.id, name: site.name, complete: through === (cutoff ?? result.cutoff),
      message: through ? `Financial reporting through ${through}.` : 'Financial reporting has partial coverage.' })
  }
  const dayKey = row => row.location_id + ':' + row.log_date
  const reviewsByDay = new Map(toDayTotals(logs, locations).map(row => [dayKey(row), row.google_reviews]))
  for (const row of result.daily) if (row.google_reviews != null) reviewsByDay.set(dayKey(row), row.google_reviews)
  const siteDaily = siteActivityRows(dailyReports, { includeReviews: false }).map(row => ({
    ...row, google_reviews: reviewsByDay.get(dayKey(row)),
  }))
  const daily = [...result.daily, ...rows].filter(row => !authoritative.has(row.location_id)).concat(siteDaily)
  const totals = [...result.totals, ...rows].filter(row => !authoritative.has(row.location_id)).concat(siteActivityRows(siteReports))
  return { ...result, active: result.active || !!gsrIds || authoritative.size > 0, gsrReporting, cutoff: cutoff ?? result.cutoff,
    financialInputs: selected, revenueBySite, authoritativeSites: authoritative,
    provisionalCheckpoints: provisionalPerformanceRows(checkpoints, cutoff ?? result.cutoff),
    totals, daily, notes: sourceNotes,
    loading: !!range?.start && !!range?.end && locations.length > 0 && mtd.key !== key || result.active && state.key !== key || !!gsrIds && gsr.key !== key || !!metricKey && locations.length > 0 && revenueData?.key !== metricKey,
    error: (state.key === key && state.error) || (gsr.key === key && gsr.error) || (mtd.key === key && mtd.error) || revenueResult?.find(item => item.status === 'rejected')?.reason.message || null }
}
