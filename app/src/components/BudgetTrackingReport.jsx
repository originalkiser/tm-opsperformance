import { checklistTimestamp } from '../utils/checklistRules'
import DailyCompletedBy from './DailyCompletedBy'
import EntryDraftNotice from './EntryDraftNotice'
import { ReportLayoutColumns, ReportLayoutHeader, ReportLayoutReset, useReportTableLayout } from './ReportTableLayout'
import { orderReportRows } from '../utils/reportLayoutSort.js'
import { shiftDate } from '../utils/budgetRevenue'
import ReportInformation from './ReportInformation'
import useBudgetLabels from '../hooks/useBudgetLabels'
import { budgetFieldWording, budgetDisplayFields } from '../utils/budgetLabels'
import useBudgetReport from '../hooks/useBudgetReport'
import { completedBudgetReportPeriod } from '../utils/budgetReportRows'
import CashReconciliationSection from './CashReconciliationSection'
import BudgetRevenueFields from './BudgetRevenueFields'
import { reportedRevenuePace } from '../utils/budgetRevenueReporting'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import useBudgetDailyEntry from '../hooks/useBudgetDailyEntry'
import BudgetRevenueSummary from './BudgetRevenueSummary'
import BudgetRevenueNotes from './BudgetRevenueNotes'
import BudgetScoreDetails from './BudgetScoreDetails'
import BudgetCashCell from './BudgetCashCell'
import { REPORT_STATUS_CLS } from '../utils/metricColors'
import { displayMoney, displayCount } from '../utils/budgetDisplay'
import { useState } from 'react'
import TmLoader from './TmLoader'
import { PaceBadge } from './BudgetTrackingSection'
import { toDateStr, pct1 } from '../utils/budgetMath'
import {
  YESTERDAY_FIELDS, MTD_FIELDS, budgetCountFields,
  isFieldMissing, isDayComplete,

} from '../utils/budgetDailyFields'
const todayStr = () => toDateStr(new Date())

function EditIcon() {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5">
      <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z"/>
    </svg>
  )
}

// ── Edit modal — Daily Entry, scoped to one site ──────────────────────────────

