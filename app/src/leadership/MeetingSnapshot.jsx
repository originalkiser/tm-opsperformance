import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import useSitePerformanceSources from '../hooks/useSitePerformanceSources'
import useBudgetReport from '../hooks/useBudgetReport'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { completedDvtRange, sitePerformanceDvtMetrics, sitePerformanceDvtPeriodTarget, sitePerformanceDvtRatios } from '../utils/dvtMetricAuthority'
import useSitePerformanceReportData from '../hooks/useSitePerformanceReportData'
import { convTextCls, pmixTextCls } from '../utils/metricColors'
import { pct1 } from '../utils/budgetMath'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows.js'
import { fetchDailyEntryCompliance } from '../utils/dailyEntryCompliance.js'
import { buildSitePerformance } from '../utils/sitePerformance.js'
import { fetchChecklistCompliance, summarizeCompliance, buildComplianceRows } from '../utils/checklistCompliance.js'
import { marketPerformanceRows, marketChecklistTables } from './marketSnapshot.js'
import { MarketPerformance, MarketCompliance, MarketReportInformation } from './MarketSnapshotTables'
import { meetingRanges } from './meetingModel.js'

const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const number = new Intl.NumberFormat('en-US')
const metrics = [['revenue', 'Revenue', money], ['tw', 'Washes', number], ['ms', 'Membership sales', number], ['rpc', 'RPC', money], ['gr', 'Reviews', number], ['rating', 'Review Rating', number]]

const gmGroups = [
  ['Wash Volume & Product Mix', [
    ['tw', 'Total Washes'], ['opp', 'Retail Washes'], ['retailMix', 'Retail P-Mix', 'pmix'],
    ['mw', 'Member Washes'], ['p_mix', 'Membership Sold P-Mix', 'pmix'], ['conversion', 'Conversion %', 'conversion'],
  ]],
  ['Revenue Performance', [
    ['revenue', 'Total Revenue', 'money'], ['target', 'Revenue Goal', 'money'], ['comparison', 'Revenue vs. Goal (%)', 'variance'],
  ]],
  ['Membership Health', [
    ['members', 'Current Active Members'], ['memberGrowthPct', 'Member Growth %', 'percent'],
  ]],
]

function CaptureGmPeriod({ locations, range, capture }) {
  const { profile } = useAuth()
  const authority = useSitePerformanceDvt(locations, range, profile?.id)
  const effective = completedDvtRange(range, authority.data)
  const hasDates = authority.data?.completed_through && effective.end >= effective.start
  const { sites, sources } = useSitePerformanceReportData(hasDates ? locations : [], [], effective,
    false, authority.data?.completed_through, false, true)
  const site = locations[0]
  useEffect(() => {
    const save = period => capture(previous => JSON.stringify(previous) === JSON.stringify(period) ? previous : period)
    if (range.end < range.start) return
    if (authority.error) {
      save({ ...range, rows: [], warnings: ['Official reporting source unavailable.'], sourceError: true })
      return
    }
    if (!authority.data) return
    if (!hasDates) {
      save({ ...effective, rows: [], warnings: ['No completed business dates in this period.'] })
      return
    }
    if (!sites || !site) return
    const metrics = sitePerformanceDvtMetrics(authority.data.byId.get(site.id), effective)
    const target = sitePerformanceDvtPeriodTarget(metrics, sites[0])
    const values = Object.fromEntries(Object.entries(metrics).map(([key, metric]) => [key, metric.value]))
    values.target = target
    values.comparison = sitePerformanceDvtRatios(metrics, null, target).comparison.value
    save({ ...effective, officialSourceAt: authority.data.source_at, warnings: sources.errors,
      rows: [{ label: site.name, values, thresholds: site.metric_thresholds }] })
  }, [authority.data, authority.error, hasDates, effective.start, effective.end, range, site, sites, sources, capture])
  return null
}

