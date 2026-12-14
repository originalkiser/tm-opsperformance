import { performanceBand } from '../leadership/marketTargets.js'
import { ReportLayoutColumns, ReportLayoutHeader, ReportLayoutReset, useReportTableLayout } from './ReportTableLayout'
import { orderReportRows } from '../utils/reportLayoutSort.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Bar, BarChart, CartesianGrid, LabelList, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { sitePerformanceDvtMetrics } from '../utils/dvtMetricAuthority'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import useSitePerformanceReportData from '../hooks/useSitePerformanceReportData'
import { exportCsv, exportPdf, exportXlsx } from '../utils/exportTable'
import { comparisonExport, comparisonMetrics, comparisonPeriodValues, comparisonPreset, effectiveComparisonRanges,
  formatComparisonValue, metricGroups, operatingThroughout, periodColors, periodTypes, periodVariance,
  resolveComparisonPeriod } from '../utils/sitePeriodComparison'

const control = 'rounded border border-gray-300 bg-transparent px-2 py-1 dark:border-tm-dark-border'
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone:'America/New_York', year:'numeric', month:'2-digit', day:'2-digit' }).format(new Date())
const nameOf = site => site.name || site.site_name || String(site.id)
const marketOf = site => site.market || 'Unassigned'
const span = range => range ? range.start + ' to ' + range.end : 'No completed dates'
const emptyPeriod = Object.freeze({})

function loadPreferences(key) {
  const defaults = { expanded:false, periods:comparisonPreset('mom',today(),2), metrics:['revenue','tw','ms'],
    scope:'all', markets:[], sites:[], sameStore:false, match:false, display:'table', horizontal:false }
  try { return { ...defaults, ...JSON.parse(localStorage.getItem(key)) } }
  catch { return defaults }
}

function PeriodData({ index, signature, snapshot, publishedAt, locations, scoringLocations, range, profileId, canReadPos, storeReporting, onResult }) {
  const authority = useSitePerformanceDvt(locations, range, profileId)
  const { sites, sources, report } = useSitePerformanceReportData(locations, scoringLocations, range, canReadPos, range.end, storeReporting, true)
  useEffect(() => {
    if (authority.error || (authority.data && (authority.data.snapshot !== snapshot || authority.data.published_at !== publishedAt))) onResult(index, { signature, error:true })
    else if (authority.data && sites && !report.loading) {
      const metricsBySite = new Map(locations.map(site => [
        site.id, sitePerformanceDvtMetrics(authority.data.byId.get(site.id),range),
      ]))
      onResult(index, { signature, authority:authority.data, range, sites, budgetRows:report.rows, metricsBySite })
    }
  }, [authority.data, authority.error, sources, report.loading ? null : report.entries, report.loading, report.error, snapshot, publishedAt, index, signature, onResult])
  return null
}

