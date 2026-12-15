import { budgetUsed, withLabor } from './meetingAgendaTools.js'
import { payrollWeek, productivity } from '../utils/weeklyPayroll'
import { addChecklistDays } from '../utils/checklistCompliance.js'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import useSitePerformanceSources from '../hooks/useSitePerformanceSources'
import useBudgetReport from '../hooks/useBudgetReport'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { completedDvtRange, sitePerformanceDvtMetrics, sitePerformanceDvtPeriodTarget, sitePerformanceDvtRatios } from '../utils/dvtMetricAuthority'
import useSitePerformanceReportData from '../hooks/useSitePerformanceReportData'
import { performanceBand } from './marketTargets.js'
import { pct1 } from '../utils/budgetMath'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows.js'
import { fetchDailyEntryCompliance } from '../utils/dailyEntryCompliance.js'
import { buildSitePerformance } from '../utils/sitePerformance.js'
import { fetchChecklistCompliance, summarizeCompliance, buildComplianceRows } from '../utils/checklistCompliance.js'
import { marketPerformanceRows, marketChecklistTables } from './marketSnapshot.js'
import { MarketPerformance, MarketCompliance, MarketReportInformation } from './MarketSnapshotTables'
import { meetingRanges } from './meetingModel.js'

const noSites = []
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
    {row && <div className="tm-kpi-scale grid min-w-0 gap-2 sm:grid-cols-2 lg:grid-cols-4">
      {gmGroups.map(([label, fields], index) => (
        <div key={label} className={`min-w-0 rounded-md border border-slate-200 p-2 dark:border-tm-dark-border ${index === 0 ? 'sm:col-span-2' : ''}`}>
          <h5 className="mb-1 text-sm font-semibold">{label}</h5>
          <dl className={index === 0 ? 'grid grid-cols-2 gap-x-3' : ''}>
            {fields.map(([key, name, type]) => {
              const value = row.values[key]
              const formatted = value == null ? '—' : type === 'money' ? money.format(value) : type ? pct1(value) : number.format(value)
              const band = performanceBand(key, value)
              return <div key={key} className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-2 border-t border-slate-100 py-1 text-xs dark:border-tm-dark-border">
                <dt>{name}</dt><dd data-band={band} className="shrink-0 rounded px-1.5 font-semibold tabular-nums">{formatted}</dd>
              </div>
            })}
          </dl>
        </div>
      ))}
    </div>}
  </section>
}

function CaptureMarketPeriod({ locations, range: requested, capture, friday }) {
  const { profile } = useAuth()
  const authority = useSitePerformanceDvt(locations, requested, profile?.id)
  const effectiveEnd = friday && authority.data?.enabled ? completedDvtRange(requested, authority.data).end : requested.end
  const range = useMemo(() => ({ ...requested, end: effectiveEnd }), [requested, effectiveEnd])
  const canReadPos = profile?.role === 'admin'
  const budgetSites = useMemo(() => locations.filter(site => site.show_budget_tracking), [locations])
  const preset = range.label === 'MTD' && range.end >= range.start ? 'month_to_date' : 'custom'
  const { supported, reportingDate } = completedBudgetReportPeriod({ ...range, preset }, locations)
  const budget = useBudgetReport(budgetSites, supported ? reportingDate : null)
  const sources = useSitePerformanceSources(locations, range, canReadPos, supported && !budget.error, true, !canReadPos)
  useEffect(() => {
    if (authority.error || (friday && authority.data && (!authority.data.enabled || !authority.data.completed_through || range.end < range.start))) {
      capture(previous => previous?.sourceError ? previous : { ...range, rows: [], warnings: ['Official reporting source unavailable.'], sourceError: true })
      return
    }
    if (!authority.data || !sources || range.end < range.start || (supported && budget.loading)) return
    const sites = buildSitePerformance({
      ...sources, locations, range: { ...range, preset },
      budgetRows: supported && !budget.error ? budget.rows : [],
      includeProvisional: !friday, budgetMode: supported ? 'mtd' : 'daily',
      entries: supported && !budget.error ? budget.entries : sources.entries,
      membershipEntries: sources.entries,
    })
    const warnings = [...sources.errors, ...(supported && budget.error ? [budget.error] : [])]
    const official = authority.data.enabled ? authority.data : null
    const period = { ...range, warnings, ...(official ? { officialSourceAt: official.source_at, ...(friday ? { dataThrough: range.end } : {}) } : {}),
      rows: marketPerformanceRows(sites, range, official) }
    capture(previous => JSON.stringify(previous) === JSON.stringify(period) ? previous : period)
  }, [sources, locations, range, capture, friday, preset, supported, budget.loading, budget.rows, budget.entries, budget.error, authority.data, authority.error])
  return null
}

