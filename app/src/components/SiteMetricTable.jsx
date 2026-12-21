import { useRef, useState } from 'react'
import DashboardOverview from './DashboardOverview'
import ProvisionalMtd from './ProvisionalMtd'
import '../styles/performanceTable.css'
import { performanceBand } from '../leadership/marketTargets.js'
import '../leadership/marketTables.css'
import BudgetScoreDetails, { formatBudgetScore } from './BudgetScoreDetails'
import { displayMoney, displayCount } from '../utils/budgetDisplay'
import { pct1 } from '../utils/budgetMath'
import { REPORT_STATUS_CLS } from '../utils/metricColors'
import { netMembersCls } from '../utils/netMemberColors'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import useKpiTablePreferences from '../hooks/useKpiTablePreferences'
import KpiTableControls from './KpiTableControls'
import { COMPANY_COLUMNS, KPI_COLUMNS, SITE_PERFORMANCE_COLUMNS, SITE_PREFERENCE_COLUMNS, visibleColumns, filterRows, activeFilter, compareRows, clampColumnWidth, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH } from '../utils/performanceColumns.js'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import useBudgetPerformance from '../hooks/useBudgetPerformance'
import BudgetSourceNote from './BudgetSourceNote'
import { pmixCls, pmixTotalsCls, convCls, convTotalsCls } from '../utils/metricColors'
import { fmtNum } from '../utils/format'
import { agg, sumReactivations, thCls } from '../utils/insightsHelpers'
import { exportCsv, exportXlsx, exportPdf } from '../utils/exportTable'
import { fmtDateRange } from './DateSelector'
import ExportMenu from './ExportMenu'
import { combineSitePerformanceDvtMetrics, completedDvtRange, dvtMetricCoverage, sitePerformanceDvtGoal, sitePerformanceDvtKeys, sitePerformanceDvtMetrics, sitePerformanceDvtPeriodTarget, sitePerformanceDvtRatios } from '../utils/dvtMetricAuthority.js'
import { summarizeSitePerformance } from '../utils/sitePerformance.js'

export function ColumnResizeHandle({ column, width, preview, save }) {
  const drag = useRef(null)
  const resize = event => clampColumnWidth(drag.current.width + (event.clientX - drag.current.x) / drag.current.zoom)
  const fit = event => {
    const header = event.currentTarget.closest('th')
    const table = header.closest('table')
    let widest = 0
    const probe = document.createElement('span')
    Object.assign(probe.style, { position: 'fixed', visibility: 'hidden', whiteSpace: 'nowrap' })
    table.parentElement.appendChild(probe)
    for (const row of table.rows) {
      const cell = row.cells[header.cellIndex]
      if (!cell || cell.colSpan !== 1 || (cell.dataset.column && cell.dataset.column !== column.key)) continue
      const style = getComputedStyle(cell)
      probe.style.font = style.font
      probe.textContent = cell.textContent.trim()
      widest = Math.max(widest, probe.getBoundingClientRect().width / (probe.currentCSSZoom || 1) + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight))
    }
    probe.remove()
    save(column.key, clampColumnWidth(widest + 12))
  }
  return <button type="button" className="site-column-resize" aria-label={`Resize ${column.label}`}
    title="Drag to resize. Double-click to AutoFit."
    onClick={event => event.stopPropagation()}
    onDoubleClick={fit}
    onPointerDown={event => {
      if (event.button !== 0) return
      event.stopPropagation()
      drag.current = { x: event.clientX, width, zoom: event.currentTarget.currentCSSZoom || 1 }
      event.currentTarget.setPointerCapture(event.pointerId)
    }}
    onPointerMove={event => { if (drag.current) preview({ key: column.key, width: resize(event) }) }}
    onPointerUp={event => {
      if (!drag.current) return
      if (event.clientX !== drag.current.x) save(column.key, resize(event))
      drag.current = null
      preview(null)
    }}
    onLostPointerCapture={() => { drag.current = null; preview(null) }}
    onKeyDown={event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) return
      event.preventDefault()
      if (event.key === 'Enter' || event.key === ' ') fit(event)
      else save(column.key, clampColumnWidth(event.key === 'Home' ? MIN_COLUMN_WIDTH
        : event.key === 'End' ? MAX_COLUMN_WIDTH : width + (event.key === 'ArrowLeft' ? -8 : 8)))
    }} />
}

function SortIcon({ active, dir }) {
  if (!active) return <span className="ml-1 opacity-25 text-[10px]">↕</span>
  return <span className="ml-1 text-[10px]">{dir === 'asc' ? '↑' : '↓'}</span>
}

function MiniBar({ value, max }) {
  return (
    <div className="flex items-center gap-1">
      <div className="flex-1 bg-gray-100 dark:bg-tm-dark-border rounded-full h-1.5 min-w-[40px]">
        <div className="bg-tm-teal h-1.5 rounded-full" style={{ width: max > 0 ? `${Math.min(100, value / max * 100)}%` : '0%' }} />
      </div>
      <span className="text-xs w-12 text-right dark:text-tm-dark-text">{fmtNum(value) || value}</span>
    </div>
  )
}

