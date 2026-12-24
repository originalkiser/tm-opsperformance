import { useDisplayAuth } from '../contexts/AuthContext'
import { ColumnResizeHandle } from './SiteMetricTable'
import { ReportLayoutColumns, ReportLayoutReset, useReportTableLayout } from './ReportTableLayout'
import ReportInformation from './ReportInformation'
import { useTeamSalesIdentities } from '../hooks/useTeamSalesIdentities'
import { usePosMembershipReport } from '../hooks/usePosMembershipReport'
import { joinTeamSalesPos, summarizeTeamSalesCoverage, teamSalesPosTotals } from '../utils/teamSalesPos.js'
import { useEffect, useLayoutEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { readMappings } from '../utils/historicalEmployeeMappings.js'
import { buildTeamSalesPerformance, sortEmployeeRows, employeeRankLabel } from '../utils/employeePerformance.js'
import EmployeeScoreDetails from './EmployeeScoreDetails'
import { pmixCls, convCls } from '../utils/metricColors'
import { fmtNum } from '../utils/format'
import { thCls } from '../utils/insightsHelpers'
import { exportCsv, exportXlsx, exportPdf } from '../utils/exportTable'
import { fmtDateRange } from './DateSelector'
import ExportMenu from './ExportMenu'

const COLS = [
  { key: 'rank', label: 'Rank', type: 'text' },
  { key: 'name', label: 'Employee', type: 'text' },
  { key: 'site', label: 'Site', type: 'text' },
  { key: 'ms', label: 'TM Ops Sales', type: 'num' },
  { key: 'posSales', label: 'POS Verified Sales', type: 'num' },
  { key: 'difference', label: 'Difference', type: 'num' },
  { key: 'opp', label: 'Total Opportunities', type: 'num' },
  { key: 'conversion', label: 'Conversion %', type: 'conv' },
  { key: 'p_mix', label: 'P-Mix %', type: 'pmix' },
  { key: 'score', label: 'Total Points', type: 'num' },
]
const cell = 'border border-gray-200 dark:border-tm-dark-border px-3 py-2 dark:text-tm-dark-text'
const countLabel = value => value == null ? '—' : fmtNum(value) || '0'
const ratioLabel = (num, den, zeroMix = false) => num == null || den == null ? '—' : den > 0 ? `${(num / den * 100).toFixed(1)}%` : zeroMix && den === 0 && num === 0 ? '0.0%' : '—'

const rankLabel = row => row.posOnly ? '—' : employeeRankLabel(row)
const posLabel = countLabel
const signedDifference = new Intl.NumberFormat('en-US', { signDisplay: 'exceptZero' })
const differenceLabel = value => value == null ? '—' : signedDifference.format(value)
const differenceColor = value => value == null ? '' : value === 0
  ? 'font-semibold text-green-700 dark:text-green-300' : 'font-semibold text-red-700 dark:text-red-300'

const posMixLabel = row => row.posMix || row.posUnknownTiers
  ? 'POS P-Mix: ' + (row.posMix ?? '—') + (row.posUnknownTiers ? ' · Incomplete tiers' : '') : ''

function totals(rows) {
  const pos = teamSalesPosTotals(rows)
  rows = rows.filter(row => !row.posOnly)
  const sum = key => rows.some(r => r[key] == null) ? null : rows.reduce((n, r) => n + r[key], 0)
  const known = key => rows.reduce((n, r) => n + (r[key] ?? 0), 0)
  const ms = sum('ms'), opp = sum('opp')
  return [
    '', rows.some(r => r.ms == null || r.opp == null) ? 'Known attributed subtotal' : 'Totals', '',
    rows.length ? known('ms') : '—', pos.value, pos.difference, rows.length ? known('opp') : '—', ratioLabel(ms, opp), ratioLabel(!rows.length || ms == null ? null : known('better') + known('best'), ms, true), '',
  ]
}

export default function TeamSalesTable({ data, locations, dateRange, dataComplete = true, zoom = 1 }) {
  const mappingKey = JSON.stringify(locations.map(row => row.id).sort())
  const [mappingState, setMappingState] = useState({ key: '', rows: [], error: '' })
  const [mappingReload, setMappingReload] = useState(0)
  const pos = usePosMembershipReport(locations, dateRange.start, dateRange.end, false, mappingReload)
  const identities = useTeamSalesIdentities(mappingKey, mappingReload)
  useEffect(() => {
    let active = true
    setMappingState({ key: '', rows: [], error: '' })
    readMappings(supabase, JSON.parse(mappingKey), true).then(rows => {
      if (active) setMappingState({ key: mappingKey, rows, error: '' })
    }).catch(error => {
      if (active) setMappingState({ key: mappingKey, rows: [], error: error.message || 'Could not load approved mappings.' })
    })
    return () => { active = false }
  }, [mappingKey, mappingReload, data])
  const [splitByShop, setSplitByShop] = useState(false)
  const [showAll, setShowAll] = useState(false)
  const [root, setRoot] = useState(null)
  useLayoutEffect(() => {
    if (!root || showAll) return
    const controls = root.firstElementChild
    const toolbar = root.closest('.tm-reports-main')?.querySelector('.tm-reports-toolbar')
    function fit() {
      // Geometry is in viewport pixels, but the table inherits report zoom.
      const table = root.querySelector('.report-table-scroll')
      if (!table) return
      const top = table.getBoundingClientRect().top + window.scrollY
      const available = (window.innerHeight - top) / zoom - 24 // Leave room for card and page padding.
      root.style.setProperty('--sales-height', Math.max(240, Math.floor(available)) + 'px')
    }
    fit()
    const observer = new ResizeObserver(fit)
    observer.observe(controls)
    if (toolbar) observer.observe(toolbar)
    window.addEventListener('resize', fit)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [root, showAll, zoom, splitByShop])

  const { user, profile } = useDisplayAuth()
  const layout = useReportTableLayout('team-sales', user?.id || profile?.id, COLS, { col: 'rank', dir: 'asc' })
  const { sort } = layout

  if (identities?.loading) return <p role="status">Loading ADP employee names…</p>
  if (identities?.error) return <p role="alert">ADP names could not be verified. <button onClick={() => setMappingReload(n => n+1)}>Retry</button></p>
  if (mappingState.error) return <div role="alert">Historical mappings could not be verified: {mappingState.error} <button type="button" onClick={() => setMappingReload(n => n + 1)}>Reload mappings</button></div>
  if (mappingState.key !== mappingKey) return <p role="status">Loading approved employee mappings…</p>
  if (!dataComplete) return <p role="alert" className="text-sm text-red-600">Team Sales data is incomplete or still loading. Reload the report before scoring.</p>

  let performance
  try { performance = buildTeamSalesPerformance(data, locations, dateRange, mappingState.rows, identities?.sites, pos?.result?.people) }
  catch (error) { return <p role="alert">Employee mapping conflict: {error.message} Reload after Admin review.</p> }
  const { attributionNotes, population } = performance
  const { rows: allRows, coverage } = joinTeamSalesPos(performance.rows, pos?.result, locations, identities?.sites)
  const rankedRoster = allRows.filter(row => !row.needsAdp)
  const unmatched = allRows.filter(row => row.needsAdp || (!row.posOnly && row.posIssue === 'TM Ops identity unverified'))
  const unmatchedSites = new Set(unmatched.map(row => row.locationId))
  const summary = summarizeTeamSalesCoverage(coverage)
  const reportPeriod = fmtDateRange(dateRange.start, dateRange.end)
  const importPeriod = summary.firstImported ? fmtDateRange(summary.firstImported, summary.lastImported) : 'None in this period'
  const coverageText = pos?.result
    ? `POS imports: ${importPeriod} (${summary.imported}/${summary.expected} site-days). ${summary.verified}/${summary.expected} site-days have supported employee attribution coverage. ${summary.unresolved} unresolved POS sales.`
    : pos?.error || 'Loading POS membership sales…'
  const commissionScopes = pos?.result?.commissionScopes ?? []
  const provisionalText = summary.provisional ? 'Employee comparisons may be provisional where imports or attribution are incomplete.' : ''
  if (!allRows.length) return <div role="status" className="text-sm text-gray-500 dark:text-tm-dark-muted py-4">No named employee data for this period.{!pos && locations.length > 0 && ' Loading POS membership sales…'}{pos?.error && ' ' + pos.error} {attributionNotes.map(day => <p key={`${day.locationId}:${day.date}`}>{day.site} · {day.issues.join('; ')}</p>)}</div>

  const exportSpec = {
    filename: `team-member-sales_${dateRange.start}_to_${dateRange.end}`,
    title: 'Team Member Sales',
    subtitle: `${reportPeriod} · Only ADP-matched employees qualify · employee/site identities · ${coverageText} ${provisionalText}`,
    columns: [...COLS, { label: 'Data status', type: 'text' }],
    rows: sortEmployeeRows(allRows, sort).map(r => [rankLabel(r), r.needsAdp ? 'ADP review required' : r.name, r.site, r.ms ?? '', r.posSales ?? '', r.difference ?? '', r.opp ?? '', r.conversion, r.p_mix, r.score ?? '', [...new Set([...r.issues, r.needsAdp && 'Recorded as '+r.name, r.posIssue, r.differenceIssue, posMixLabel(r)].filter(Boolean))].join('; ')]),
    totalsRow: [...totals(allRows), ''],
  }

  const TableHead = ({ cols }) => <thead><tr className="bg-tm-blue dark:bg-tm-navy text-white">
    {cols.map(c => <th key={c.key} scope="col" data-report-key={c.key === 'name' || undefined} data-report-number={c.type !== 'text' || undefined} aria-sort={sort.col === c.key ? sort.dir === 'asc' ? 'ascending' : 'descending' : 'none'} className={`${thCls} relative text-left`} data-column={c.key}>
      <button type="button" className="w-full focus-visible:outline focus-visible:outline-2" onClick={() => layout.sortBy(c)}>{c.label}<span aria-hidden="true" className="ml-1 text-[10px]">{sort.col === c.key ? sort.dir === 'asc' ? '↑' : '↓' : '↕'}</span></button>
      <ColumnResizeHandle column={c} width={layout.width(c)} preview={layout.preview} save={layout.resize} />
    </th>)}
  </tr></thead>

  const Table = ({ rows, showSite, siteId }) => {
    const cols = showSite ? COLS : COLS.filter(c => c.key !== 'site')
    const total = totals(showSite ? allRows : allRows.filter(r => r.locationId===siteId)).filter((_, i) => showSite || i !== 2)
    return <div role="region" aria-label="Team sales leaderboard" tabIndex={0} className="report-table-scroll" style={{ maxBlockSize: showAll ? 'none' : 'var(--sales-height, 76dvh)' }}><table className="report-table site-resizable-table text-xs" style={{ width: cols.reduce((sum, column) => sum + layout.width(column), 0), minWidth: 0 }}>
      <ReportLayoutColumns columns={cols} layout={layout} />
      <caption className="sr-only">Team Member Sales leaderboard, {fmtDateRange(dateRange.start, dateRange.end)}</caption>
      <TableHead cols={cols} />
      <tbody>
        {sortEmployeeRows(rows, sort).map((r, i) => <tr key={r.key} className={i % 2 === 0 ? 'bg-[#f0f9f8] dark:bg-tm-dark-row-alt' : 'bg-white dark:bg-tm-dark-surface'}>
          <td className={`${cell} report-number`}>{rankLabel(r)}</td>
          <th scope="row" data-report-key className={`${cell} text-left font-medium font-brand`}>{r.name}</th>
          {showSite && <td className={`${cell} text-xs`}>{r.site}</td>}
          <td className={`${cell} report-number tabular-nums`}>{countLabel(r.ms)}</td>
          <td className={`${cell} report-number`}>{posLabel(r.posSales)}{r.posIssue === 'TM Ops identity unverified' && pos?.result && identities &&
            <span className="report-note">Check name</span>}{posMixLabel(r) && <span className="report-note">{posMixLabel(r)}</span>}</td>
          <td className={`${cell} report-number`}><span className={differenceColor(r.difference)}>{differenceLabel(r.difference)}</span>{r.posOnly && <span className="report-note">POS only</span>}</td>
          <td className={`${cell} report-number tabular-nums`}>{countLabel(r.opp)}</td>
          <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-2 report-number font-semibold ${convCls(r.conversion)}`}>{r.conversion}</td>
          <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-2 report-number font-semibold ${pmixCls(r.p_mix)}`}>{r.p_mix}</td>
          <td className={`${cell} report-number`}>{r.posOnly ? '—' : <EmployeeScoreDetails row={r} />}</td>
        </tr>)}
        <tr className="bg-tm-sky/25 dark:bg-tm-teal/10 font-semibold border-t-2 border-tm-teal/50">{total.map((v, i) => <td key={cols[i].key} data-report-key={cols[i].key === 'name' || undefined} data-report-number={cols[i].type !== 'text' || undefined} className={cell}>
          {cols[i].key === 'difference' ? <span className={differenceColor(v)}>{differenceLabel(v)}</span> :
            cols[i].key === 'posSales' ? posLabel(v) : v === '' ? '—' : v}
        </td>)}</tr>
      </tbody>
    </table></div>
  }

  return <div ref={setRoot}>
    <div className="flow-root">
      <p className="text-xs mb-1">Report period: {reportPeriod}. {coverageText}</p>
      {pos?.result && provisionalText && <p role="status" className="text-xs mb-2 text-amber-800 dark:text-amber-300">{provisionalText}</p>}
      {commissionScopes.length > 0 && <details className="text-xs mb-2">
        <summary className="cursor-pointer">Micrologic commission report periods</summary>
        {commissionScopes.map(scope => <p key={scope.location_id + scope.starts}>
          {locations.find(site => site.id === scope.location_id)?.name} · {fmtDateRange(scope.starts, scope.ends)} · {scope.reported} reported signups
          {' · '}{scope.included ? `${scope.unresolved} unresolved in commission report` : 'Select the full period to include aggregate sales'}
          {scope.active_only && ' · Active POS users only'}
        </p>)}
      </details>}
      {identities?.incomplete && <p role="status" className="text-xs mb-2">Some roster identities could not be verified.</p>}
      <div className="text-sm mb-2 flex flex-wrap gap-2 items-center">
        <button type="button" className="underline" onClick={() => setMappingReload(n => n + 1)}>Refresh mappings</button>
        <span>— means there is no verified comparison. Confirmed zero sales show as 0.</span>
      </div>
      {identities && unmatched.length>0 && <details className="mb-3 text-sm">
        <summary className="cursor-pointer font-semibold">Review {unmatched.length} unmatched ADP records</summary>
        {locations.filter(l => unmatchedSites.has(l.id)).map(site => <p key={site.id}>
          <strong>{site.name}</strong> · {unmatched.filter(r => r.locationId===site.id).map(r => r.name+' ('+(r.ms ?? '—')+' TM Ops / '+(r.posSales ?? '—')+' POS)').join(', ')}
          {' '}<a className="underline" href={'#/employees?site='+encodeURIComponent(site.id)+'&section=history'}>Review names</a>
        </p>)}
        <p>These sales remain in totals. Only verified ADP names appear on the leaderboard. Check the ADP payroll match in Employees before merging historical names.</p>
      </details>}
      {pos?.result && locations.some(l => !coverage.get(l.id)?.imported) &&
        <p className="text-xs">No membership import for this period at {locations.filter(l => !coverage.get(l.id)?.imported).map(l => l.name).join(', ')}.</p>}
      <ReportInformation>
      <p className="text-xs">Difference = TM Ops Sales − POS Verified Sales.</p>
      <p className="text-xs">ADP payroll names take priority over schedule names. Confirmed former names roll up before scores are calculated.</p>
      <p className="text-xs text-gray-600 dark:text-gray-300">Total Points = TM Ops Sales + Conversion % + P-Mix %. Every ADP-matched employee with complete, valid data and positive opportunities qualifies; there is no sales or opportunity volume cutoff.</p>
      <p className="text-xs text-gray-600 dark:text-gray-300">{population} employee/site identities. Same names at different sites remain separate.</p>
      </ReportInformation>
      {performance.rows.some(r => !r.qualified) && <p role="status" className="text-xs mb-3 text-amber-800 dark:text-amber-300">Incomplete or invalid data has no score or official rank. See each unranked employee’s data issue for the reason.</p>}
      {attributionNotes.length > 0 && <details className="text-xs mb-3 text-amber-800 dark:text-amber-300">
        <summary className="cursor-pointer">Attribution notes · {attributionNotes.length} site-days</summary>
        {attributionNotes.map(day => <p key={`${day.locationId}:${day.date}`}>{day.site} · {day.date}: {day.issues.join('; ')}</p>)}
      </details>}
      <div className="flex flex-wrap justify-end gap-2 mb-1.5">
        <button type="button" className="rounded-lg border px-3 py-1.5 text-xs font-semibold dark:border-tm-dark-border"
          onClick={() => setShowAll(value => !value)}>{showAll ? 'Fit to window' : 'Show all rows'}</button>
        <ReportLayoutReset layout={layout} />
        <ExportMenu items={[
          { label: 'Excel (.xlsx)', run: () => exportXlsx(exportSpec) },
          { label: 'PDF', run: () => exportPdf(exportSpec) },
          { label: 'CSV', run: () => exportCsv(exportSpec) },
        ]} />
        <div className="flex rounded-lg overflow-hidden border border-gray-200 dark:border-tm-dark-border shadow-sm">
          {[{ label: 'Combined', val: false }, { label: 'By Site', val: true }].map(({ label, val }) => <button key={label} type="button" aria-pressed={splitByShop === val} onClick={() => setSplitByShop(val)} className={`px-3 py-1.5 text-xs font-brand font-semibold ${splitByShop === val ? 'bg-tm-blue dark:bg-tm-navy text-white' : 'bg-white dark:bg-tm-dark-surface text-gray-500 dark:text-tm-dark-muted'}`}>{label}</button>)}
        </div>
      </div>
    </div>
    {splitByShop ? <div className="space-y-5">{locations.map(loc => {
      const rows = rankedRoster.filter(r => r.locationId === loc.id)
      return allRows.some(r => r.locationId===loc.id) ? <section key={loc.id} aria-label={loc.name}><h3 className="text-xs font-semibold text-tm-blue dark:text-tm-teal mb-1.5">{loc.name}</h3><Table rows={rows} siteId={loc.id} showSite={false} /></section> : null
    })}</div> : <Table rows={rankedRoster} showSite />}
  </div>
}