function CaptureLabor({ date, locations, save, market = false }) {
  const { profile } = useAuth()
  const range = useMemo(() => payrollWeek(date), [date])
  const authority = useSitePerformanceDvt(market ? noSites : locations, range, profile.id)
  const site = locations[0]?.id
  const [revision, setRevision] = useState(0)
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!site) return
    let active = true
    async function load() {
      try {
        const { data, error } = await supabase.rpc('meeting_labor_hours', { p_sites: locations.map(l => l.id), p_end: range.end })
        if (active) setResult({ revision, error: !!error, data: error ? null : data })
      } catch { if (active) setResult({ revision, error:true }) }
    }
    load()
    return () => { active = false }
  }, [site, range.end, revision, locations])
  useEffect(() => {
    if (!result || result.revision !== revision) return
    if (market) {
      save(old => old?.range === range && old.data === result.data && old.error === result.error ? old : { range, data: result.data, error: result.error })
      return
    }
    if (!result.data?.[site]) {
      save({ ...range, status: result.error ? 'Unavailable' : 'Pending import' })
      return
    }
    if (!authority.data && !authority.error) return
    const { hours, overtime, budget } = result.data[site]
    const metric = authority.data && sitePerformanceDvtMetrics(authority.data.byId.get(site), range).tw
    const next = { ...range, hours, overtime, budget, carsPerHour: productivity(metric, hours) }
    save(old => JSON.stringify(old) === JSON.stringify(next) ? old : next)
  }, [range, site, result, revision, authority.data, authority.error, save, market])
  return <button type="button" className="rounded border px-3 py-2 text-sm"
    onClick={() => { save(null); setRevision(value => value + 1); authority.refresh() }}>Refresh labor</button>
}

function LaborSummary({ labor }) {
  const used = budgetUsed([labor])
  return <section className="rounded-lg border p-3">
    <h4 className="font-bold">Wash labor · {labor.start} through {labor.end}</h4>
    {labor.status ? <p>{labor.status}</p> : <dl className="grid gap-2 sm:grid-cols-3">
      {[['Total labor hours',labor.hours],['Overtime hours',labor.overtime],['Cars per labor hour',labor.carsPerHour]]
        .map(([label,value]) => <div key={label}><dt>{label}</dt>
          <dd className="text-xl font-semibold">{value == null ? '—' : value.toFixed(2)}</dd></div>)}
      {Object.hasOwn(labor, 'budget') && <div><dt>% budgeted labor hours used</dt>
        <dd className="text-xl font-semibold">{used == null ? 'N/A' : (used * 100).toFixed(1) + '%'}</dd>
        {used != null && <dd>of {labor.budget.toFixed(2)} budgeted hours</dd>}</div>}
    </dl>}
  </section>
}

