import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import useSitePerformanceSources from '../hooks/useSitePerformanceSources'
import useBudgetReport from '../hooks/useBudgetReport'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { summarizeOfficialPerformance } from '../utils/dvtMetricAuthority'
import { shiftDate } from '../utils/budgetRevenue.js'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows.js'
import { fetchDailyEntryCompliance } from '../utils/dailyEntryCompliance.js'
import { buildSitePerformance, summarizeSitePerformance } from '../utils/sitePerformance.js'
import { fetchChecklistCompliance, summarizeCompliance, buildComplianceRows } from '../utils/checklistCompliance.js'
import { marketPerformanceRows, marketChecklistTables } from './marketSnapshot.js'
import { MarketPerformance, MarketCompliance, MarketReportInformation } from './MarketSnapshotTables'
import { meetingRanges } from './meetingModel.js'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const number = new Intl.NumberFormat('en-US')
const metrics = [['revenue', 'Revenue', money], ['tw', 'Washes', number], ['ms', 'Membership sales', number], ['rpc', 'RPC', money], ['gr', 'Reviews', number], ['rating', 'Review Rating', number]]

function CapturePeriod({ locations, range, capture, market }) {
  const { profile } = useAuth()
  const canReadPos = profile?.role === 'admin'
  const month = range.label === 'MTD' && range.end >= range.start
  const budgetSites = useMemo(() => locations.filter(site => site.show_budget_tracking), [locations])
  const preset = month ? 'month_to_date' : 'custom'
  const { supported, reportingDate } = completedBudgetReportPeriod({ ...range, preset }, locations)
  const useMtdBudget = market ? supported : month
  const budget = useBudgetReport(budgetSites, useMtdBudget ? (market ? reportingDate : shiftDate(range.end, 1)) : null)
  const sources = useSitePerformanceSources(locations, range, canReadPos, market && useMtdBudget && !budget.error, market, !canReadPos)
  const authority = useSitePerformanceDvt(locations, range, profile?.id)
  useEffect(() => {
    if (authority.error) {
      capture(previous => previous?.sourceError ? previous : { ...range, rows: [], warnings: ['Official reporting source unavailable.'], sourceError: true })
      return
    }
    if (!authority.data || !sources || range.end < range.start || (useMtdBudget && budget.loading)) return
    const sites = buildSitePerformance({
      ...sources, locations,
      range: { ...range, preset },
      budgetRows: useMtdBudget && !budget.error ? budget.rows : [],
      ...(market ? {
        includeProvisional: true, budgetMode: useMtdBudget ? 'mtd' : 'daily',
        entries: useMtdBudget && !budget.error ? budget.entries : sources.entries,
        membershipEntries: sources.entries,
      } : {}),
    })
    const row = (label, list) => {
      const values = summarizeSitePerformance(list)
      const official = authority.data.enabled && summarizeOfficialPerformance(authority.data, list.map(site => site.location.id), range)
      return {
        label, values: Object.fromEntries(metrics.map(([key]) => [key, official ? official[key].value : values[key] ?? null])),
        imported: list.reduce((sum, site) => sum + site.imported, 0),
        expected: list.reduce((sum, site) => sum + site.expected, 0),
        revenueDays: official ? official.revenue.coveredDays : values.coverage.revenue.days,
      }
    }
    const warnings = [...sources.errors, ...(useMtdBudget && budget.error ? [budget.error] : [])]
    const period = { ...range, warnings, ...(authority.data.enabled ? { officialSourceAt: authority.data.source_at } : {}), rows: market
      ? marketPerformanceRows(sites, range, authority.data.enabled ? authority.data : null)
      : [
      ...(sites.length > 1 ? [row('Market total', sites)] : []),
      ...sites.map(site => row(site.location.name, [site])),
    ] }
    capture(previous => JSON.stringify(previous) === JSON.stringify(period) ? previous : period)
  }, [sources, locations, range, capture, preset, market, useMtdBudget, budget.loading, budget.rows, budget.entries, budget.error, authority.data, authority.error])
  return null
}