function GmPerformance({ period }) {
  const row = period.rows[0]
  return <section className="space-y-2">
    <h4 className="font-semibold">{period.label}{period.end >= period.start &&
      <span className="ml-2 text-sm font-normal">{period.start} through {period.end}</span>}</h4>
    {period.warnings.map(warning => <p key={warning} role="status" className="text-sm">{warning}</p>)}
    {row && <div className="grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {gmGroups.map(([label, fields], index) => (
        <div key={label} className={`min-w-0 rounded-md border border-slate-200 p-2 dark:border-tm-dark-border ${index === 0 ? 'sm:col-span-2' : ''}`}>
          <h5 className="mb-1 text-sm font-semibold">{label}</h5>
          <dl className={index === 0 ? 'grid grid-cols-2 gap-x-3' : ''}>
            {fields.map(([key, name, type]) => {
              const value = row.values[key]
              const formatted = value == null ? '—' : type === 'money' ? money.format(value) : type ? pct1(value) : number.format(value)
              let color = ''
              if (value != null) {
                if (type === 'pmix') color = pmixTextCls(formatted, row.thresholds)
                if (type === 'conversion') color = convTextCls(formatted, row.thresholds)
                if (type === 'variance' && value > 0) color = 'text-green-700 dark:text-green-300'
                if (type === 'variance' && value < 0) color = 'text-red-600 dark:text-red-400'
              }
              return <div key={key} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 border-t border-slate-100 py-1 text-xs dark:border-tm-dark-border">
                <dt>{name}</dt><dd className={`shrink-0 font-semibold tabular-nums ${color}`}>{formatted}</dd>
              </div>
            })}
          </dl>
        </div>
      ))}
    </div>}
  </section>
}

function CaptureMarketPeriod({ locations, range, capture }) {
  const { profile } = useAuth()
  const canReadPos = profile?.role === 'admin'
  const budgetSites = useMemo(() => locations.filter(site => site.show_budget_tracking), [locations])
  const preset = range.label === 'MTD' && range.end >= range.start ? 'month_to_date' : 'custom'
  const { supported, reportingDate } = completedBudgetReportPeriod({ ...range, preset }, locations)
  const budget = useBudgetReport(budgetSites, supported ? reportingDate : null)
  const sources = useSitePerformanceSources(locations, range, canReadPos, supported && !budget.error, true, !canReadPos)
  const authority = useSitePerformanceDvt(locations, range, profile?.id)
  useEffect(() => {
    if (authority.error) {
      capture(previous => previous?.sourceError ? previous : { ...range, rows: [], warnings: ['Official reporting source unavailable.'], sourceError: true })
      return
    }
    if (!authority.data || !sources || range.end < range.start || (supported && budget.loading)) return
    const sites = buildSitePerformance({
      ...sources, locations, range: { ...range, preset },
      budgetRows: supported && !budget.error ? budget.rows : [],
      includeProvisional: true, budgetMode: supported ? 'mtd' : 'daily',
      entries: supported && !budget.error ? budget.entries : sources.entries,
      membershipEntries: sources.entries,
    })
    const warnings = [...sources.errors, ...(supported && budget.error ? [budget.error] : [])]
    const official = authority.data.enabled ? authority.data : null
    const period = { ...range, warnings, ...(official ? { officialSourceAt: official.source_at } : {}),
      rows: marketPerformanceRows(sites, range, official) }
    capture(previous => JSON.stringify(previous) === JSON.stringify(period) ? previous : period)
  }, [sources, locations, range, capture, preset, supported, budget.loading, budget.rows, budget.entries, budget.error, authority.data, authority.error])
  return null
}

export function SnapshotView({ snapshot, interactive = false }) {
  return <div className="space-y-3">
    {['market-v1', 'market-v2'].includes(snapshot.layout) && <MarketReportInformation revised={snapshot.layout === 'market-v2'} />}
    {(snapshot.periods || []).map(period => ['market-v1', 'market-v2'].includes(snapshot.layout)
      ? <MarketPerformance key={period.label} period={period} interactive={interactive} />
      : snapshot.layout === 'gm-performance-v1' ? <GmPerformance key={period.label} period={period} /> : <div key={period.label} className="space-y-1">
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
    {snapshot.marketCompliance?.map(table => <MarketCompliance key={table.cadence} table={table} interactive={interactive} />)}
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
    layout: market ? 'market-v2' : 'gm-performance-v1',
    periods: [firstPeriod, secondPeriod].filter(Boolean), ...compliance,
  }), [market, firstPeriod, secondPeriod, compliance])
  useEffect(() => {
    if (firstPeriod && secondPeriod && compliance) onCapture(snapshot)
  }, [firstPeriod, secondPeriod, compliance, snapshot, onCapture])
  const Period = market ? CaptureMarketPeriod : CaptureGmPeriod
  return <div className="space-y-2">
    <Period locations={locations} range={first} capture={setFirstPeriod} />
    <Period locations={locations} range={ranges[1]} capture={setSecondPeriod} />
    {(!firstPeriod || !secondPeriod || !compliance) && <p role="status">Loading performance and checklist coverage…</p>}
    <SnapshotView snapshot={snapshot} interactive />
  </div>
}