export function SnapshotView({ snapshot, interactive = false, part }) {
  const marketLayout = ['market-v1', 'market-v2', 'friday-v3'].includes(snapshot.layout)
  const compliance = <>{snapshot.marketCompliance?.map(table => <MarketCompliance key={table.title || table.cadence} table={table} interactive={interactive} />)}
    {snapshot.complianceError && <p role="status" className="text-sm">{snapshot.complianceError}</p>}</>
  if (part === 'compliance') return compliance
  return <div className="space-y-3">
    {!part && snapshot.layout === 'friday-v3' && compliance}
    {snapshot.layout === 'gm-performance-v1' && snapshot.labor && <LaborSummary labor={snapshot.labor} />}
    {marketLayout && <MarketReportInformation revised={snapshot.layout !== 'market-v1'} friday={snapshot.layout === 'friday-v3'} />}
    {(snapshot.periods || []).map(period => marketLayout
      ? <MarketPerformance key={period.label} period={period} legacy={snapshot.layout === 'market-v1'} />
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
    {!part && snapshot.layout !== 'friday-v3' && compliance}
    {snapshot.compliance?.map(item => <p key={item.cadence} className="text-sm">
      {item.cadence === 'daily' ? 'Daily checklist' : 'Weekly checklist'} compliance: {item.submitted}/{item.expected} complete periods
    </p>)}
  </div>
}

function Comparison({ locations, ranges, friday, labor }) {
  const [first, setFirst] = useState(null)
  const [second, setSecond] = useState(null)
  return <>
    <p>All reporting locations available to you. Only the selected market is saved and shared.</p>
    <CaptureMarketPeriod locations={locations} range={ranges[0]} friday={friday} capture={setFirst} />
    {ranges[1].end >= ranges[1].start && <CaptureMarketPeriod locations={locations} range={ranges[1]} friday={friday} capture={setSecond} />}
    {(!first || !labor) && <p role="status">Loading locations…</p>}
    {first && labor && <MarketPerformance period={withLabor(first, labor, true)} />}
    {second && <MarketPerformance period={{ ...second, rows: second.rows.map(row => row.total ? { ...row, label: 'All locations' } : row) }} />}
  </>
}

export default function MeetingSnapshot({ kind, date, locations, onCapture, between, renderMarket }) {
  const ranges = useMemo(() => meetingRanges(kind, date, locations), [kind, date, locations])
  const [labor, setLabor] = useState(null)
  const { locations: directory } = useAuth()
  const [all, setAll] = useState(false)
  const reporting = useMemo(() => (directory || []).filter(site => !site.exclude_from_reporting), [directory])
  const first = ranges[0]
  const market = kind !== 'one_on_one'
  const friday = kind === 'friday'
  const [retry, setRetry] = useState(0)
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
    const previousWeek = friday ? { start: addChecklistDays(first.start, -7), end: addChecklistDays(first.start, -1) } : null
    const checklistRange = previousWeek ? { start: previousWeek.start, end: first.end } : first
    Promise.all([fetchChecklistCompliance(supabase, checklistRange), entries]).then(([data, morning]) => {
      if (!active) return
      if (market) {
        setCompliance({
          marketCompliance: friday ? [
            ...marketChecklistTables(data, locations, first, morning.data ?? null, ['daily']),
            ...marketChecklistTables(data, locations, previousWeek, null, ['weekly'], 'prior')
              .map(table => ({ ...table, title: 'Last week · Weekly Checklist Compliance' })),
            ...marketChecklistTables(data, locations, first, null, ['weekly'], 'progress')
              .map(table => ({ ...table, title: 'Current week · Weekly Checklist Progress' })),
          ] : marketChecklistTables(data, locations, first, morning.data ?? null),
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
    }).catch(error => {
      if (active) setCompliance({
        complianceError: error.message || 'Checklist compliance could not be loaded for this snapshot.',
      })
    })
    return () => { active = false }
  }, [market, friday, first, locations, retry])
  const snapshot = useMemo(() => ({
    layout: friday ? 'friday-v3' : market ? 'market-v2' : 'gm-performance-v1',
    ...(!market && labor ? { labor } : {}),
    periods: [market ? withLabor(firstPeriod, labor) : firstPeriod, secondPeriod].filter(Boolean), ...compliance,
  }), [market, friday, firstPeriod, secondPeriod, compliance, labor])
  useEffect(() => {
    if (!labor) onCapture(null)
    else if (firstPeriod && secondPeriod && compliance) onCapture(snapshot)
  }, [firstPeriod, secondPeriod, compliance, snapshot, onCapture, market, labor])
  const compliancePanel = market && <>
      <h3 className="font-bold">Checklist Compliance</h3>
      <SnapshotView snapshot={snapshot} interactive part="compliance" />
      {compliance?.complianceError && <button type="button" className="rounded border px-3 py-2 text-sm"
        onClick={() => setRetry(value => value + 1)}>Retry checklist compliance</button>}
  </>
  const kpiPanel = market && <>
      <h3 className="font-bold">{friday ? 'WTD and MTD Performance' : 'Last Week and MTD KPIs'}</h3>
      <label className="flex items-center gap-2">KPI locations
        <select className="rounded border p-2 dark:bg-tm-dark-card" value={all ? 'all' : 'market'} onChange={event => { setLabor(null); setAll(event.target.value === 'all') }}>
          <option value="market">This market</option><option value="all">All locations</option>
        </select>
      </label>
      {labor?.error && <p role="alert">Market labor unavailable. Refresh labor to retry.</p>}
      {all ? <Comparison locations={reporting} labor={labor} ranges={ranges} friday={friday} /> :
        <SnapshotView snapshot={snapshot} interactive part="performance" />}
  </>
  const Period = market ? CaptureMarketPeriod : CaptureGmPeriod
  return <div className="space-y-2">
    {date && <CaptureLabor market={market} date={date} locations={all ? reporting : locations} save={setLabor} />}
    <Period locations={locations} range={first} friday={friday} capture={setFirstPeriod} />
    <Period locations={locations} range={ranges[1]} friday={friday} capture={setSecondPeriod} />
    {(!firstPeriod || !secondPeriod || !compliance || !labor) && <p role="status">Loading performance and checklist coverage…</p>}
    {market ? (renderMarket ? renderMarket(compliancePanel, kpiPanel) : <>{compliancePanel}{between}{kpiPanel}</>) : <SnapshotView snapshot={snapshot} interactive />}
  </div>
}
