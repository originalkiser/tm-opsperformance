import { useLayoutEffect, useRef, useState } from 'react'
import { useDisplayAuth } from '../contexts/AuthContext'
import KpiTableControls from '../components/KpiTableControls'
import { ReportLayoutColumns, ReportLayoutHeader, useReportTableLayout } from '../components/ReportTableLayout'
import { activeFilter, filterRows, visibleColumns } from '../utils/performanceColumns.js'
import { orderReportRows } from '../utils/reportLayoutSort.js'
import { marketColumns } from './marketSnapshot.js'
import { laborLimits, marketBand, marketTargets } from './marketTargets.js'
import './marketTables.css'

const names = { retailMix: 'Retail P-Mix', p_mix: 'Membership Sold P-Mix', growth: 'Member Growth %' }
const headings = { p_mix: 'Member Sold P-Mix', redeemMix: 'Member Redeem P-Mix', conversion: 'Conversion', netDaily: 'Net New / Day' }
const baseColumns = [
  { key: 'name', label: 'Site # - City', type: 'text', width: 164, value: row => row.name },
  ...marketColumns.map(([key, label, format]) => ({
    key, heading: headings[key], label: names[key] || label, format, type: format === 'percent' ? 'percent' : 'number',
    ratio: format === 'percent', filterDecimals: format === 'average' ? 2 : 0,
    width: ['penetration', 'conversion'].includes(key) ? 98 : format === 'money' ? 88 : 76, value: row => row[key],
  })),
]
const laborColumns = [...baseColumns, { key: 'laborUsed', label: 'Labor % with salary',
  heading: 'Labor % with salary', format: 'percent', type: 'percent', ratio: true, width: 118, value: row => row.laborUsed },
  { key:'hourlyUsed',label:'Labor % without salary',heading:'Labor % without salary',
    format:'percent',type:'percent',ratio:true,width:128,value:row=>row.hourlyUsed }]
const bands = ['Red', 'Orange', 'Yellow', 'Light green', 'Green']
const button = 'rounded-md border px-2 py-1.5 font-semibold disabled:opacity-40 dark:border-tm-dark-border'

const limitPercent = value => Number((value * 100).toFixed(1)) + '%'

function TargetKey({ labor }) {
  return <details className="text-xs">
    <summary className="cursor-pointer font-semibold">Color guide</summary>
    <div className="my-2 overflow-x-auto">
      <table className="text-right tabular-nums">
        <thead><tr><th className="text-left">KPI</th>{bands.map((band, i) =>
          <th key={band} className="whitespace-nowrap px-2 py-1" data-band={i}>{band}</th>)}</tr></thead>
        <tbody>{baseColumns.filter(c => marketTargets[c.key]).map(({ key, label, ratio }) => {
          const limits = marketTargets[key]
          const format = value => ratio ? limitPercent(value) : value
          return <tr key={key}><th className="pr-3 text-left">{label}</th><td className="px-2">&lt; {format(limits[0])}</td>
            {limits.map((value, i) => <td className="px-2" key={i}>{i === 3 && value === 0 ? '>' : '≥'} {format(value)}</td>)}</tr>
        })}
        {labor && <tr><th className="pr-3 text-left">Labor % without salary</th>
          <td className="px-2">&gt; {limitPercent(laborLimits.yellow)}</td><td className="px-2">—</td>
          <td className="px-2">≤ {limitPercent(laborLimits.yellow)}</td><td className="px-2">—</td>
          <td className="px-2">≤ {limitPercent(laborLimits.green)}</td></tr>}</tbody>
      </table>
      <p className="mt-1">Colors use unrounded figures. Net new daily targets are per location. N/A is uncolored.</p>
    </div>
  </details>
}

