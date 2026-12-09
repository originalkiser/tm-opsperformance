import useBudgetReport from './useBudgetReport'
import useSitePerformanceSources from './useSitePerformanceSources'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows'
import { buildPosPerformance, readPosTargets } from '../utils/posPerformance'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { watchBudgetReport } from '../utils/budgetReportRefresh'
import { buildSitePerformance } from '../utils/sitePerformance'

// The Reports table and AM evidence share source selection and metric construction.
export default function useSitePerformanceReportData(locations, scoringLocations, range, canReadPos, completedThrough = null, storeReporting = false, officialOnly = false) {
  const { reportingDate, businessDate, supported } = completedBudgetReportPeriod(
    range,
    scoringLocations.length ? scoringLocations : locations, undefined, completedThrough,
  )
  const report = useBudgetReport(scoringLocations, supported && (!officialOnly || locations.length) ? reportingDate : null, storeReporting)
  const sources = useSitePerformanceSources(officialOnly ? [] : locations, range, canReadPos, supported && !report.error, true)
  const ids = officialOnly ? locations.map(site => site.id).sort().join(',') : ''
  const key = JSON.stringify([ids, range.start, range.end])
  const [goals, setGoals] = useState(null)
  useEffect(() => {
    if (!ids || range.end < range.start) return
    let active = true
    let revision = 0
    const load = async () => {
      const request = ++revision
      let rows = [], errors = []
      try {
        rows = await readPosTargets(supabase, ids.split(',').map(id => ({ id })), range.start, range.end)
      } catch (error) {
        errors = [error.message]
      }
      if (active && request === revision) setGoals({ key, rows, errors })
    }
    load()
    const stop = watchBudgetReport(load)
    return () => { active = false; stop() }
  }, [key])
  if (officialOnly) {
    const current = goals?.key === key && !(supported && report.loading)
    const sites = current ? buildPosPerformance(locations, [], goals.rows, range.start, range.end).rows
      .map(site => ({ ...site, expected: site.missing.length })) : null
    return { report, sources: current ? goals : null, sites, reportingDate, businessDate, supported }
  }
  const sites = !sources || (supported && report.loading) ? null : buildSitePerformance({
    ...sources, locations, range, includeProvisional: true, budgetRows: report.rows, budgetMode: supported ? 'mtd' : 'daily',
    entries: supported && !report.error ? report.entries : sources.entries,
    membershipEntries: sources.entries, openingMemberships: sources.openingMemberships,
  })
  return { report, sources, sites, reportingDate, businessDate, supported }
}