const budgetValues = b => ({
  rank: b?.rank ?? null, revenue: b?.rev.reported.amount ?? null,
  members: b?.entry?.mtd_membership_actual === '' ? null : b?.entry?.mtd_membership_actual ?? null,
  revenuePct: b?.rev.pct ?? null, planPct: b?.plan.progress ?? null,
  growth: b?.scoringResult.growth ?? null, expectedGrowth: b?.scoringResult.expectedGrowth ?? null,
  rating: b?.entry?.current_rating === '' ? null : b?.entry?.current_rating ?? null, score: b?.score ?? null,
})
const budgetCell = (r, key) => key === 'rank' ? r.rank ?? (r.dvt ? '—' : 'Unranked')
  : key === 'score' ? formatBudgetScore(r.budget?.scoringResult)
  : key === 'revenue' ? displayMoney(r.revenue)
  : key === 'revenuePct' || key === 'planPct' ? pct1(r[key])
  : key === 'rating' ? r.rating ?? '—' : displayCount(r[key])

export default function SiteMetricTable({ data, locations, dateRange, title = 'Site Performance', companyOverview = false, companyRead = false, netMembers, tableId }) {
  const { profile } = useAuth()
  const source = useBudgetPerformance(data, locations, dateRange, {
    companyRead, gsrReporting: tableId === 'dashboard-mtd', revenueSiteId: profile?.location_id,
  })
  const period = dateRange?.start && source.cutoff ? { start: dateRange.start, end: source.cutoff } : null
  const authority = useSitePerformanceDvt(locations, period, profile?.id, true)
  if (period && period.end >= period.start && !authority.data) return <p role={authority.error ? 'alert' : 'status'}>
    {authority.error ? 'The completed performance source could not be loaded.' : 'Loading completed performance…'}
  </p>
  const official = authority.data?.enabled ? authority.data : null
  const completedThrough = official && [...official.byId.values()]
    .map(site => site.completed_through)
    .filter(Boolean)
    .sort().at(-1)
  return <>
    {official && <p className="mb-2 text-xs">Official DVT · {new Date(official.source_at).toLocaleString()} · Latest completed business date {completedThrough ? (completedThrough < period.end ? completedThrough : period.end) : 'unavailable'}</p>}
    {!official && <ProvisionalMtd rows={source.provisionalCheckpoints} locations={locations} />}
    <PerformanceTable companyOverview={companyOverview}
      reactivationRows={companyOverview && !official ? data.filter(row => row.reported !== false && row.log_date >= dateRange.start && row.log_date <= source.cutoff) : undefined}
      source={official ? { ...source, dvt: official, keepCompanyGoogleReviews: companyRead } : source} locations={locations} dateRange={official ? period : dateRange} title={title} netMembers={netMembers} tableId={tableId} />
  </>
}