export default function MarketKpis({ period, legacy, display }) {
  const columns = period.laborWeek ? (period.rows.some(r=>Object.hasOwn(r.values,'hourlyUsed')) ? laborColumns : laborColumns.slice(0,-1)) : baseColumns
  const { user, profile } = useDisplayAuth()
  const layout = useReportTableLayout('meeting-kpis-' + period.label, user?.id ?? profile?.id, columns, { col: 'name', dir: 'asc' })
  const { config, update } = layout
  const [manualZoom, setZoom] = useState(null)
  const [available, setAvailable] = useState(0)
  const container = useRef(null)
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => setAvailable(Math.floor(entry.contentRect.width)))
    observer.observe(container.current)
    return () => observer.disconnect()
  }, [])

  const visible = visibleColumns(columns, config)
  const sites = period.rows.filter(row => !row.total).map(row => ({ ...row.values, name: row.label, source: row }))
  const filtered = filterRows(sites, visible, config.filters)
  const sorted = orderReportRows(filtered, visible, layout.sort)
  const filtering = visible.some(c => activeFilter(config.filters[c.key], c))
  const reset = () => { layout.reset(); setZoom(null) }
  const select = targetsOnly => update(previous => ({ ...previous,
    hidden: targetsOnly ? columns.slice(1).filter(c => !marketTargets[c.key]).map(c => c.key) : [],
  }))
  // Spread spare space over automatic widths only. Keep manual sizes in screen pixels.
  const automatic = visible.filter(c => !config.widths?.[c.key])
  const fixed = visible.reduce((sum, c) => sum + (config.widths?.[c.key] ?? 0), 0)
  const natural = automatic.reduce((sum, c) => sum + c.width, 0)
  const fit = natural ? Math.floor(100 * (available - fixed) / natural) : 100
  const zoom = manualZoom ?? Math.min(100, Math.max(74, fit))
  const base = c => config.widths?.[c.key] ?? c.width * zoom / 100
  const extra = Math.max(0, available - visible.reduce((sum, c) => sum + base(c), 0)) / (automatic.length || 1)
  const sized = visible.map(c => ({ ...c, width: base(c) + (automatic.includes(c) ? extra : 0) }))
  const renderRow = row => <tr key={row.label} className={row.total ? 'market-total font-bold' : 'even:bg-slate-50 dark:even:bg-tm-dark-card'}>
    <th scope="row" data-report-key>{row.label}{row.total && filtering && ' (all sites)'}
      {row.provisional && <span className="block text-xs font-normal">Provisional</span>}
    </th>
    {visible.slice(1).map(({ key, format }) => {
      const value = row.values[key]
      // Earlier market-v2 and friday-v3 subtotals stored a sum of site rates.
      const perSite = row.total && row.netDailyBasis === 'per-site'
      const count = row.total && !legacy && !perSite ? sites.length : 1
      const incompleteTotal = row.total && key === 'netDaily' && row.partial?.includes(key)
      const band = incompleteTotal ? null : marketBand(key, value, count)
      return <td key={key} data-report-number data-band={band} title={band == null ? undefined : bands[band]}>
        {display(value, format)}{row.partial?.includes(key) && ' *'}
        {perSite && key === 'netDaily' && <span className="block text-[0.9em] font-normal">per site</span>}
      </td>
    })}
  </tr>
  const label = period.label + ' market performance'
  return <div className="meeting-kpis min-w-0 space-y-2" onKeyDown={event => {
    if (event.key === 'Enter' && event.target.tagName === 'INPUT') event.preventDefault()
  }}>
    <div className="flex flex-wrap items-center gap-2 text-xs print:hidden">
      <button type="button" className={button} onClick={() => select(true)}>7 target KPIs</button>
      <button type="button" className={button} onClick={() => select(false)}>All KPIs</button>
      <div className="flex items-center gap-2" role="group" aria-label={period.label + ' table zoom'}>
        <button type="button" className={button} aria-label="Zoom out" disabled={zoom <= 70} onClick={() => setZoom(Math.max(70, zoom - 10))}>−</button>
        <span className="tabular-nums">{zoom}%</span>
        <button type="button" className={button} aria-label="Zoom in" disabled={zoom >= 160} onClick={() => setZoom(Math.min(160, zoom + 10))}>+</button>
        <button type="button" className={button} onClick={() => { setZoom(null); update(p => ({ ...p, widths: {} })) }}>Fit width</button>
      </div>
      <span>{visible.length - 1} of {columns.length - 1} KPIs</span>
      <button type="button" className={button} onClick={reset}>Reset Layout</button>
    </div>
    <KpiTableControls columns={columns} config={config} update={update} reset={reset} resetLabel="Reset Layout" unsaved={layout.unsaved} />
    <TargetKey labor={columns.some(c => c.key === 'hourlyUsed')} />
    {filtering && <p role="status" className="text-xs font-semibold">Showing {sorted.length} of {sites.length} locations. Subtotal includes all sites.
      <button className="ml-2 underline" type="button" onClick={() => update(p => ({ ...p, filters: {} }))}>Clear filters</button></p>}
    <div ref={container} role="region" aria-label={label} tabIndex={0} className="report-table-scroll rounded-md">
      <table aria-label={label} className="report-table site-resizable-table interactive-report-table text-left"
        style={{ width: Math.floor(sized.reduce((sum, c) => sum + layout.width(c), 0)), fontSize: 0.8125 * zoom / 100 + 'rem' }}>
        <ReportLayoutColumns columns={sized} layout={layout} />
        <thead><tr>{sized.map(column => <ReportLayoutHeader key={column.key} column={column} layout={layout} title={column.label} aria-label={column.label}
          data-report-key={column.key === 'name' || undefined} data-report-number={column.key !== 'name' || undefined} />)}</tr></thead>
        <tbody>{sorted.map(row => renderRow(row.source))}{period.rows.filter(row => row.total).map(renderRow)}</tbody>
      </table>
    </div>
  </div>
}
