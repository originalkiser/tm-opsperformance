import ComplianceNetwork from '../components/ComplianceNetwork'
import { sunday } from '../utils/laborPlanner'
import { shiftDate } from '../utils/budgetRevenue'
import { ReportLayoutColumns, ReportLayoutHeader, ReportLayoutReset, useReportTableLayout } from '../components/ReportTableLayout'
import { orderReportRows } from '../utils/reportLayoutSort.js'
import ReportInformation from '../components/ReportInformation'
import { fmtDateRange } from '../components/DateSelector'
import { Fragment, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import NavBar from '../components/NavBar'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { localChecklistDate, weeklyCycleCutover } from '../utils/checklistRules'
import { complianceTimestamp, complianceStatusLabels, complianceRange, fetchChecklistCompliance, selectedComplianceRows, summarizeCompliance, downloadComplianceCsv, complianceShortcutRequest, complianceShortcutRange, compliancePeriodLabel, groupComplianceLocations } from '../utils/checklistCompliance'

import { dailyEntryRows, dailyEntrySites, dailyEntryTemplates, fetchDailyEntryCompliance } from '../utils/dailyEntryCompliance'
import { downloadChecklistComplianceWorkbook } from '../utils/checklistComplianceWorkbook'

const control = 'block min-h-11 w-full rounded-md border border-slate-300 bg-white p-2 text-sm dark:border-tm-dark-border dark:bg-tm-dark-surface'
const statusClass = { early_close: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200', submitted_late: 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200', pending: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', excused: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', not_applicable: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300', submitted_on_time: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200', completed_late: 'bg-violet-100 text-violet-950 dark:bg-violet-950 dark:text-violet-200', overdue: 'bg-amber-100 text-amber-950 dark:bg-amber-950 dark:text-amber-200', submitted: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200', draft: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200', discarding: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200', missing: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200', future: 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300' }

const complianceColumns = [
  { key: 'name', label: 'Location', type: 'text', width: 260, value: group => group.site.site_code },
  { key: 'percent', label: 'Compliance', type: 'number', width: 128, value: group => group.summary.percent },
  { key: 'complete', label: 'Compliant / eligible', type: 'number', width: 144,
    value: group => group.summary.total ? group.summary.complete : null },
]

export default function ChecklistCompliance({ embedded = false, dailyEntry = false } = {}) {
  const { user, profile, locations, managerPreview, previewSiteId } = useAuth()
  const layout = useReportTableLayout(dailyEntry ? 'daily-entry-compliance' : 'checklist-compliance',
    user?.id || profile?.id, complianceColumns, { col: 'name', dir: 'asc' })
  const authorized = !!user && profile?.is_active === true && !profile.deleted_at && ['admin', 'store'].includes(profile.role)
  let initialDate = ''
  try { initialDate = localChecklistDate(locations[0]?.timezone) } catch { /* A chosen report date is required if location metadata is unavailable. */ }
  const entrySites = dailyEntry ? dailyEntrySites(locations, profile, managerPreview, previewSiteId) : []
  const reportName = dailyEntry ? 'Daily Entry' : 'Checklist Compliance'
  const [both, setBoth] = useState(true)
  const [cadence, setCadence] = useState('daily')
  const [shortcut, setShortcut] = useState('wtd'), [serverNow, setServerNow] = useState(null)
  const [expanded, setExpanded] = useState({})
  const [start, setStart] = useState(initialDate), [end, setEnd] = useState(initialDate), [week, setWeek] = useState(initialDate)
  const [market, setMarket] = useState(''), [site, setSite] = useState(''), [status, setStatus] = useState('all')
  const [refresh, setRefresh] = useState(0), [result, setResult] = useState(null), [failure, setFailure] = useState(null)
  const [excludedDates, setExcludedDates] = useState([]), [exclusion, setExclusion] = useState('')
  const [exporting, setExporting] = useState(false), [exportError, setExportError] = useState('')
  const request = useRef(0)
  let range, validation = ''
  try { range = shortcut && (!dailyEntry || entrySites.length) ? complianceShortcutRequest(shortcut, dailyEntry ? entrySites : locations.filter(l => l.exclude_from_reporting !== true), serverNow ? new Date(serverNow) : new Date()) : cadence==='weekly' ? {start:sunday(week),end:shiftDate(sunday(week),6)} : complianceRange(cadence,start,end,weeklyCycleCutover) } catch (error) { validation = error.message }
  const accountScope = `${user?.id}:${profile?.role}:${profile?.location_id}:${managerPreview}:${previewSiteId}:${locations.map(location => location.id).sort().join(',')}`
  const scope = `${dailyEntry}:${entrySites.map(l => [l.id,l.timezone,l.show_budget_tracking,l.show_ownership_tools]).join(',')}:${authorized}:${accountScope}:${cadence}:${shortcut}:${range?.start}:${range?.end}:${refresh}`
  const data = authorized && result?.scope === scope ? result.data : null
  const error = failure?.scope === scope ? failure.message : ''
  const loading = authorized && !!range && !data && !error

  useEffect(() => { setMarket(''); setSite(''); setStatus('all') }, [accountScope])
  useEffect(() => {
    if (!data) return
    if (market && !data.locations.some(location => location.market === market)) { setMarket(''); setSite('') }
    else if (site && !data.locations.some(location => location.id === site && (!market || location.market === market))) setSite('')
  }, [data, market, site])

  useEffect(() => {
    const current = ++request.current
    setResult(null); setFailure(null)
    if (!authorized || !range) return
    const load = dailyEntry ? fetchDailyEntryCompliance(supabase, entrySites, range) : fetchChecklistCompliance(supabase, range)
    load.then(data => {
      if (request.current === current) {
        setServerNow(data.generated_at)
        setResult({ scope, data: managerPreview && !dailyEntry ? { ...data, locations: data.locations.filter(l => l.id === previewSiteId), submissions: data.submissions.filter(r => r.location_id === previewSiteId), weekly_periods: data.weekly_periods?.filter(r => r.location_id === previewSiteId) } : data })
      }
    }).catch(error => {
      if (request.current === current) setFailure({ scope, message: error.message })
    })
    return () => { request.current++ }
  }, [scope])

  useEffect(() => { setStatus('all') }, [cadence])
  useEffect(() => { setExcludedDates([]); setExclusion('') }, [accountScope, cadence, shortcut, range?.start, range?.end])
  useEffect(() => { setExpanded({}) }, [scope, market, site, status])

  const markets = [...new Set((data?.locations || []).map(location => location.market).filter(Boolean))].sort()
  const sites = (data?.locations || []).filter(location => !market || location.market === market)
  const exportLocations = sites.filter(location => !site || location.id === site)
  const exportRows = reportCadence => (dailyEntry ? dailyEntryRows(data, range, shortcut) : selectedComplianceRows(data, reportCadence, range, shortcut))
    .filter(row => (!market || row.site.market === market) && (!site || row.site.id === site))
  const locationRows = data ? exportRows(cadence) : []
  const dailyExportRows = cadence === 'daily' ? locationRows : data ? exportRows('daily') : []
  const eligibleDates = [...new Set(dailyExportRows.filter(row => row.score !== null).map(row => row.period))].sort()
  const exclusions = excludedDates.filter(date => eligibleDates.includes(date))
  async function exportWorkbook() {
    setExporting(true)
    setExportError('')
    try {
      await downloadChecklistComplianceWorkbook({ dailyRows: dailyExportRows, weeklyRows: dailyEntry ? [] : exportRows('weekly'), entryTemplates: dailyEntry ? dailyEntryTemplates : undefined, locations: exportLocations, range, excludedDates: exclusions, market })
    } catch {
      setExportError('Could not create the Excel report. Please try again.')
    } finally {
      setExporting(false)
    }
  }
  const rows = locationRows.filter(row => status === 'all' || (status === 'complete' && row.score === 100) || (status === 'incomplete' && row.score === 0) || (status === 'missing' && row.missing.length > 0) || (status === 'progress' && row.inProgress.length > 0) || (status === 'overdue' && row.overdue?.length > 0) || (status === 'late' && row.late?.length > 0) || (status === 'pending' && compliancePeriodLabel(row) === 'Pending'))
  const summary = summarizeCompliance(locationRows)
  const groups = groupComplianceLocations(locationRows, rows)
  const pending = locationRows.filter(row => compliancePeriodLabel(row) === 'Pending').length
  const PeriodDetails = dailyEntry ? 'div' : 'details'
  const Content = embedded ? 'div' : 'main'
  const units = cadence === 'daily' ? 'site-days' : 'site-weeks'
  if (!authorized) return <div>{!embedded && <NavBar />}<p role="alert" className="p-4">An active reporting account is required to view completion reporting.</p></div>
  return <div className="min-h-screen bg-tm-cream text-slate-900 dark:bg-tm-dark-bg dark:text-tm-dark-text">
    {!embedded && <NavBar />}
    <Content data-update-safe-view={!exporting && !exclusion || undefined} className="mx-auto max-w-7xl space-y-2 p-2 sm:p-3">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs font-bold uppercase tracking-widest text-tm-blue dark:text-tm-teal">Operations reporting</p>{!embedded && <h1 className="mt-1 text-2xl font-bold">{reportName}</h1>}<p className="mt-1 text-sm text-slate-600 dark:text-tm-dark-muted">{profile.role === 'admin' ? 'All reporting locations' : 'Your assigned reporting locations'} · {dailyEntry ? 'Morning entry completion' : 'Daily and weekly compliance'}</p></div>
        {!dailyEntry && <Link to="/checklists" className="rounded-md border border-tm-blue px-3 py-2 text-sm font-semibold dark:border-tm-teal">Back to Manager Checklists</Link>}
      </header>

      <section aria-label="Report filters" className="report-toolbar space-y-2 rounded-xl border border-slate-200 bg-white p-2 dark:border-tm-dark-border dark:bg-tm-dark-card">
        <div className="flex flex-wrap justify-between gap-3">
          {!dailyEntry && <div className="flex gap-2" role="group" aria-label="Reporting period">
            <button aria-pressed={both} className={both ? 'rounded-md px-3 bg-tm-navy text-white dark:bg-tm-teal dark:text-tm-navy' : 'rounded-md border px-3'} onClick={()=>{setBoth(true);setCadence('daily')}}>Both</button>
            {['daily', 'weekly'].map(value => <button key={value} aria-pressed={!both && cadence === value} onClick={() => {setBoth(false);setCadence(value)}} className={`min-h-11 rounded-md px-3 text-sm font-semibold ${!both && cadence === value ? 'bg-tm-navy text-white dark:bg-tm-teal dark:text-tm-navy' : 'border border-slate-300 dark:border-tm-dark-border'}`}>{value === 'daily' ? 'Daily' : 'Weekly'}</button>)}
          </div>}
          <div className="flex gap-2" role="group" aria-label="Date shortcuts">
            {[['lw', 'LW', 'Last week'], ['wtd', 'WTD', 'Week to date'], ['mtd', 'MTD', 'Month to date']].map(([value, label, title]) => <button key={value} title={title} aria-label={`${label} · ${title}`} aria-pressed={shortcut === value} onClick={() => setShortcut(value)} className={`min-h-11 rounded-md border px-3 text-sm font-bold ${shortcut === value ? 'border-tm-blue bg-tm-blue text-white dark:border-tm-teal dark:bg-tm-teal dark:text-tm-navy' : 'border-slate-300 dark:border-tm-dark-border'}`}>{label}</button>)}
          </div>
        </div>
        <p className="text-sm font-medium">{shortcut ? { lw: 'Last complete week', wtd: 'Week to date', mtd: 'Month to date' }[shortcut] : 'Manual dates'} · {range ? `${fmtDateRange(range.start, range.end)}` : 'Choose dates'}<span className="block text-xs font-normal text-slate-500 dark:text-tm-dark-muted">Site-local dates{cadence === 'weekly' ? ' · Whole intersecting reporting weeks' : ''}</span></p>
        <details className="rounded-md border border-slate-200 p-3 dark:border-tm-dark-border">
          <summary className="cursor-pointer text-sm font-semibold">Dates and filters</summary>
        <div className="mt-3 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {cadence === 'daily' ? <>
            <label className="text-sm font-medium">Start date<input className={control} aria-label="Start date" type="date" value={shortcut ? range?.start || start : start} onChange={event => { setEnd(range?.end || end); setShortcut(null); setStart(event.target.value) }} /></label>
            <label className="text-sm font-medium">End date<input className={control} aria-label="End date" type="date" value={shortcut ? range?.end || end : end} onChange={event => { setStart(range?.start || start); setShortcut(null); setEnd(event.target.value) }} /></label>
          </> : <label className="text-sm font-medium">Week containing (manual)<input className={control} aria-label="Week containing" type="date" value={week} onChange={event => { setShortcut(null); setWeek(event.target.value) }} /></label>}
          <label className="text-sm font-medium">Market<select className={control} aria-label="Market" value={market} onChange={event => { setMarket(event.target.value); setSite('') }}><option value="">All markets</option>{markets.map(value => <option key={value}>{value}</option>)}</select></label>
          <label className="text-sm font-medium">Location<select className={control} aria-label="Location" value={site} onChange={event => setSite(event.target.value)}><option value="">All locations</option>{sites.map(location => <option key={location.id} value={location.id}>{location.site_code} · {location.name}</option>)}</select></label>
          <label className="text-sm font-medium">Show<select className={control} aria-label="Completion status" value={status} onChange={event => setStatus(event.target.value)}><option value="all">All statuses</option><option value="complete">100% complete</option><option value="incomplete">0% complete</option><option value="pending">Pending periods</option><option value="missing">{dailyEntry ? 'Missing entries' : 'Missing checklists'}</option><option value="progress">In progress</option><option value="overdue">Overdue</option>{!dailyEntry && <option value="late">{cadence === 'weekly' ? 'Completed Late' : 'Submitted late'}</option>}</select></label>
        </div>
        </details>
        <ReportInformation>
        {dailyEntry ? <p className="text-xs">A site-day is compliant when all enabled morning entries are complete. Budget Tracker uses the saved daily entry completion rules. Ownership Log requires a submitted post. Today is pending until 10 a.m. site-local or until all enabled entries are complete. Future days and pending days are excluded from scores. Status filters detail and CSV; market, location and Excel date exclusions apply to the workbook.</p> : <>
        <p className="text-xs text-slate-600 dark:text-tm-dark-muted">{cadence === 'daily' ? 'Opening is due by 9:00 AM, Mid-Day by 3:00 PM and Closing by 9:00 PM site-local. A delayed opening moves the Opening deadline by the same amount. Mid-Day is excused for a scheduled close before 3:00 PM. All other applicable submissions are required for 100%. Late daily submissions count. A day stays pending until all required checks are submitted or an unfinished check passes its deadline.' : 'New-policy weeks require all applicable weekly checklists on time; missing or Completed Late is 0%. Earlier weeks retain completion-only scoring.'} {range ? `Selected dates: ${range.start} through ${range.end}. ` : ''}{cadence === 'weekly' ? 'Weekly LW, WTD and manual weeks show checklist cycles ending in the range. MTD includes intersecting cycles. ' : ''}{shortcut ? 'Shortcuts use each site’s local date; exact site ranges appear below. ' : ''}Dates follow each site’s time zone. Report weeks run Sunday through Saturday. Checklist cycles run Tuesday through Monday beginning December 8, 2026. Earlier reporting periods keep their original dates. Incomplete work is overdue only after its applicable deadline; in-progress and Completed Late remain separately visible.</p>
        <p className="mt-2 text-xs text-slate-500 dark:text-tm-dark-muted">Site percentages cover all selected eligible periods, regardless of the status filter. The status filter applies to period details and CSV. Daily exclusions apply to the network summary and workbook. Future periods are excluded. Recorded closures exclude daily checklists. When the weekly deadline falls on a closed day, on-time submissions keep credit and outstanding checklists are excused. A fully excused week is N/A.</p>
        </>}
        </ReportInformation>
        <div className="flex flex-wrap items-center gap-3">
          <button className="min-h-11 rounded-md bg-tm-blue px-4 font-semibold text-white disabled:opacity-50" disabled={loading || !range} onClick={() => setRefresh(value => value + 1)}>{loading ? 'Loading…' : 'Refresh'}</button>
          <button className="min-h-11 rounded-md border border-slate-300 px-4 font-semibold disabled:opacity-50 dark:border-tm-dark-border" disabled={!data || !rows.length} onClick={() => downloadComplianceCsv(rows, cadence, range, data.generated_at, dailyEntry ? dailyEntryTemplates : undefined)}>Export detailed rows (CSV)</button>
          <button className="min-h-11 rounded-md bg-tm-navy px-4 font-semibold text-white disabled:opacity-50 dark:bg-tm-teal dark:text-tm-navy" disabled={!data || !exportLocations.length || exporting} onClick={exportWorkbook}>{exporting ? 'Preparing Excel…' : 'Export Excel'}</button>
          {data && <span className="text-xs text-slate-500 dark:text-tm-dark-muted">Snapshot: {new Date(data.generated_at).toISOString().replace('T', ' ').slice(0, 19)} UTC</span>}
        </div>
        {data && eligibleDates.length > 0 && <details className="rounded-md border border-slate-200 p-3 dark:border-tm-dark-border">
          <summary className="cursor-pointer text-sm font-semibold">{dailyEntry ? 'Exclude dates from daily Excel compliance' : 'Exclude dates from daily summary and Excel'}{exclusions.length ? ` (${exclusions.length})` : ''}</summary>
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-sm">Business date<select className={control} aria-label="Date to exclude" value={exclusion} onChange={event => setExclusion(event.target.value)}>
              <option value="">Choose a date</option>
              {eligibleDates.filter(date => !exclusions.includes(date)).map(date => <option key={date}>{date}</option>)}
            </select></label>
            <button type="button" className="min-h-11 rounded-md border px-3 text-sm font-semibold disabled:opacity-50" disabled={!eligibleDates.includes(exclusion) || exclusions.includes(exclusion)} onClick={() => { setExcludedDates(dates => [...dates, exclusion]); setExclusion('') }}>Exclude date</button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">{[...exclusions].sort().map(date => <button type="button" key={date} aria-label={`Include ${date} again`} className="min-h-11 rounded-md border px-3 text-sm" onClick={() => setExcludedDates(dates => dates.filter(value => value !== date))}>{date} ×</button>)}</div>
        </details>}
        {exportError && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{exportError}</p>}
      </section>
      {validation && <p role="alert">{validation}</p>}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-4 text-red-800 dark:bg-red-950 dark:text-red-200">{error}</p>}
      {loading && <p role="status">Loading {dailyEntry ? 'daily entry' : 'checklist'} completion…</p>}
      {data && <>
        {!dailyEntry && (both || cadence==='daily') && <ComplianceNetwork cadence="daily" locations={exportLocations} rows={dailyExportRows} {...{market,range,exclusions}} />}
        {!dailyEntry && (both || cadence==='weekly') && <ComplianceNetwork cadence="weekly" locations={exportLocations} rows={exportRows('weekly')} {...{market,range}} />}
        <PeriodDetails open={!dailyEntry && status!=='all' || undefined} className="space-y-2">
        {!dailyEntry && <summary className="cursor-pointer font-semibold py-2">{cadence==='daily' ? 'Daily' : 'Weekly'} period details · includes excluded dates</summary>}
        <section aria-label="Completion summary" className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 dark:border-tm-dark-border dark:bg-tm-dark-card">
          <p><strong className="text-xl">{summary.percent === null ? 'N/A' : `${summary.percent}%`}</strong> <span className="text-sm">overall · {summary.complete} / {summary.total} compliant {units}</span></p>
          <p className="text-sm text-slate-600 dark:text-tm-dark-muted">{groups.length} locations · {pending} pending periods{summary.completedLate ? ` · ${summary.completedLate} ${cadence === 'daily' ? 'submitted late' : 'checklists Completed Late'}` : ''}</p>
        </section>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="max-w-3xl text-xs text-slate-500 dark:text-tm-dark-muted">{dailyEntry ? 'Expand a site to see Budget Tracker and Ownership Log completion by date.' : cadence === 'daily' ? 'Site-local deadlines · Opening 9:00 AM · Mid-Day 3:00 PM · Closing 9:00 PM. Delayed openings extend Opening. Pending days are excluded. Late submissions count.' : 'Open weekly periods awaiting completion are pending until the deadline. Future periods are excluded. Expand a site for details.'}</p>
          <div className="flex flex-wrap gap-2">
            <ReportLayoutReset layout={layout} />
            <button disabled={!groups.length} onClick={() => setExpanded(Object.fromEntries(groups.map(group => [group.site.id, true])))} className="min-h-11 rounded-md border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50 dark:border-tm-dark-border">Expand All</button>
            <button disabled={!Object.values(expanded).some(Boolean)} onClick={() => setExpanded({})} className="min-h-11 rounded-md border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50 dark:border-tm-dark-border">Collapse All</button>
          </div>
        </div>
        {!groups.length ? <p role="status" className="rounded-lg bg-white p-6 dark:bg-tm-dark-card">No {dailyEntry ? 'daily entry' : 'checklist'} periods match these filters.</p> : <div role="region" aria-label="Compliance by location" tabIndex={0} className="report-table-scroll [container-type:inline-size] rounded-xl border border-slate-200 bg-white dark:border-tm-dark-border dark:bg-tm-dark-card">
          <table className="report-table site-resizable-table text-left" style={{ width: complianceColumns.reduce((sum, column) => sum + layout.width(column), 0), minWidth: 0 }} aria-label="Compliance by location"><caption className="sr-only">Location summaries; expand to reveal individual reporting periods</caption>
            <ReportLayoutColumns columns={complianceColumns} layout={layout} />
            <thead className="bg-tm-navy text-white"><tr>{complianceColumns.map(column => <ReportLayoutHeader key={column.key}
              column={column} layout={layout} data-report-key={column.key === 'name' || undefined} className={column.key === 'name' ? 'text-left' : 'report-number'} />)}</tr></thead>
            <tbody>{orderReportRows(groups, complianceColumns, layout.sort).map(group => <Fragment key={group.site.id}>
              <tr className="border-t border-slate-200 dark:border-tm-dark-border" data-location-summary={group.site.id}>
                <th scope="row" data-report-key>
                  <button aria-expanded={!!expanded[group.site.id]} aria-controls={`periods-${group.site.id}`} onClick={() => setExpanded(value => ({ ...value, [group.site.id]: !value[group.site.id] }))} className="flex w-full items-start gap-1.5 text-left">
                    <span aria-hidden="true" className="mt-0.5">{expanded[group.site.id] ? '▾' : '▸'}</span>
                    <span className="min-w-0 break-words"><span className="font-bold">{group.site.site_code} · {group.site.name}</span>{shortcut && (() => { const r = complianceShortcutRange(shortcut, group.site.local_today); return r.start !== range.start || r.end !== range.end ? <span className="block text-xs font-normal text-slate-500 dark:text-tm-dark-muted">{fmtDateRange(r.start, r.end)}</span> : null })()}{(group.pending > 0 || group.late > 0) && <span className="ml-1 text-[11px] font-normal">· {[group.pending ? `${group.pending} Pending` : '', group.late ? `${group.late} Completed Late` : ''].filter(Boolean).join(' · ')}</span>}</span>
                  </button>
                </th>
                <td className="report-number font-bold">{group.summary.percent === null ? 'N/A' : `${group.summary.percent}%`}</td>
                <td className="report-number font-semibold">{group.summary.complete} / {group.summary.total}</td>
              </tr>
              {expanded[group.site.id] && <tr id={`periods-${group.site.id}`}><td colSpan={3} className="bg-slate-50 p-3 dark:bg-tm-dark-surface sm:p-4">
                <section aria-label={`${group.site.site_code} reporting periods`} className="space-y-2 max-w-[calc(100cqw-2rem)]">
                  <p className="text-xs text-slate-500 dark:text-tm-dark-muted">{group.site.timezone} · {group.rows.length} matching {cadence === 'daily' ? 'days' : 'weeks'}{status !== 'all' ? ' · status filter applies to details' : ''}</p>
                  {group.rows.map(row => <article key={row.period} className="rounded-lg border border-slate-200 bg-white p-3 dark:border-tm-dark-border dark:bg-tm-dark-card">
                    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{row.period}{cadence === 'weekly' ? ` – ${row.end}` : ''}</h3><p className="text-sm font-semibold">{compliancePeriodLabel(row)} · {row.score === null ? 'N/A' : `${row.score}%`}{row.current && row.score !== 100 ? ' so far' : ''}</p></div>
                    {row.weeklyTiming && <p className="mt-1 text-xs text-slate-600 dark:text-tm-dark-muted">Due Monday {row.weeklyTiming.due_date}, 11:59 p.m. site-local</p>}
                    {row.isPilot && <p className="text-xs text-slate-500 dark:text-tm-dark-muted">Historical pilot</p>}
                    <ul className="mt-2 flex flex-wrap gap-2" aria-label={dailyEntry ? 'Daily entry statuses' : 'Required checklist statuses'}>{row.cells.map(cell => <li key={cell.key} className={`rounded-md px-2.5 py-1.5 text-xs ${statusClass[cell.displayStatus || cell.status]}`}><span className="font-semibold">{cell.label}:</span> {complianceStatusLabels[cell.displayStatus || cell.status]}{cell.displayStatus === 'overdue' ? ` (${complianceStatusLabels[cell.status]})` : ''}{cell.isPilot ? ' · Pilot' : ''}
                      {cell.status === 'submitted' && <span className="block">{complianceTimestamp(cell, row.site.timezone)}</span>}
                    </li>)}</ul>
                  </article>)}
                </section>
              </td></tr>}
            </Fragment>)}</tbody>
          </table>
        </div>}
        </PeriodDetails>
      </>}
    </Content>
  </div>
}