function MetricTable({ groups, metrics, count, label, profileId, layoutId }) {
  const columns = [
    { key: 'name', label: 'Metric', type: 'text', width: 180, value: row => row.metric.label },
    ...Array.from({ length: count }, (_, i) => ({ key: `period-${i}`, label: `Period ${i + 1}`, type: 'number', value: row => row.cells[i]?.value })),
    ...Array.from({ length: count - 1 }, (_, i) => ({ key: `variance-${i}`, label: `P${i + 2} vs P1`, type: 'number',
      value: row => periodVariance(row.cells[0]?.value, row.cells[i + 1]?.value, row.metric.percent).delta })),
  ]
  const layout = useReportTableLayout(`site-period-comparison-${layoutId}`, profileId, columns, { col: 'original', dir: 'asc' })
  return <>
    <ReportLayoutReset layout={layout} />
    <div role="region" aria-label={label} tabIndex={0} className="report-table-scroll">
      <table className="report-table site-resizable-table tm-kpi-scale text-left text-xs"
        style={{ width: columns.reduce((sum, column) => sum + layout.width(column), 0), minWidth: 0 }}>
        <caption className="sr-only">{label}</caption>
        <ReportLayoutColumns columns={columns} layout={layout} />
        <thead><tr className="border-b dark:border-tm-dark-border">
          {columns.map(column => <ReportLayoutHeader key={column.key} column={column} layout={layout}
            className={column.type === 'text' ? 'p-2 text-left' : 'p-2 text-right'} />)}
        </tr></thead>
        {groups.map(group => {
          const rows = metrics.map(metric => ({ metric, cells: group.periods.map(period => period[metric.key]) }))
          return <tbody key={group.label}>
            {groups.length > 1 && <tr><th scope="rowgroup" colSpan={columns.length} className="p-2">{group.label}</th></tr>}
            {orderReportRows(rows, columns, layout.sort).map(({ metric, cells }) =>
              <tr key={metric.key} className="border-b dark:border-tm-dark-border">
                <th scope="row" data-column="name" className="p-2 font-medium">{metric.label}</th>
                {cells.map((entry, i) => <td key={i} data-band={performanceBand(metric.key, entry?.value, group.siteCount)} data-column={`period-${i}`} className="p-2 text-right">
                  {formatComparisonValue(entry?.value, metric)}{entry?.value == null && entry?.status && <span className="sr-only"> {entry.status}</span>}{entry?.status === 'partial' && <span title="Partial official coverage"> *</span>}
                </td>)}
                {cells.slice(1).map((entry, i) => {
                  const { delta, relative } = periodVariance(cells[0]?.value, entry?.value, metric.percent)
                  return <td key={i} data-column={`variance-${i}`} className="p-2 text-right">
                    {formatComparisonValue(delta, metric, true)}{relative != null && <> ({formatComparisonValue(relative, { percent: true })})</>}
                  </td>
                })}
              </tr>)}
          </tbody>
        })}
      </table>
    </div>
  </>
}

function ComparisonCharts({ groups, metrics, count, horizontal }) {
  return <div className="grid gap-3 lg:grid-cols-2">
    {metrics.map(metric => {
      const rows = groups.map(group => Object.fromEntries([['name',group.label], ...group.periods.map((period,i) => [i,period[metric.key]?.value ?? null])]))
      const format = value => formatComparisonValue(value,metric)
      return <div key={metric.key} className="min-w-0 rounded border p-2 dark:border-tm-dark-border">
        <h4 className="text-sm font-semibold">{metric.label}</h4>
        {rows.some(row => Array.from({length:count},(_,i) => Number.isFinite(row[i])).some(Boolean))
          ? <ResponsiveContainer width="100%" height={horizontal ? Math.max(155, rows.length * (count * 24 + 12)) : 220}>
            <BarChart data={rows} layout={horizontal ? 'vertical' : 'horizontal'} margin={{ top:20, right:horizontal ? 85 : 18, left:horizontal ? 10 : 12, bottom:10 }}>
              <CartesianGrid strokeDasharray="3 3" opacity={0.3} />
              <XAxis type={horizontal ? 'number' : 'category'} dataKey={horizontal ? undefined : 'name'} tick={{ fontSize:10 }} tickFormatter={horizontal ? format : undefined} />
              <YAxis type={horizontal ? 'category' : 'number'} dataKey={horizontal ? 'name' : undefined} width={horizontal ? 110 : 70} tick={{ fontSize:10 }} tickFormatter={horizontal ? undefined : format} />
              {periodColors.slice(0,count).map((color,i) => <Bar dataKey={String(i)} key={color} fill={color} isAnimationActive={false}>
                <LabelList dataKey={String(i)} position={horizontal ? 'right' : 'top'} formatter={value => value == null ? '' : format(value)} className="fill-gray-800 dark:fill-gray-100" fontSize={10} />
              </Bar>)}
            </BarChart>
          </ResponsiveContainer>
          : <p className="text-xs">Unavailable for these periods.</p>}
      </div>
    })}
  </div>
}