export function SnapshotView({ snapshot }) {
  return <div className="space-y-3">
    {['market-v1', 'market-v2'].includes(snapshot.layout) && <MarketReportInformation revised={snapshot.layout === 'market-v2'} />}
    {(snapshot.periods || []).map(period => ['market-v1', 'market-v2'].includes(snapshot.layout)
      ? <MarketPerformance key={period.label} period={period} /> : <div key={period.label} className="space-y-1">
      <h4 className="font-bold">{period.label} <span className="text-sm font-normal">{period.start} through {period.end}</span></h4>
      {period.officialSourceAt && <p className="text-sm">Official DVT · {new Date(period.officialSourceAt).toLocaleString()}</p>}
      {period.warnings.map(warning => <p key={warning} role="status" className="text-sm text-amber-800 dark:text-amber-300">{warning}</p>)}
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-left text-sm">
          <thead><tr><th scope="col" className="p-2">Location</th>
            {metrics.map(([key, label]) => <th key={key} scope="col" className="p-2">{label}</th>)}
            <th scope="col" className="p-2">Coverage</th></tr></thead>
          <tbody>{period.rows.map(row => <tr key={row.label} className="border-t border-slate-200 dark:border-tm-dark-border">
            <th scope="row" className="p-2 font-semibold">{row.label}</th>
            {metrics.map(([key, , format]) => <td className="p-2" key={key}>{row.values[key] == null ? '—' : format.format(row.values[key])}</td>)}
            <td className="p-2">{!period.officialSourceAt && `${row.imported}/${row.expected} POS · `}{row.revenueDays}/{row.expected} revenue days</td>
          </tr>)}</tbody>
        </table>
      </div>
    </div>)}
    {snapshot.marketCompliance?.map(table => <MarketCompliance key={table.cadence} table={table} />)}
    {snapshot.compliance?.map(item => <p key={item.cadence} className="text-sm">
      {item.cadence === 'daily' ? 'Daily checklist' : 'Weekly checklist'} compliance: {item.submitted}/{item.expected} complete periods
    </p>)}
    {snapshot.complianceError && <p role="status" className="text-sm">{snapshot.complianceError}</p>}
  </div>
}

export default function MeetingSnapshot({ kind, date, locations, onCapture }) {
  const ranges = useMemo(() => meetingRanges(kind, date, locations), [kind, date, locations])
  const first = ranges[0]
  const market = kind !== 'one_on_one'
  const blank = range => range.end < range.start ? { ...range, rows: [], warnings: ['No completed business dates in this period.'] } : null
  const [firstPeriod, setFirstPeriod] = useState(() => blank(ranges[0]))
  const [secondPeriod, setSecondPeriod] = useState(() => blank(ranges[1]))
  const [compliance, setCompliance] = useState(null)
  useEffect(() => {
    if (first.end < first.start) {
      setCompliance(market ? {
        marketCompliance: marketChecklistTables({ locations: [], submissions: [] }, locations, first),
        complianceError: 'No completed business dates are available for checklist scoring.',
      } : { complianceError: 'No completed business dates are available for checklist scoring.' })
      return
    }
    let active = true
    const entries = market ? fetchDailyEntryCompliance(supabase, locations.filter(site => !site.exclude_from_reporting), first)
      .then(data => ({ data }), error => ({ error: error.message })) : Promise.resolve({})
    Promise.all([fetchChecklistCompliance(supabase, first), entries]).then(([data, morning]) => {
      if (!active) return
      if (market) {
        setCompliance({
          marketCompliance: marketChecklistTables(data, locations, first, morning.data ?? null),
          ...(morning.error ? { complianceError: morning.error } : {}),
        })
        return
      }
      const ids = new Set(locations.map(site => site.id))
      const scoped = { ...data, locations: data.locations.filter(site => ids.has(site.id)) }
      setCompliance({ compliance: ['daily','weekly'].map(cadence => {
        const rows = buildComplianceRows(scoped, cadence, first)
        const total = summarizeCompliance(rows)
        return { cadence, submitted: total.complete, expected: total.total }
      }) })
    }).catch(() => {
      if (active) setCompliance({
        ...(market ? { marketCompliance: marketChecklistTables({ locations: [], submissions: [] }, locations, first) } : {}),
        complianceError: 'Checklist compliance could not be loaded for this snapshot.',
      })
    })
    return () => { active = false }
  }, [market, first, locations])
  const snapshot = useMemo(() => ({
    ...(market ? { layout: 'market-v2' } : {}),
    periods: [firstPeriod, secondPeriod].filter(Boolean), ...compliance,
  }), [market, firstPeriod, secondPeriod, compliance])
  useEffect(() => {
    if (firstPeriod && secondPeriod && compliance) onCapture(snapshot)
  }, [firstPeriod, secondPeriod, compliance, snapshot, onCapture])
  return <div className="space-y-2">
    <CapturePeriod locations={locations} range={first} market={market} capture={setFirstPeriod} />
    <CapturePeriod locations={locations} range={ranges[1]} market={market} capture={setSecondPeriod} />
    {(!firstPeriod || !secondPeriod || !compliance) && <p role="status">Loading POS, Budget Tracker and checklist coverage…</p>}
    <SnapshotView snapshot={snapshot} />
  </div>
}
