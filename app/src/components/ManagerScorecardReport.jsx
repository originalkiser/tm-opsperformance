import { REPORT_STATUS_CLS } from '../utils/metricColors.js'
import { useRememberLocation } from '../hooks/useEntryLocation'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import { Review } from '../pages/ManagerScorecard'
import { MEASURES } from '../utils/managerScore.js'
import { readCards, scorecardRow } from '../utils/readManagerScore.js'
import { orderReportRows } from '../utils/reportLayoutSort.js'
import { scorecardMonths } from '../utils/scorecard.js'
import { siteStamp } from '../utils/siteClock.js'
import { PerformerList, monthLabel } from './OwnershipScorecardSection'
import { ReportLayoutColumns, ReportLayoutHeader, ReportLayoutReset, useReportTableLayout } from './ReportTableLayout'
import TmLoader from './TmLoader'

const columns = [
  { key: 'name', label: 'Site', type: 'text', width: 164, value: row => row.loc.name },
  { key: 'manager', label: 'Manager', type: 'text', width: 140, value: row => row.manager },
  ...MEASURES.map(({ key, label, max }) => ({ key, label: `${label} / ${max}`, type: 'number', width: 124,
    value: row => row.cells[key]?.points })),
  { key: 'overall', label: 'Overall', type: 'number', width: 88, value: row => row.total },
  { key: 'status', label: 'Status', type: 'text', width: 190, value: row => row.status },
]
const points = value => +value.toFixed(2)

// The measures that earned the largest and smallest share of their points.
function extremes(row) {
  const scored = Object.values(row.cells).filter(cell => cell.points != null)
    .sort((a, b) => b.points / b.max - a.points / a.max)
    .map(cell => ({ label: cell.label, value: points(cell.points), max: cell.max }))
  return { best: scored[0], worst: scored.at(-1) }
}

function cellText(cell) {
  if (!cell || cell.pending) return '—'
  return cell.points == null ? 'N/A' : points(cell.points)
}

function nextMonth(month) {
  const date = new Date(month + 'T00:00:00Z')
  date.setUTCMonth(date.getUTCMonth() + 1)
  return date.toISOString().slice(0, 10)
}