function ComparisonBody({ config, update, locations, scoringLocations, profileId, myLocationId, canReadPos, storeReporting }) {
  const { periods, metrics:keys, scope, markets, sites, sameStore, match, display, horizontal } = config
  const requested = periods.map(resolveComparisonPeriod)
  const reference = today()
  const [results, setResults] = useState({})
  const [exportError, setExportError] = useState(false)
  const level = config.level || 'summary'
  const onResult = useCallback((index,result) => setResults(previous => ({ ...previous, [index]:result })),[])
  const selected = useMemo(() => locations.filter(site => ({
    all:true, market:markets.includes(marketOf(site)), site:sites.includes(site.id),
    mine:site.id === myLocationId,
  })[scope]), [locations, scope, markets, sites, myLocationId])
  const metadata = useSitePerformanceDvt(selected,{ start:reference,end:reference },profileId)
  const effective = effectiveComparisonRanges(requested,metadata.data?.completed_through,match)
  const operating = selected.filter(site => !sameStore || operatingThroughout(metadata.data?.byId.get(site.id),effective))
  const metrics = comparisonMetrics.filter(metric => keys.includes(metric.key))
  const signature = (range) => JSON.stringify([range, operating.map(site => site.id), metadata.data?.snapshot, metadata.data?.published_at])
  const current = effective.map((range,i) => range && results[i]?.signature === signature(range) ? results[i] : null)
  const ready = metrics.length > 0 && operating.length > 0 && effective.some(Boolean) && effective.every((range,i) => !range || (current[i] && !current[i].error))
  const group = (label, members) => ({ label, siteCount: members.length, periods:current.map(result => result
    ? comparisonPeriodValues(members.map(site => site.id),result) : emptyPeriod) })
  const marketNames = [...new Set(locations.map(marketOf))].sort()
  const scopeLabel = { all:'All Sites', market:'Selected markets', site:'Selected locations', mine:'My Location' }[scope]
  const exportScope = scopeLabel + (sameStore ? ' · Same-store' : '') + (match ? ' · Matched elapsed days' : '')
  const marketGroups = ready ? marketNames.flatMap(market => {
    const members = operating.filter(site => marketOf(site) === market)
    return members.length ? [group(market,members)] : []
  }) : []
  const siteGroups = ready ? operating.map(site => group(nameOf(site), [site])) : []
  const summary = ready ? group(scopeLabel, operating) : null
  const charts = level === 'site' ? siteGroups : level === 'market' ? marketGroups : [summary]
  const toggle = (key, value) => update(key,config[key].includes(value) ? config[key].filter(item => item !== value) : [...config[key],value])
  const adjust = (index,key,value) => update('periods',periods.map((period,i) => i === index ? { ...period,[key]:value } : period))
  async function download(kind) {
    setExportError(false)
    try {
      const spec = comparisonExport([summary,...marketGroups,...siteGroups],metrics,requested,effective,exportScope)
      if (kind === 'visual') {
        const { exportComparisonVisualPdf } = await import('../utils/sitePeriodComparisonPdf')
        await exportComparisonVisualPdf(spec, charts, metrics, effective)
      } else await { csv:exportCsv, xlsx:exportXlsx, pdf:exportPdf }[kind](spec)
    } catch { setExportError(true) }
  }
  return <div className="space-y-3 border-t p-3 text-sm dark:border-tm-dark-border">
    <div className="flex flex-wrap gap-2">
      {[['wow','Week over week'],['mom','Month over month'],['yoy','Year over year']].map(([id,label]) => <button key={id} type="button" className={control}
        onClick={() => update('periods',comparisonPreset(id,metadata.data?.completed_through || reference,periods.length))}>{label}</button>)}
      <button type="button" className={control} onClick={() => update('periods',periods.length === 3 ? periods.slice(0,2) : [...periods,{ type:'month', anchor:reference }])}>
        {periods.length === 3 ? 'Remove third period' : 'Add third period'}
      </button>
    </div>
    <div className="grid gap-2 lg:grid-cols-3">{periods.map((period,i) => <fieldset key={i} className="flex flex-wrap gap-2 rounded border p-2 dark:border-tm-dark-border">
      <legend className="px-1 font-semibold">Period {i+1}</legend>
      <select aria-label={'Period ' + (i+1) + ' type'} value={period.type} onChange={event => adjust(i,'type',event.target.value)} className={control}>
        {Object.entries(periodTypes).map(([id,label]) => <option key={id} value={id}>{label}</option>)}
      </select>
      <input aria-label={'Period ' + (i+1) + (period.type === 'custom' ? ' start' : ' date')} type="date" value={period.anchor} className={control} onChange={event => adjust(i,'anchor',event.target.value)} />
      {period.type === 'custom' && <input aria-label={'Period ' + (i+1) + ' end'} type="date" value={period.end || ''} min={period.anchor} className={control} onChange={event => adjust(i,'end',event.target.value)} />}
    </fieldset>)}</div>
    <div className="flex flex-wrap items-center gap-3">
      <label>Location scope <select className={control} value={scope} onChange={event => update('scope',event.target.value)}>
        <option value="all">All Sites</option><option value="market">Selected markets</option><option value="site">Selected locations</option>
        {myLocationId && <option value="mine">My Location</option>}
      </select></label>
      <label><input type="checkbox" checked={sameStore} onChange={event => update('sameStore',event.target.checked)} /> Same-store comparison</label>
      <label><input type="checkbox" checked={match} onChange={event => update('match',event.target.checked)} /> Match elapsed days (months and years)</label>
    </div>
    {scope === 'market' && <div className="flex flex-wrap gap-3">{marketNames.map(market => <label key={market}>
      <input type="checkbox" checked={markets.includes(market)} onChange={() => toggle('markets',market)} /> {market}
    </label>)}</div>}
    {scope === 'site' && <div className="flex flex-wrap gap-3">{locations.map(site => <label key={site.id}>
      <input type="checkbox" checked={sites.includes(site.id)} onChange={() => toggle('sites',site.id)} /> {nameOf(site)}
    </label>)}</div>}
    <details><summary className="cursor-pointer font-semibold">Metrics ({metrics.length} selected)</summary>
      <div className="my-2 flex gap-2">
        <button type="button" className={control} onClick={() => update('metrics',comparisonMetrics.map(metric => metric.key))}>Select All</button>
        <button type="button" className={control} onClick={() => update('metrics',[])}>Clear All</button>
      </div>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">{metricGroups.map(section => <fieldset key={section.label} className="rounded border p-2 dark:border-tm-dark-border">
        <legend className="px-1 font-semibold">{section.label}</legend>
        {section.metrics.map(metric => <label key={metric.key} className="block"><input type="checkbox" checked={keys.includes(metric.key)}
          onChange={() => toggle('metrics',metric.key)} /> {metric.label}</label>)}
      </fieldset>)}</div>
    </details>
    {effective.map((range,i) => range && operating.length > 0 && metadata.data?.enabled &&
      <PeriodData key={i + signature(range)} {...{ index:i, signature:signature(range), locations:operating,
        scoringLocations, range, profileId, canReadPos, storeReporting, onResult, snapshot:metadata.data.snapshot, publishedAt:metadata.data.published_at }} />)}
    {!selected.length ? <p>Select at least one location or market.</p>
      : requested.some(range => !range) ? <p>Enter valid dates for every period.</p>
      : metadata.error ? <p role="alert">Official reporting dates could not load. <button type="button" className={control} onClick={metadata.refresh}>Retry</button></p>
      : !metadata.data ? <p role="status">Loading official reporting dates…</p>
      : !metadata.data.enabled ? <p>Official DVT reporting is currently unavailable.</p>
      : !effective.some(Boolean) ? <p>The selected periods contain no completed business dates.</p>
      : !operating.length ? <p>No selected locations operated throughout all effective periods.</p>
      : current.some(result => result?.error) ? <p role="alert">A comparison period could not load. Change dates or reopen the section to retry.</p>
      : !metrics.length ? <p>Select one or more metrics.</p>
      : !ready ? <p role="status">Loading comparison periods…</p>
      : metrics.length > 0 && <>
        <div className="flex flex-wrap gap-3 text-xs" aria-label="Effective reporting dates">{effective.map((range,i) => <span key={i} className="inline-flex items-center gap-1">
          <span className="inline-block h-2.5 w-2.5 rounded-sm" style={{ backgroundColor:periodColors[i] }} />
          <strong>Period {i+1}</strong> {span(range)}
        </span>)}</div>
        <div className="flex flex-wrap gap-2">
          <label>Display <select className={control} value={display} onChange={event => update('display',event.target.value)}>
            <option value="table">Table</option><option value="charts">Charts</option><option value="both">Both</option>
          </select></label>
          {display !== 'table' && <><label>Chart breakdown <select className={control} value={level} onChange={event => update('level',event.target.value)}>
            <option value="summary">Scope total</option><option value="market">Markets</option><option value="site">Sites</option>
          </select></label>
          <label><input type="checkbox" checked={horizontal} onChange={event => update('horizontal',event.target.checked)} /> Horizontal bars</label></>}
          {Object.entries({ csv:'CSV', xlsx:'Excel', pdf:'PDF', visual:'Visual PDF' }).map(([kind,label]) =>
            <button key={kind} type="button" className={control} onClick={() => download(kind)}>{label}</button>)}
        </div>
        {exportError && <p role="alert">The comparison export failed. Try again.</p>}
        {display !== 'charts' && <>
          <MetricTable groups={[summary]} metrics={metrics} count={periods.length} label={scopeLabel} profileId={profileId} layoutId="summary" />
          <details><summary className="cursor-pointer font-semibold">Market breakdown</summary>
            <MetricTable groups={marketGroups} metrics={metrics} count={periods.length} label="Markets" profileId={profileId} layoutId="markets" />
          </details>
          <details><summary className="cursor-pointer font-semibold">Site breakdown</summary>
            <MetricTable groups={siteGroups} metrics={metrics} count={periods.length} label="Sites" profileId={profileId} layoutId="sites" />
          </details>
        </>}
        {display !== 'table' && <ComparisonCharts groups={charts} metrics={metrics} count={periods.length} horizontal={horizontal} />}
        <p className="text-xs text-gray-600 dark:text-tm-dark-muted">* Partial coverage. A dash indicates an unavailable value or change. Site scores and ranks use the company-wide ranking when the reporting period supports it.</p>
      </>}
  </div>
}

export default function SitePeriodComparison(props) {
  const key = 'tm_site_period_comparison_v1:' + props.profileId
  const [config, setConfig] = useState(() => loadPreferences(key))
  const update = (field,value) => setConfig(previous => ({ ...previous,[field]:value }))
  useEffect(() => {
    try { localStorage.setItem(key,JSON.stringify(config)) } catch { /* Storage can be disabled. */ }
  }, [key,config])
  return <section className="mt-3 rounded-xl border border-gray-200 bg-white dark:border-tm-dark-border dark:bg-tm-dark-surface">
    <h2><button type="button" onClick={() => update('expanded',!config.expanded)} aria-expanded={config.expanded}
      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm font-semibold">
      Performance Comparison <span aria-hidden>{config.expanded ? '▾' : '▸'}</span>
    </button></h2>
    {config.expanded && <ComparisonBody {...props} {...{ config,update }} />}
  </section>
}