function DailyEntryPane({ location }) {
  const { labels, error: wordingError } = useBudgetLabels()
  const { profile } = useAuth()
  const [entryDate, setEntryDate] = useState(todayStr)
  const { dailyGoals, goalError, form, entry, target, loading, saving, attemptedSave, error, saved, set, missing, missingName, revenueError, mtdRevenue, historicalRevenue, handleSave, draftInfo, conflict } = useBudgetDailyEntry(location.id, entryDate, undefined, location, profile?.id)
  const rev = error ? { pct: null, onTrack: null, reported: {} } : reportedRevenuePace(mtdRevenue, historicalRevenue, target?.revenue_goal, entryDate, dailyGoals, location.id)

  const baseInputCls = 'min-w-0 w-full border-2 rounded-lg px-2.5 py-1.5 text-xs bg-white dark:bg-tm-dark-surface text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 font-brand'
  const fieldCls = (key) => {
    if (!isFieldMissing(form, key)) return `${baseInputCls} border-gray-300 dark:border-tm-dark-border focus:ring-tm-teal`
    return attemptedSave
      ? `${baseInputCls} border-red-500 focus:ring-red-400`
      : `${baseInputCls} border-orange-400 focus:ring-orange-300`
  }
  const complete = isDayComplete(entry)



  return (
    <div data-update-block={saving || loading || !!error || undefined} className={`space-y-4 ${complete ? 'rounded-xl ring-2 ring-green-200 dark:ring-green-900/40 p-3 -m-3' : ''}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-gray-400 dark:text-tm-dark-muted">Editing {entryDate}'s entry — resets fresh each new day.</p>
        {complete && (
          <span className="flex items-center gap-1 text-[10px] font-brand font-bold text-green-600 dark:text-green-400">
            <svg viewBox="0 0 20 20" fill="currentColor" className="w-3.5 h-3.5"><path fillRule="evenodd" d="M16.704 4.153a.75.75 0 01.143 1.052l-8 10.5a.75.75 0 01-1.127.075l-4.5-4.5a.75.75 0 011.06-1.06l3.894 3.893 7.48-9.817a.75.75 0 011.05-.143z" clipRule="evenodd"/></svg>
            Done · Last saved {checklistTimestamp(entry.updated_at, location?.timezone)}
          </span>
        )}
      </div>
<label className="block text-xs mb-3">Morning entry date (revenue is for the prior business day)
        <input aria-label="Morning entry date" type="date" max={todayStr()} value={entryDate} disabled={saving} onChange={e => { if (e.target.value && e.target.value <= todayStr()) setEntryDate(e.target.value) }} className="ml-2 border rounded p-1 text-gray-800" />
      </label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {revenueError && <p role="alert" className="text-sm text-red-600">{revenueError}</p>}
      {wordingError && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{wordingError}</p>}
      {draftInfo && <EntryDraftNotice info={draftInfo} saving={saving} />}
      {saved && <p role="status" className="text-sm text-green-600">Entry saved.</p>}
      <fieldset disabled={conflict || saving || loading || !!error}>
      <div className="grid grid-cols-2 gap-3">
        {budgetDisplayFields(budgetCountFields([...YESTERDAY_FIELDS, ...MTD_FIELDS], location), labels).map(f => (
          <div key={f.key}>
            <label className="block text-[10px] font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-0.5">
              {f.label}{f.hint && <span className="block whitespace-pre-line break-words normal-case italic text-gray-400">{f.hint}</span>}
            </label>
            <input type="number" min="0" aria-label={f.label} value={form[f.key]} onChange={e => set(f.key, e.target.value)} className={fieldCls(f.key)} />
          </div>
        ))}
        <div className="col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3"><BudgetRevenueFields labels={labels} entryDate={entryDate} form={form} set={set} fieldCls={fieldCls} /></div>
        <CashReconciliationSection labels={labels} attemptedSave={attemptedSave} showExpected={profile?.role === 'admin'} locationId={location.id} timeZone={location.timezone} entryDate={entryDate} form={form} entry={entry} set={set} disabled={saving || loading || !!error} />
         <div>

          {goalError && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{goalError}</p>}
          <BudgetRevenueSummary dailyGoals={dailyGoals} locationId={location.id} revenue={mtdRevenue} historical={historicalRevenue} />
          <div className="mt-2 text-xs text-gray-800 dark:text-gray-100">Revenue %: {pct1(rev.pct)} · Revenue Pace: {rev.onTrack == null ? '—' : rev.onTrack ? 'On Track' : 'Off Track'}{rev.reported.provisional && <span className="block text-amber-800 dark:text-amber-300">Provisional · through {rev.reported.throughDate}</span>}</div>
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-0.5">{budgetFieldWording('mtd_membership_actual', labels).label}</label>
          <input aria-label={budgetFieldWording('mtd_membership_actual', labels).label} type="number" min="0" value={form.mtd_membership_actual} onChange={e => set('mtd_membership_actual', e.target.value)} className={fieldCls('mtd_membership_actual')} />
                {budgetFieldWording('mtd_membership_actual', labels).helper && <p className="mt-1 whitespace-pre-line break-words text-xs">{budgetFieldWording('mtd_membership_actual', labels).helper}</p>}
        </div>
        <div>
          <label className="block text-[10px] font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-0.5">{budgetFieldWording('current_reviews', labels).label}</label>
          <input aria-label={budgetFieldWording('current_reviews', labels).label} type="number" min="0" value={form.current_reviews} onChange={e => set('current_reviews', e.target.value)} className={fieldCls('current_reviews')} />
                {budgetFieldWording('current_reviews', labels).helper && <p className="mt-1 whitespace-pre-line break-words text-xs">{budgetFieldWording('current_reviews', labels).helper}</p>}
        </div>
              <div>
          <label className="block text-[10px] font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide mb-0.5">{budgetFieldWording('current_rating', labels).label}</label>
          <input aria-label={budgetFieldWording('current_rating', labels).label} type="number" min="0" max="5" step="0.01" value={form.current_rating} onChange={e => set('current_rating', e.target.value)} className={fieldCls('current_rating')} />
                {budgetFieldWording('current_rating', labels).helper && <p className="mt-1 whitespace-pre-line break-words text-xs">{budgetFieldWording('current_rating', labels).helper}</p>}
        </div>
      </div>
        <DailyCompletedBy entry={entry} value={form.completed_by_name} onChange={name => set('completed_by_name', name)} />
      </fieldset>
      <div className="flex items-center gap-3">
        <button onClick={handleSave} disabled={conflict || saving || loading || !!error || !!revenueError || missingName} className="px-4 py-2 rounded-lg bg-tm-teal text-tm-navy font-bold text-xs hover:brightness-110 transition-colors disabled:opacity-50">
          {saving ? 'Saving…' : entry ? 'Update Entry' : 'Save Entry'}
        </button>
        {attemptedSave && missing > 0 && (
          <span className="text-[10px] font-brand font-bold text-red-600 dark:text-red-400">
            {missing} field{missing !== 1 ? 's' : ''} need{missing === 1 ? 's' : ''} to be updated
          </span>
        )}
      </div>
    </div>
  )
}

function EditModal({ location, onClose }) {
  return (
    <div className="fixed inset-0 z-[300] flex items-center justify-center">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-white dark:bg-tm-dark-card rounded-2xl shadow-2xl z-10 w-full max-w-md mx-4 max-h-[90vh] flex flex-col">
        <div className="bg-tm-navy dark:bg-tm-dark-nav text-white px-5 py-3.5 rounded-t-2xl flex items-center justify-between shrink-0">
          <div className="font-brand font-bold text-sm">{location.name}</div>
          <button onClick={onClose} className="text-white/60 hover:text-white text-xl">×</button>
        </div>
        <div className="overflow-y-auto flex-1 p-5">
          <p className="text-[10px] text-gray-400 dark:text-tm-dark-muted mb-3">
            Edit daily entries here. Manage monthly targets in <strong>Leadership → Budget Targets</strong>.
          </p>
          <DailyEntryPane location={location} />
        </div>
      </div>
    </div>
  )
}

// ── Main report ───────────────────────────────────────────────────────────────

const budgetColumns = [
  { key: 'rank', label: 'Rank', type: 'number', width: 72, value: row => row.rank },
  { key: 'name', label: 'Site', type: 'text', width: 160, value: row => row.loc.name },
  { key: 'dailyConv', label: 'Yesterday Conv', type: 'number', value: row => row.formatting.yesterdayAvailable ? row.yst.conversion : null },
  { key: 'dailyMix', label: 'Yesterday P-Mix', type: 'number', value: row => row.formatting.yesterdayAvailable ? row.yst.pmix : null },
  { key: 'cash', label: 'Yesterday CASH', type: 'number', value: row => row.cash.amount },
  { key: 'mtdConv', label: 'MTD Conv', type: 'number', value: row => row.formatting.mtdAvailable ? row.mtd.conversion : null },
  { key: 'mtdMix', label: 'MTD P-Mix', type: 'number', value: row => row.formatting.mtdAvailable ? row.mtd.pmix : null },
  { key: 'revenue', label: 'MTD Revenue', type: 'number', width: 150, value: row => row.rev.reported.amount },
  { key: 'revenuePercent', label: 'Revenue %', type: 'number', value: row => row.rev.pct },
  { key: 'goal', label: 'MTD Goal %', type: 'number', value: row => row.plan.progress },
  { key: 'members', label: 'Active Members', type: 'number', value: row => row.official ? row.official.members.value : row.entry?.mtd_membership_actual },
  { key: 'pace', label: 'Membership Pace', type: 'number', value: row => row.formatting.membershipOnTrack == null ? null : Number(row.formatting.membershipOnTrack) },
  { key: 'notes', label: 'Notes', type: 'text', width: 167, sortable: false },
  { key: 'rating', label: 'Rating', type: 'number', value: row => row.entry?.current_rating },
  { key: 'score', label: 'Score', type: 'number', value: row => row.score },
  { key: 'completedBy', label: 'Completed by', type: 'text', width: 168, value: row => row.completedBy },
]

export default function BudgetTrackingReport({ locations, dateRange }) {
  const { user, profile } = useAuth()
  const layout = useReportTableLayout('budget-tracking', user?.id || profile?.id, budgetColumns, { col: 'rank', dir: 'asc' })
  const period = completedBudgetReportPeriod({ ...dateRange, preset: dateRange.preset === 'custom' ? 'month_to_date' : dateRange.preset }, locations)
  const { rows, loading, reportingDate: effectiveReportingDate, goalError: reportGoalError, error: reportError, refresh: fetchAll } =
    useBudgetReport(locations, period.supported ? period.reportingDate : null)
  const reportingDate = effectiveReportingDate ?? period.reportingDate
  const businessDate = effectiveReportingDate ? shiftDate(effectiveReportingDate, -1) : period.businessDate
  const [editingLoc, setEditingLoc] = useState(null)

  if (!period.supported) return <p className="text-sm text-gray-500">Budget scoring requires a completed business-date range starting on the first day of the month.</p>
  if (loading) return <div><div className="flex justify-center py-12"><TmLoader /></div></div>
  if (reportError) return <div><p role="alert" className="text-red-600">{reportError}</p></div>
  if (!locations.length) return <div className="text-sm text-gray-400 dark:text-tm-dark-muted py-10 text-center">No sites have Budget Tracking enabled yet. Turn it on in Admin → Locations.</div>

  return (
    <div>
      {reportGoalError && <p role="status" className="text-xs text-amber-800 dark:text-amber-300">{reportGoalError}</p>}
      <ReportInformation><p className="text-gray-500">Morning reporting entry: {reportingDate}. MTD covers through {businessDate}; rankings use all accessible eligible Budget sites.</p></ReportInformation>
      <ReportLayoutReset layout={layout} />
      <div role="region" aria-label="Budget tracking" tabIndex={0} className="report-table-scroll rounded-xl border border-gray-200 dark:border-tm-dark-border">
        <table className="report-table site-resizable-table text-xs font-brand" style={{ width: budgetColumns.reduce((sum, column) => sum + layout.width(column), 52), minWidth: 0 }}>
          <ReportLayoutColumns columns={budgetColumns} layout={layout}><col style={{ width: 52 }} /></ReportLayoutColumns>
          <thead>
            <tr className="bg-tm-blue dark:bg-tm-navy text-white">
              {budgetColumns.map(column => <ReportLayoutHeader key={column.key} column={column} layout={layout}
                data-report-key={column.key === 'name' || undefined}
                className={column.type === 'number' ? 'px-3 py-2 report-number' : 'px-3 py-2 text-left'} />)}
              <th className="px-2 py-2" />
            </tr>
          </thead>
          <tbody>
            {orderReportRows(rows, budgetColumns, layout.sort).map((r, i) => (
              <tr key={r.loc.id} className={i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-card'}>
                <td className="px-3 py-2 report-number font-bold text-tm-blue dark:text-tm-teal">{r.rank ?? '—'}</td>
                <th scope="row" data-report-key className="font-semibold text-gray-700 dark:text-tm-dark-text text-left">{r.loc.name}</th>
                <td className={`px-3 py-2 report-number font-semibold ${REPORT_STATUS_CLS[r.formatting.yesterdayConversion]}`}>{pct1(r.formatting.yesterdayAvailable ? r.yst.conversion : null)}</td>
                <td className={`px-3 py-2 report-number font-semibold ${REPORT_STATUS_CLS[r.formatting.yesterdayPmix]}`}>{pct1(r.formatting.yesterdayAvailable ? r.yst.pmix : null)}</td>
                <td className="px-3 py-2 report-number"><BudgetCashCell cash={r.cash} /></td>
                <td className={`px-3 py-2 report-number font-semibold ${REPORT_STATUS_CLS[r.formatting.mtdConversion]}`}>{pct1(r.formatting.mtdAvailable ? r.mtd.conversion : null)}</td>
                <td className={`px-3 py-2 report-number font-semibold ${REPORT_STATUS_CLS[r.formatting.mtdPmix]}`}>{pct1(r.formatting.mtdAvailable ? r.mtd.pmix : null)}</td>
                <td className="px-3 py-2 text-right report-number text-gray-800 dark:text-gray-100" aria-label={`${r.rev.reported.provisional ? 'Provisional ' : ''}MTD Revenue through ${r.rev.reported.throughDate || 'unavailable'}`}>{displayMoney(r.rev.reported.amount)}{['reported MTD', 'Official DVT'].includes(r.rev.reported.source) && !r.rev.reported.provisional && r.rev.reported.throughDate && <div className="report-note">{r.rev.reported.source} · through {r.rev.reported.throughDate}</div>}</td>
                <td className={`px-3 py-2 report-number font-semibold ${REPORT_STATUS_CLS[r.formatting.revenue]}`}>{pct1(r.rev.pct)}{r.formatting.provisional && <span className="report-note">Provisional</span>}{r.formatting.stale && <span className="report-note">Stale entry</span>}</td>
                <td className="px-3 py-2 report-number text-gray-800 dark:text-gray-100">{pct1(r.plan.progress)}</td>
                <td className="px-3 py-2 report-number text-gray-800 dark:text-gray-100">{displayCount(r.official ? r.official.members.value : r.entry?.mtd_membership_actual)}</td>
                <td className="report-detail">{r.formatting.membershipOnTrack == null ? <span className={REPORT_STATUS_CLS.neutral}>{r.scoringResult.membershipPending ? 'Membership baseline pending' : '—'}</span> : <PaceBadge onTrack={r.formatting.membershipOnTrack} label={r.formatting.membershipOnTrack ? 'On Track' : 'Off Track'} />}</td>
                <td className="report-detail"><BudgetRevenueNotes reportingDate={reportingDate} revenue={r.revenue} historical={r.historicalRevenue} monthlyGoal={r.target?.revenue_goal} /></td>
                <td className="px-3 py-2 report-number text-gray-700 dark:text-tm-dark-text">{r.entry?.current_rating ?? '—'}</td>
                <td className="px-3 py-2 report-number"><BudgetScoreDetails compact result={r.scoringResult} /></td>
                <td className="px-3 py-2 break-words">{r.completedBy || '—'}
                  {r.entry?.entry_date === reportingDate && isDayComplete(r.entry) &&
                    <span className="block">Last saved {checklistTimestamp(r.entry.updated_at, r.loc.timezone)}</span>}
                </td>
                <td className="text-center">
                  <button onClick={() => setEditingLoc(r.loc)} title="Edit this site's data"
                    className="text-gray-400 hover:text-tm-teal dark:hover:text-tm-teal transition-colors">
                    <EditIcon />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {editingLoc && (
        <EditModal location={editingLoc} onClose={() => { setEditingLoc(null); fetchAll() }} />
      )}
    </div>
  )
}
