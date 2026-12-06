import { selectFinancialRevenue, summarizeFinancialRevenue, revenuePartDays } from '../utils/financialRevenue.js'
import { readBudgetRevenueEntries, readDailyPosRevenue } from '../utils/financialRevenueRead.js'
import { provisionalPerformanceRows, readPosMtd } from '../utils/posMtd.js'
import { applyDashboardCheckpoints, checkpointInputs } from '../utils/sitePerformance.js'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { shiftDate } from '../utils/budgetRevenue.js'
import { isMtdRange, selectPerformanceSources, commonReportingToday, completedCutoff } from '../utils/budgetPerformanceSource.js'
import { isDrbLocation } from '../utils/dailyPosImport.js'
import { loadDashboardDrbGsr, loadDashboardMtd } from '../utils/dashboardMtdRead.js'
import { watchBudgetReport } from '../utils/budgetReportRefresh.js'

export default function useBudgetPerformance(logs, locations, range, { companyRead = false, gsrReporting = false, financialReporting = gsrReporting, revenueSiteId = null } = {}) {
  const gsrSites = gsrReporting && isMtdRange(range) ? locations.filter(isDrbLocation) : []
  const gsrIds = gsrSites.map(l => l.id).sort().join(',')
  const manualLocations = gsrSites.length ? locations.filter(l => !isDrbLocation(l)) : locations
  const ids = manualLocations.filter(l => l.show_budget_tracking).map(l => l.id).sort().join(',')
  const today = commonReportingToday(locations)
  const key = `${companyRead}:${today}:${ids}:${gsrIds}:${range?.start}:${range?.end}`
  const [state, setState] = useState({ key: null, entries: [], error: null })
  const [mtd, setMtd] = useState({ key: null, rows: [], error: null })
  const revenueLocations = locations.filter(site => !companyRead || site.id === revenueSiteId)
  const revenueKey = gsrReporting && isMtdRange(range)
    ? JSON.stringify([key, revenueLocations.map(site => site.id).sort()]) : null
  const [revenueData, setRevenueData] = useState(null)
  const [gsr, setGsr] = useState({ key: null, rows: [], error: null })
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
  }, [key, logs])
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
  }, [key, logs])
  useEffect(() => {
    let live = true
    if (!financialReporting || !isMtdRange(range)) return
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
    if (!revenueKey || !revenueLocations.length) return
    let live = true
    const end = completedCutoff(range, today)
    async function load() {
      const results = await Promise.allSettled([
        readDailyPosRevenue(supabase, revenueLocations, range.start, end),
        readBudgetRevenueEntries(supabase, revenueLocations, range.start, end,
          'location_id,entry_date,yesterday_total_revenue,mtd_revenue_actual'),
      ])
      if (live) setRevenueData({ key: revenueKey, results })
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { live = false; stop() }
  }, [revenueKey])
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
  const selected = checkpointInputs(checkpoints, locations, range?.start, cutoff ?? result.cutoff)
  const revenueResult = revenueData?.key === revenueKey ? revenueData?.results : null
  const revenueRange = { start: range?.start, end: cutoff ?? result.cutoff }
  const revenueBySite = revenueKey ? new Map(revenueLocations.map(location => {
    const parts = selectFinancialRevenue({
      location, range: revenueRange, checkpoints, useBudgetMtd: true,
      records: revenueResult?.[0].value, entries: revenueResult?.[1].value,
    })
    return [location.id, summarizeFinancialRevenue(parts, Math.max(0, revenuePartDays(revenueRange)))]
  })) : null
  const sourceNotes = [...result.notes, ...notes].filter(note => !selected.has(note.id))
  for (const site of locations) {
    const totals = selected.get(site.id)
    if (!totals) continue
    const through = totals.conversion?.through ?? totals.tw?.through ?? totals.revenue?.through
    sourceNotes.push({ id: site.id, name: site.name, complete: through === (cutoff ?? result.cutoff),
      message: `Financial MTD through ${through}.` })
  }
  return { ...result, active: result.active || !!gsrIds || selected.size > 0, gsrReporting, cutoff: cutoff ?? result.cutoff,
    financialInputs: selected, revenueBySite,
    provisionalCheckpoints: provisionalPerformanceRows(checkpoints, cutoff ?? result.cutoff),
    totals: applyDashboardCheckpoints([...result.totals, ...rows], selected), daily: [...result.daily, ...rows],
    notes: sourceNotes, loading: result.active && state.key !== key || !!gsrIds && gsr.key !== key,
    error: (state.key === key && state.error) || (gsr.key === key && gsr.error) || (mtd.key === key && mtd.error) || revenueResult?.find(item => item.status === 'rejected')?.reason.message || null }
}