export default function ManagerScorecardReport({ locations, profile, available }) {
  const layout = useReportTableLayout('manager-scorecard', profile.id, columns, { col: 'name', dir: 'asc' })
  // The server rejects a month that has not started at a site, so stop at the
  // latest month every site has reached.
  const current = useMemo(() => locations.map(site => siteStamp(new Date(), site.timezone).slice(0, 7) + '-01').sort()[0], [locations])
  const [month, setMonth] = useState(current)
  const [revision, setRevision] = useState(0)
  const [loaded, setLoaded] = useState(null)
  const [openId, setOpenId] = useState(null)
  const [expandedId, setExpandedId] = useState(null)
  const refresh = () => setRevision(n => n + 1)

  useEffect(() => {
    if (!available || !month) return
    let active = true
    setLoaded(null)
    readCards(supabase, locations, month).then(results => { if (active) setLoaded(results) })
    return () => { active = false }
  }, [locations, month, revision, available])

  const [market,setMarket] = useState('')
  const [location,setLocation] = useState('')
  const choices=locations.filter(site=>!market || site.market===market)
  const visible=choices.filter(site=>!location || site.id===location)
  const rows=loaded && visible.map(loc=>scorecardRow(loc,loaded.get(loc.id),month))
  const ordered=rows ? orderReportRows(rows,columns,layout.sort) : []
  const index=ordered.findIndex(row=>row.loc.id===openId)
  useRememberLocation(openId,!!openId && available)

  if (!available) return <p className="py-6 text-sm">Sign in with your own account to see scores.</p>
  if (!month) return <p className="py-6 text-sm">No reporting locations are available.</p>

  const open = locations.find(site => site.id === openId)
  if (open) return <div className="mx-auto max-w-5xl space-y-4 py-2 dark:text-tm-dark-text">
    <button type="button" className="min-h-11 rounded-lg border border-tm-teal px-3 text-sm font-semibold" onClick={() => setOpenId(null)}>← All locations</button>
    <div className="flex flex-wrap gap-2 items-center">
      <strong>Individual scorecard</strong>
      {[-1,1].map(step=><button key={step} className="min-h-11 rounded-lg border px-3 disabled:opacity-40"
        disabled={index<0 || !ordered[index+step]} onClick={()=>setOpenId(ordered[index+step].loc.id)}>
        {step<0?'Previous location':'Next location'}</button>)}
    </div>
    <h2 id="manager-score-title" tabIndex={-1} className="text-xl font-bold">{open.name} · {monthLabel(month)}</h2>
    <Review key={open.id + month} site={open} profile={profile} month={month} admin onPublished={refresh} />
  </div>

  const ranked = (rows ?? []).filter(row => row.total != null).sort((a, b) => b.total - a.total)
    .map(row => ({ ...row, score: row.total + '%', ...extremes(row) }))
  const messages = [...new Set([...loaded?.values() ?? []].map(result => result.error || result.data.warning).filter(Boolean))]
  const step = 'px-2 py-1 rounded border border-gray-200 dark:border-tm-dark-border text-gray-500 hover:text-tm-blue dark:hover:text-tm-teal transition-colors disabled:opacity-40'
  const toggle = id => setExpandedId(value => value === id ? null : id)

  return <div className="space-y-4">
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <strong>Comparison view</strong>
      <label>Market <select className="bg-inherit border rounded p-2" value={market}
        onChange={e=>{setMarket(e.target.value);setLocation('')}}>
        <option value="">All markets</option>
        {[...new Set(locations.map(s=>s.market).filter(Boolean))].sort().map(m=><option key={m}>{m}</option>)}
      </select></label>
      <label className="max-w-full">Location <select className="max-w-full bg-inherit border rounded p-2" value={location}
        onChange={e=>setLocation(e.target.value)}>
        <option value="">All locations</option>
        {choices.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select></label>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <button type="button" aria-label="Previous month" className={step} onClick={() => setMonth(scorecardMonths(month)[1])}>‹</button>
        <span className="font-brand font-semibold text-tm-blue dark:text-tm-teal text-sm w-36 text-center">{monthLabel(month)}</span>
        <button type="button" aria-label="Next month" className={step} disabled={month >= current} onClick={() => setMonth(nextMonth(month))}>›</button>
        <button type="button" className={step + ' text-xs'} disabled={!rows} onClick={refresh}>Refresh</button>
      </div>
      <span className="text-xs text-gray-500 dark:text-tm-dark-muted">Select a site for its scoring rules, history and finalization. — means data is pending.</span>
    </div>
    {messages.length > 0 && <p role="alert" className="text-sm">Some scores are incomplete. {messages.join(' ')}</p>}
    {!rows ? <div role="status" aria-label="Loading scorecards" className="flex justify-center py-8"><TmLoader size={56} /></div> : <>
      {ranked.length > 0 && <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <PerformerList title="TOP PERFORMERS" badgeCls="bg-green-600" rows={ranked.slice(0, 5)} tone="top" onToggle={toggle} expandedId={expandedId} />
        <PerformerList title="BOTTOM PERFORMERS" badgeCls="bg-amber-600" rows={ranked.slice(-5).reverse()} tone="bottom" onToggle={toggle} expandedId={expandedId} />
      </div>}
      <ReportLayoutReset layout={layout} />
      <div role="region" aria-label="Manager scorecard" tabIndex={0} className="report-table-scroll rounded-xl border border-gray-200 dark:border-tm-dark-border">
        <table className="report-table site-resizable-table text-xs font-brand" style={{ width: columns.reduce((sum, column) => sum + layout.width(column), 0), minWidth: 0 }}>
          <ReportLayoutColumns columns={columns} layout={layout} />
          <thead>
            <tr className="bg-tm-blue dark:bg-tm-navy text-white">
              {columns.map(column => <ReportLayoutHeader key={column.key} column={column} layout={layout}
                data-report-key={column.key === 'name' || undefined} className={column.type === 'text' ? 'text-left' : 'report-number'} />)}
            </tr>
          </thead>
          <tbody>
            {ordered.map((row, i) => (
              <tr key={row.loc.id} className={i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-card'}>
                <th scope="row" data-report-key className="text-left font-semibold text-tm-blue dark:text-tm-teal">
                  <button type="button" className="text-left hover:underline" onClick={() => setOpenId(row.loc.id)}>{row.loc.name}</button>
                </th>
                <td className="px-3 py-2 text-gray-600 dark:text-tm-dark-text report-detail">{row.manager || '—'}</td>
                {MEASURES.map(({ key }) => <td key={key} title={row.cells[key]?.detail}
                  className={'px-1 py-2 report-number '+REPORT_STATUS_CLS[row.cells[key]?.points==null ? 'neutral'
                    : row.cells[key].lost>0 ? 'red' : 'green']}>{cellText(row.cells[key])}</td>)}
                <td className="px-3 py-2 report-number font-bold text-tm-blue dark:text-tm-teal">{row.total == null ? '—' : row.total + '%'}</td>
                <td className="px-3 py-2 text-gray-600 dark:text-tm-dark-text report-detail">{row.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>}
  </div>
}