// Shared compact, sortable presentation; source selection stays outside the table.
export function PerformanceTable({ source, companyOverview = false, reactivationRows = source.reactivationRows ?? source.totals, locations, dateRange, title = 'Site Performance', daily = false, netMembers = source.netMembers, budgetRows, companyLayout, tableId = daily ? 'dashboard-today' : title === 'MTD Performance' ? 'dashboard-mtd' : 'reports-sites' }) {
  const { user, profile } = useAuth()
  const consolidated = !!source.sites
  const official = source.dvt
  const keepCompanyGoogleReviews = source.keepCompanyGoogleReviews
  const preferences = useKpiTablePreferences(companyOverview ? `company-${tableId}` : tableId, user?.id || profile?.id, budgetRows ? 'score' : 'tw',
    companyOverview ? COMPANY_COLUMNS : consolidated ? SITE_PREFERENCE_COLUMNS : undefined, companyLayout?.layout)
  const { config, update, reset } = preferences
  const [dragWidth, setDragWidth] = useState(null)
  const resizable = consolidated && tableId === 'reports-sites'
  const cleanReport = resizable && !!official
  const saveWidth = (key, width) => update(previous => ({ ...previous, widths: { ...previous.widths, [key]: width } }))
  const widthFor = column => (dragWidth?.key === column.key ? dragWidth.width : config.widths?.[column.key])
    ?? (column.key === 'name' ? 168 : 112)
  const sort = config.sort
  const toggleSort = col => update(previous => ({ ...previous, sort: { col, dir: previous.sort.col === col && previous.sort.dir === 'desc' ? 'asc' : 'desc' } }))
  const dashboard = tableId === 'dashboard-today' || tableId === 'dashboard-mtd'
  const canResize = resizable || dashboard
  const dashboardRevenue = !!source.revenueBySite && !official
  const showNet = netMembers !== undefined
  const baseColumns = (companyOverview ? COMPANY_COLUMNS : KPI_COLUMNS).filter(c => (!c.budget || budgetRows || consolidated && ['revenue', 'members', 'rating'].includes(c.key) || (dashboardRevenue || official && dashboard) && c.key === 'revenue') && (c.key !== 'nm' || showNet))
  const columnsForSource = consolidated ? [
    ...baseColumns.map(c => c.key === 'revenue' ? { ...c, label: 'Total Revenue', budget: false, money: true }
      : c.key === 'p_mix' ? { ...c, label: 'Membership Sold P-Mix', ratio: true }
        : c.key === 'conversion' ? { ...c, ratio: true }
          : c.key === 'opp' ? { ...c, label: 'Retail Washes' }
            : c.key === 'revenuePct' ? { ...c, label: '% of Monthly Revenue Goal' } : c),
    ...SITE_PERFORMANCE_COLUMNS.filter(column => official || !column.officialOnly),
  ] : baseColumns.map(c => (dashboardRevenue || official) && c.key === 'revenue' ? { ...c, budget: false, money: true } : c)
  const allColumns = official ? columnsForSource.map(column => {
    if (['score', 'rank'].includes(column.key)) return column
    if (column.key === 'memberRevenue') return { ...column, label: 'Recurring Revenue' }
    if (column.key === 'rating') return { ...column, label: 'Review Rating', budget: false, filterDecimals: 2 }
    if (column.key === 'gr') return keepCompanyGoogleReviews ? column : { ...column, label: 'Reviews' }
    if (column.key === 'netNewDaily' && cleanReport) return { ...column, filterDecimals: 2 }
    if (column.key === 'members') return { ...column, budget: false, label: 'Active Members' }
    if (['conversion', 'p_mix'].includes(column.key)) return { ...column, ratio: true }
    if (dashboard && column.key === 'opp') return { ...column, label: 'Conversion Opportunities' }
    if (column.key === 'revenuePct') return { ...column, budget: false }
    if (['name', 'target', 'rpc', 'comparison', 'startingMembers', 'members', 'nm', 'netNewDaily', 'memberGrowthPct'].includes(column.key) || Object.hasOwn(sitePerformanceDvtKeys, column.key)) return column
    return resizable ? column : { ...column, label: column.label + ' (legacy)' }
  }) : columnsForSource
  const siteById = new Map(source.sites?.map(site => [site.location.id, site]))
  const columns = visibleColumns(allColumns, config)
  const budgetById = new Map((budgetRows || []).map(r => [r.loc.id, r]))

  const dayData = source.totals
  const byLoc   = {}
  dayData.forEach(r => { ;(byLoc[r.location_id] = byLoc[r.location_id] || []).push(r) })

  const dvtRange = official && completedDvtRange(dateRange, official)
  const rows = locations.map(loc => {
    const budget = budgetById.get(loc.id)
    const site = siteById.get(loc.id)
    const selected = site && !cleanReport && summarizeSitePerformance([site])
    const dvtSite = official?.byId.get(loc.id)
    const dvt = official && sitePerformanceDvtMetrics(dvtSite, dvtRange)
    const dvtGoal = dvt && sitePerformanceDvtGoal(dvt, budget?.target, dvtRange)
    const dvtTarget = dvt ? sitePerformanceDvtPeriodTarget(dvt, site) : null
    if (dvt) Object.assign(dvt, sitePerformanceDvtRatios(dvt, dvtGoal, dvtTarget))
    const financial = source.revenueBySite?.get(loc.id)
    const leader = source.sellers?.[loc.id]
    return {
      id: loc.id,
      name: loc.name,
      nm: netMembers?.[loc.id]?.value ?? null,
      netStatus: netMembers?.[loc.id],
      ...agg(byLoc[loc.id] || []),
      ...(companyOverview && !official ? { reactivations: sumReactivations(reactivationRows.filter(row => row.location_id === loc.id)) } : {}),
      missing: !byLoc[loc.id]?.length,
      ...(budget ? {
        p_mix: pct1(budget.formatting.mtdAvailable ? budget.mtd.pmix : null),
        conversion: pct1(budget.formatting.mtdAvailable ? budget.mtd.conversion : null),
      } : {}),
      budget,
      ...(budget && budget.entry?.current_reviews == null ? { gr: null } : {}),
      ...(budgetRows ? budgetValues(budget) : {}),
      ...(selected ? {
        ...selected, opp: selected.retailWashes, coverage: { ...selected.coverage, opp: selected.coverage.retailWashes }, site, leader,
        members: site.members, rating: site.rating,
        seller: leader ? leader.names.join(' / ') : null,
        revenuePct: selected.revenue != null && Number(budget?.target?.revenue_goal) > 0
          ? selected.revenue / Number(budget.target.revenue_goal) : null,
        missing: false,
      } : {}),
      ...(cleanReport ? { site, leader, missing: false, target: dvtTarget, seller: leader ? leader.names.join(' / ') : null,
        growth: dvt?.nm.value ?? null } : {}),
      ...(dvt ? {
        ...Object.fromEntries(Object.entries(dvt).filter(([key]) => key !== 'gr' || !keepCompanyGoogleReviews).map(([key, metric]) => [key, metric.value])),
        ...(dashboard ? { opp: dvt.opportunities.value, missing: false } : {}),
        dvt, dvtGoal, dvtTarget, dvtThrough: dvtSite?.completed_through,
      } : {}),
      ...(dashboardRevenue ? { revenue: financial?.revenue ?? null, coverage: { revenue: financial?.coverage } } : {}),
      thresholds: loc.metric_thresholds,
      status: source.statuses?.[loc.id],
      provisional: selected
        ? ['revenue', 'tw', 'mw', 'ms', 'opp', 'p_mix', 'conversion'].some(key => selected.coverage[key].days < site.expected)
        : source.notes.some(n => n.id === loc.id && !n.complete) || !!financial && financial.coverage.days < financial.coverage.expected,
    }
  })
  const filtered = columns.some(c => activeFilter(config.filters[c.key], c))
  const displayedRows = filterRows(rows, columns, config.filters)
  const sortColumn = allColumns.find(c => c.key === sort.col) || allColumns[1] || allColumns[0]
  const sorted = [...displayedRows].sort((a, b) => compareRows(a, b, sortColumn, sort.dir))
  const fullSorted = [...rows].sort((a, b) => compareRows(a, b, sortColumn, sort.dir))
  const incomplete = rows.some(r => r.missing || r.provisional)
  const netIncomplete = showNet && rows.some(r => r.nm === null)
  const maxWashes = Math.max(...rows.map(r => r.tw ?? 0), 1)
  const summarize = selected => {
    const ids = new Set(selected.map(r => r.id))
    const known = selected.map(r => r.nm).filter(v => v !== null)
    const metrics = cleanReport ? { coverage: {} } : consolidated ? summarizeSitePerformance(selected.map(row => row.site))
      : agg(dayData.filter(r => ids.has(r.location_id)))
    if (companyOverview && !official) metrics.reactivations = sumReactivations(selected)
    if (dashboardRevenue) {
      const covered = selected.filter(row => row.coverage?.revenue)
      const known = covered.filter(row => row.revenue != null)
      metrics.revenue = known.length ? known.reduce((n, row) => n + row.revenue, 0) : null
      metrics.coverage = { revenue: {
        days: covered.reduce((n, row) => n + row.coverage.revenue.days, 0),
        expected: covered.reduce((n, row) => n + row.coverage.revenue.expected, 0),
        sources: [...new Set(covered.flatMap(row => row.coverage.revenue.sources))],
      } }
    }
    const dvt = official && combineSitePerformanceDvtMetrics(selected.map(row => row.dvt), { perSiteDaily: cleanReport })
    if (dvt) {
      const goal = selected.every(row => row.dvtGoal > 0) ? selected.reduce((sum, row) => sum + row.dvtGoal, 0) : null
      const target = selected.every(row => row.dvtTarget > 0) ? selected.reduce((sum, row) => sum + row.dvtTarget, 0) : null
      Object.assign(dvt, sitePerformanceDvtRatios(dvt, goal, target))
      if (cleanReport) metrics.target = target
    }
    return { ...metrics, ...(consolidated ? { opp: metrics.retailWashes,
      coverage: { ...metrics.coverage, opp: metrics.coverage.retailWashes } } : {}),
      ...(dvt ? {
        ...Object.fromEntries(Object.entries(dvt).filter(([key]) => key !== 'gr' || !keepCompanyGoogleReviews).map(([key, metric]) => [key, metric.value])),
        ...(dashboard ? { opp: dvt.opportunities.value, missing: false } : {}),
        dvt, dvtThrough: selected.map(row => row.dvtThrough).filter(Boolean).sort().at(-1),
      } : {}),
      incomplete: selected.some(r => r.missing || r.provisional),
      netIncomplete: showNet && selected.some(r => r.nm === null),
      netTotal: known.length ? known.reduce((sum, v) => sum + v, 0) : null }
  }
  const totals = summarize(rows), filteredTotals = summarize(displayedRows)
  const fullLabel = official ? (filtered ? 'Full-data totals' : 'Totals') : filtered ? (incomplete ? 'Full-data provisional subtotal' : 'Full-data totals') : incomplete ? 'Provisional subtotal' : 'Totals'
  const filteredLabel = !official && filteredTotals.incomplete ? 'Filtered provisional subtotal' : 'Filtered subtotal'
  const isSelectedMetric = c => companyOverview && c.key === 'reactivations' || official && (!keepCompanyGoogleReviews || c.key !== 'gr') && (Object.hasOwn(sitePerformanceDvtKeys, c.key) || ['nm', 'gr', 'rating'].includes(c.key)) || consolidated && !c.budget && c.key !== 'name' && (c.key !== 'nm' || official) || dashboardRevenue && c.key === 'revenue'
  const coverageLabel = (row, key) => {
    if (row.dvt?.[key]) return dvtMetricCoverage(row.dvt[dashboard && key === 'opp' ? 'opportunities' : key], ['conversion', 'p_mix'].includes(key) ? pct1 : String)
    const coverage = row.coverage?.[key]
    const through = ['netNewDaily', 'memberGrowthPct'].includes(key) && row.growthThrough
      ? ` · through ${row.growthThrough}` : ''
    return coverage ? `${coverage.days}/${coverage.expected} location-days · ${coverage.sources.join(', ') || 'Unavailable'}${through}` : ''
  }
  const selectedValue = (row, c, exporting = false) => {
    const value = row[c.key]
    if (value == null) return exporting ? '' : '—'
    if (c.key === 'seller') return `${value} · ${row.leader.count}${row.leader.provisional ? ' · Provisional' : ''}`
    if (c.money) return exporting ? Number(value.toFixed(2)) : displayMoney(value)
    if (c.type === 'percent') return pct1(value)
    return exporting ? value : value.toLocaleString('en-US', { maximumFractionDigits: c.filterDecimals ?? 3 })
  }
  const exportLabel = r => official ? r.name : r.name + (r.missing ? ' (Unavailable)' : (r.provisional || r.site?.provisionalFinancial) ? ' (Provisional)' : '')
  const exportValue = (r, c) => c.key === 'name' ? exportLabel(r)
    : c.key === 'nm' && !official ? r.nm ?? '' : isSelectedMetric(c) ? selectedValue(r, c, true)
      : c.budget ? budgetCell(r, c.key) : r.missing ? '' : r[c.key] ?? ''
  const totalValue = (summary, c, label) => c.key === 'name' ? label : c.key === 'nm' && !official ? summary.netTotal ?? ''
    : isSelectedMetric(c) ? selectedValue(summary, c, true) : c.budget ? '' : summary[c.key]
  const exportRange = dvtRange ?? dateRange
  const overviewEnd = !daily && source.cutoff && source.cutoff < exportRange?.end ? source.cutoff : exportRange?.end
  const buildExport = (exportColumns, exportRows, summary, label, visible) => {
    const fields = exportColumns.flatMap(c => [
      { ...c, exportType: c.key === 'p_mix' ? 'pmix' : c.key === 'conversion' ? 'conv' : c.money ? 'money' : c.type !== 'number' || c.budget ? 'text' : 'num' },
      ...(!resizable && isSelectedMetric(c) && (summary.dvt?.[c.key] || summary.coverage?.[c.key])
        ? [{ key: c.key, label: c.label + ' coverage', exportType: 'text', coverageField: true }] : []),
      ...(!resizable && c.key === 'nm' ? [{ key: 'netThrough', label: 'Net Members through', exportType: 'text' }] : []),
      ...(consolidated && !official && c.key === 'gr' ? [{ key: 'reviewThrough', label: 'Budget reviews through', exportType: 'text' }] : []),
    ])
    if (official && !resizable) fields.push(
      { key: 'dvtPublished', label: 'Official DVT publication', exportType: 'text' },
      { key: 'dvtThrough', label: 'DVT completed through', exportType: 'text' },
    )
    const exportField = (row, c) => c.key === 'dvtPublished' ? official.source_at
      : c.key === 'dvtThrough' ? row.dvtThrough ?? '' : null
    return {
      filename: `${daily ? 'todays-performance' : title === 'MTD Performance' ? 'mtd-performance' : 'site-performance'}_${exportRange.start}_to_${exportRange.end}${visible ? '_visible' : ''}`,
      title,
      subtitle: (exportRange.end >= exportRange.start ? fmtDateRange(exportRange.start, exportRange.end) : 'No completed business dates') + (dashboardRevenue ? ' — POS-first completed-day revenue' : source.active ? ' — Stale or missing inputs make totals provisional' : '')
        + (visible && filtered ? ` — Filtered: ${displayedRows.length} of ${rows.length} locations; companywide ranks unchanged` : ''),
      columns: fields.map(({ label, exportType }) => ({ label, type: exportType })),
      rows: exportRows.map(r => fields.map(c => {
        if (c.key === 'netThrough') return (official ? r.dvt.nm.through : r.netStatus?.through) ?? ''
        if (c.key === 'reviewThrough') return r.site?.reviewThrough ?? ''
        return exportField(r, c) ?? (c.coverageField ? coverageLabel(r, c.key) : exportValue(r, c))
      })),
      totalsRow: fields.map(c => {
        if (c.key === 'netThrough' || c.key === 'reviewThrough') return ''
        return exportField(summary, c) ?? (c.coverageField ? coverageLabel(summary, c.key) : totalValue(summary, c, label))
      }),
    }
  }
  const exportSpec = buildExport(allColumns, fullSorted, totals, fullLabel, false)
  const visibleExport = buildExport(columns, sorted, filteredTotals, filtered ? filteredLabel : fullLabel, true)

  const selectedCell = (row, c, cls, total = false) => {
    const band = resizable && !total ? performanceBand(c.key, row[c.key]) : null
    const officialMetric = row.dvt?.[dashboard && c.key === 'opp' ? 'opportunities' : c.key]
    const coverage = row.coverage?.[c.key]
    const partial = coverage && coverage.days < coverage.expected
    const fallback = coverage?.sources.some(source => /Budget Tracker|Daily Log/.test(source) && c.key !== 'target')
    const title = c.key === 'gr' && !official && row.site?.reviewThrough ? `Budget Tracker MTD reviews through ${row.site.reviewThrough}`
      : c.key === 'seller' && row.leader
      ? `${row.leader.verified}/${row.site.expected} supported attribution days · ${row.leader.unresolved} unresolved attributions`
      : c.key === 'gr' && !official && row.site && row.gr != null ? 'Daily Log reviews' : coverageLabel(row, c.key)
    return <td role="cell" key={c.key} data-band={band} data-column={c.key} data-label={c.label} title={resizable && c.key !== 'seller' ? undefined : title}
      className={`${cls} text-center ${band == null ? 'dark:text-tm-dark-text' : ''}`}>
      {selectedValue(row, c)}{c.key === 'gr' && !official && row.site?.reviewThrough &&
        <span className="report-note report-note-inline"> · through <time dateTime={row.site.reviewThrough}>{row.site.reviewThrough.slice(5)}</time></span>}
      {!resizable && officialMetric && (officialMetric.status !== 'complete' || officialMetric.provisionalDays > 0) &&
        <div className="text-xs font-normal text-[var(--tm-muted)]">
          {officialMetric.reason ? 'Unavailable' : dvtMetricCoverage(officialMetric, value => c.money ? displayMoney(value) : c.type === 'percent' ? pct1(value) : displayCount(value))}
        </div>}
      {!resizable && !officialMetric && row[c.key] != null && (partial || fallback) &&
        <span tabIndex={0} title={title} aria-label={title}>{partial && ' *'}{fallback && ' †'}</span>}
    </td>
  }

  const cell = (r, c) => {
    const { key, label } = c
    const cls = 'border border-gray-200 dark:border-tm-dark-border px-3 py-2.5'
    if (key === 'name') return <td role="cell" key={key} data-column={key} data-report-key data-label={label} className={`${cls} ${consolidated ? '' : 'sticky left-0 z-10 bg-inherit min-w-[180px]'} font-medium font-brand dark:text-tm-dark-text`}>{r.name}{official && !resizable && <div className="text-xs font-normal text-[var(--tm-muted)]">
      DVT completed through {r.dvtThrough || 'unavailable'}</div>}{!official && r.site?.showFinancialCutoff && r.site.financialThrough &&
      <div className="text-xs font-normal text-[var(--tm-muted)]">Through {r.site.financialThrough}{r.site.provisionalFinancial && ' · Provisional'}</div>}{daily && <div className="text-xs font-normal text-[var(--tm-muted)]">{r.status?.date} · {r.missing ? 'No Update Yet' : 'Reported'}{!r.missing && <><br />Last Updated: {r.status?.updatedAt ? new Date(r.status.updatedAt).toLocaleTimeString('en-US', { timeZone: r.status.timezone, timeZoneName: 'short' }) : 'Unavailable'}</>}</div>}
      {!daily && r.missing && <div className="text-xs font-normal text-[var(--tm-muted)]">MTD unavailable</div>}
      {dashboard && !daily && !r.missing && r.provisional && <div className="text-xs font-normal text-[var(--tm-muted)]">Provisional data</div>}
    </td>
    if (isSelectedMetric(c)) return selectedCell(r, c, cls)
    if (key === 'tw') return <td role="cell" key={key} data-column={key} data-label={label} className={cls}>{r.missing ? '—' : <MiniBar value={r.tw} max={maxWashes} />}</td>
    if (key === 'nm' && !official) return <td role="cell" key={key} data-column={key} data-label={label} title={r.netStatus?.message} className={`${cls} text-center font-semibold ${netMembersCls(r.nm)}`}>
      {r.nm === null ? '—' : r.nm.toLocaleString('en-US')}
      {r.netStatus?.through && (consolidated
        ? <span className="report-note report-note-inline"> · <time dateTime={r.netStatus.through}>{r.netStatus.through.slice(5)}</time></span>
        : <div className="report-note">Last entry: {new Date(`${r.netStatus.through}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</div>)}
    </td>
    if (key === 'p_mix' || key === 'conversion') {
      const color = r.budget ? REPORT_STATUS_CLS[r.budget.formatting[key === 'p_mix' ? 'mtdPmix' : 'mtdConversion']]
        : r.missing || r.provisional ? 'text-gray-600 dark:text-gray-300' : key === 'p_mix' ? pmixCls(r.p_mix, r.thresholds) : convCls(r.conversion, r.thresholds)
      return <td role="cell" key={key} data-column={key} data-label={label} className={`${cls} text-center font-semibold ${color}`}>{r.missing ? '—' : r[key]}</td>
    }
    if (c.budget) return <td role="cell" key={key} data-column={key} data-label={label} className={`${cls} text-center dark:text-tm-dark-text`}>
      {key === 'score' ? <BudgetScoreDetails compact={consolidated} result={r.budget?.scoringResult} /> : budgetCell(r, key)}
      {key === 'revenue' && r.budget?.rev.reported.source === 'reported MTD' && !r.budget.rev.reported.provisional && r.budget.rev.reported.throughDate && <div className="report-note">{r.budget.rev.reported.source} · through {r.budget.rev.reported.throughDate}</div>}
      {!consolidated && key === 'revenuePct' && r.budget?.formatting.provisional && <span className="report-note">Provisional</span>}
      {!consolidated && key === 'revenuePct' && r.budget?.formatting.stale && <span className="report-note">Stale entry</span>}
    </td>
    return <td role="cell" key={key} data-column={key} data-label={label} className={`${cls} text-center dark:text-tm-dark-text`}>{r.missing || r[key] == null ? '—' : (fmtNum(r[key]) || '0')}</td>
  }
  const totalsRow = (summary, label) => <tr key={label} role="row" className={resizable ? 'market-total font-bold' : 'bg-tm-sky/25 dark:bg-tm-teal/10 font-semibold border-t-2 border-tm-teal/50'}>
    {columns.map(c => {
      const key = c.key
      const cls = 'border border-gray-300 dark:border-tm-dark-border px-3 py-2'
      if (key === 'name') return <td role="cell" key={key} data-column={key} data-report-key data-label={c.label} className={`${cls} ${consolidated ? '' : 'sticky left-0 z-10 bg-tm-cream dark:bg-tm-dark-surface'} font-brand dark:text-tm-dark-text`}>{label}</td>
      if (key === 'nm' && !official) return <td role="cell" key={key} data-column={key} data-label={c.label} title={summary.netIncomplete ? 'Provisional Net Members subtotal' : 'Net Members total'} className={`${cls} text-center ${netMembersCls(summary.netTotal)}`}>{summary.netTotal === null ? '—' : summary.netTotal.toLocaleString('en-US')}</td>
      if (isSelectedMetric(c)) return selectedCell(summary, c, cls, true)
      if (key === 'p_mix' || key === 'conversion') return <td role="cell" key={key} data-column={key} data-label={c.label} className={`${cls} text-center ${summary.incomplete ? 'text-gray-600 dark:text-gray-300' : key === 'p_mix' ? pmixTotalsCls(summary.p_mix) : convTotalsCls(summary.conversion)}`}>{summary[key]}</td>
      return <td role="cell" key={key} data-column={key} data-label={c.label} className={`${cls} text-center dark:text-tm-dark-text`}>{c.budget ? '—' : fmtNum(summary[key])}</td>
    })}
  </tr>

  return (
    <div className={`tm-performance min-w-0 ${consolidated || dashboard ? '' : 'tm-performance-cards'}`}>
      {dashboard && <DashboardOverview
        key={JSON.stringify([user?.id || profile?.id, tableId, rows.map(r => r.id)])}
        storageKey={`tm_dashboard_cards:${user?.id || profile?.id}:${tableId}`}
        rows={rows} totals={totals} filtered={filtered} byLoc={byLoc}
        period={fullLabel + ' · ' + (overviewEnd >= exportRange.start ? fmtDateRange(exportRange.start, overviewEnd) : 'No completed business dates')}
      />}
      {!official && <BudgetSourceNote source={source} />}
      {official && !resizable && <p className="mb-2 text-xs">Certified metric totals include completed official values only. Partial and provisional coverage is shown by metric.</p>}
      {!official && incomplete && <p className="text-xs mb-2 text-gray-700 dark:text-gray-200">Provisional subtotal includes the available values. {daily ? 'Sites without a reported Daily Log are shown below.' : 'See source details where available.'}</p>}
      {showNet && !official && <p className="text-xs mb-2 text-[var(--tm-muted)]">Net Members values use each location’s last supported date shown below; the subtotal combines those dated values.</p>}
      {netIncomplete && !official && <p className="text-xs mb-2 text-gray-700 dark:text-gray-200">Net Members subtotal excludes unavailable locations; missing snapshots or daily losses are not treated as zero.</p>}
      <KpiTableControls columns={allColumns} config={config} update={update} reset={reset} resetLabel={canResize ? 'Reset Layout' : undefined} unsaved={preferences.unsaved} companyDefault={!!companyLayout?.layout} saveCompanyLayout={companyLayout?.save} />
      <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
      {cleanReport && columns.some(c => c.key === 'netNewDaily') && <p className="text-xs mb-1">
        Net New Daily Members = (total active members − total starting members) ÷ completed days ÷ sites.
      </p>}
      <p role="status" className="text-xs dark:text-tm-dark-text">{filtered ? `Filtered: ${displayedRows.length} of ${rows.length} locations. Filtered subtotals and full-data totals are shown separately. Companywide ranks are unchanged.` : `${rows.length} ${rows.length === 1 ? "location" : "locations"}. Totals include all locations in the selected site/market scope.`} Sorted by {sortColumn.label} ({sort.dir === 'asc' ? 'ascending' : 'descending'}{!columns.some(c => c.key === sortColumn.key) ? '; hidden column' : ''}).</p>
      <div className="ml-auto flex flex-wrap items-end gap-2">
        <div className="tm-performance-mobile-sort mr-auto flex flex-wrap items-end gap-2">
          <label className="grid min-w-0 gap-1 text-xs font-semibold">
            Sort by
            <select className="tm-performance-panel min-h-11 max-w-full rounded-lg border px-2 text-sm" aria-label={`Sort ${title} by`}
              value={sortColumn.key} onChange={event => toggleSort(event.target.value)}>
              {allColumns.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}
            </select>
          </label>
          <button type="button" className="tm-performance-panel min-h-11 rounded-lg border px-3 text-sm" onClick={() => toggleSort(sortColumn.key)}>
            {sort.dir === 'asc' ? 'Ascending' : 'Descending'}
          </button>
        </div>
        <ExportMenu items={[
          { label: 'Excel (.xlsx) — all data & columns', run: () => exportXlsx(exportSpec) },
          { label: 'PDF — all data & columns', run: () => exportPdf(exportSpec) },
          { label: 'CSV — all data & columns', run: () => exportCsv(exportSpec) },
          { label: 'Excel (.xlsx) — visible filtered table', run: () => exportXlsx(visibleExport) },
          { label: 'PDF — visible filtered table', run: () => exportPdf(visibleExport) },
          { label: 'CSV — visible filtered table', run: () => exportCsv(visibleExport) },
        ]} />
      </div>
      </div>
      <div role="region" aria-label={`${title} scrollable table`} tabIndex={0} className={`tm-performance-scroll ${consolidated ? 'report-table-scroll' : 'overflow-x-auto'} rounded-lg border focus-visible:outline focus-visible:outline-2 focus-visible:outline-tm-teal`}>
        <table role="table" aria-label={title}
          style={canResize ? { width: columns.reduce((width, column) => width + widthFor(column), 0), minWidth: 0 } : undefined}
          className={`tm-performance-table ${canResize ? 'site-resizable-table' : ''} ${resizable ? 'tm-kpi-scale' : ''} ${consolidated || dashboard ? 'report-table' : `w-full ${columns.length > 4 ? 'min-w-[800px]' : ''} border-collapse text-sm tabular-nums`}`}>
          {canResize && <colgroup>{columns.map(c => <col key={c.key} style={{ width: widthFor(c) }} />)}</colgroup>}
          <thead role="rowgroup">
            <tr role="row" className="bg-tm-blue dark:bg-tm-navy text-white">
              {columns.map(c => (
                <th role="columnheader" key={c.key} data-column={c.key} data-report-key={c.key === 'name' || undefined} scope="col" title={c.description} aria-label={c.label} aria-sort={sortColumn.key === c.key ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'} className={`${thCls} ${c.align === 'left' ? 'text-left' : 'text-center'} ${!consolidated && c.key === 'name' ? 'sticky left-0 z-20 bg-tm-blue dark:bg-tm-navy' : ''}`}>
                  <button type="button" className={`w-full ${consolidated ? '' : 'min-h-[40px]'} text-inherit focus-visible:outline focus-visible:outline-2 focus-visible:outline-tm-teal`} onClick={() => toggleSort(c.key)}>{c.label}<SortIcon active={sortColumn.key === c.key} dir={sort.dir} /></button>
                  {canResize && <ColumnResizeHandle column={c} width={widthFor(c)} preview={setDragWidth} save={saveWidth} />}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {sorted.map((r, i) => <tr role="row" key={r.id} className={i % 2 === 0 ? 'bg-[#f0f9f8] dark:bg-tm-dark-row-alt' : 'bg-white dark:bg-tm-dark-surface'}>{columns.map(c => cell(r, c))}</tr>)}
            {!sorted.length && <tr role="row"><td role="cell" colSpan={columns.length} className="p-4 text-center dark:text-tm-dark-text">No locations match the column filters.</td></tr>}
            {filtered && totalsRow(filteredTotals, filteredLabel)}
            {totalsRow(totals, fullLabel)}
          </tbody>
        </table>
      </div>
    </div>
  )
}
