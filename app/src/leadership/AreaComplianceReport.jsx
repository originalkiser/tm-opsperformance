import { useEffect, useState } from 'react'
import { shiftDate } from '../utils/budgetRevenue'
import { actionStatusLabels, addScores, isRequiredPeriod, onTimePercent, percent, responsibilityTiming, score, timingLabels } from './areaManagerComplianceScoring'
import AreaComplianceHistory from './AreaComplianceHistory'
import { exportCsv, exportXlsx } from '../utils/exportTable'
import { control, frequencies, readCompliance, statuses, timeLabel, today } from './areaManagerCompliance'

const labels = { signed: 'Submitted on time', late: 'Submitted late', pending: 'Pending', draft: 'Draft overdue', missing: 'Missing', pto: 'PTO · Optional' }
// PTO periods stay visible so a gap in reviews is explained, but never count.
const onPto = row => row.time_off === true
const itemTiming = (row, question) => onPto(row) && !row.submitted_at ? 'Optional' : timingLabels[responsibilityTiming(row, question)]
const statusOf = row => onPto(row) && !row.submitted_at ? 'pto' : row.submitted_at ? row.submission_timing === 'late' ? 'late' : 'signed'
  : row.pending ? 'pending' : row.review_id ? 'draft' : 'missing'

const columns = [
  'Area Manager', 'Market', 'Frequency', 'Period start', 'Submission status', 'Reviewed', 'Expected', 'Compliance', 'On-time compliance',
  'Submission due', 'Completed', 'Submitted', 'Question', 'Response', 'Review due', 'Review completed', 'Review timing', 'Details', 'Location', 'Follow-up', 'Action status', 'Resolution', 'Resolved',
].map(label => ({ label, width: ['Details', 'Resolution', 'Question'].includes(label) ? 44 : 22 }))

// Spreadsheet applications may evaluate CSV cells beginning with these characters.
const safeCell = value => typeof value === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value

export default function AreaComplianceReport({ directory }) {
  const [cadence, setCadence] = useState('daily')
  const [from, setFrom] = useState(() => shiftDate(today(), -6))
  const [through, setThrough] = useState(() => today())
  const [market, setMarket] = useState('')
  const [account, setAccount] = useState('')
  const [status, setStatus] = useState('all')
  const [result, setResult] = useState(null)
  const [exportError, setExportError] = useState('')
  const [busy, setBusy] = useState(false)
  const [refresh, setRefresh] = useState(0)
  const [actionFilter, setActionFilter] = useState('all')
  const [open, setOpen] = useState({})
  const key = [cadence, from, through, market, account, refresh].join('/')
  const valid = from && through && through >= from && through <= shiftDate(from, 91)
  const settled = result?.key === key ? result : null
  const rows = settled?.rows?.filter(row =>
    isRequiredPeriod(cadence, row.first_day) && (status === 'all' || statusOf(row) === status)) || []
  const totals = addScores(rows)
  const accounts = [...new Map(directory.assignments.map(row => [row.account_id, row.name])).entries()]
  const markets = [...new Set(directory.assignments.map(row => row.market))].sort()

  useEffect(() => {
    if (!valid) return
    let active = true
    const filters = { from, through, market: market || null, account: account || null }
    Promise.all([readCompliance({ mode: 'report', cadence, ...filters }),
      readCompliance({ mode: 'action_report', ...filters })])
      .then(([rows, actions]) => { if (active) setResult({ key, rows, actions }) })
      .catch(error => { if (active) setResult({ key, error: error.message }) })
    return () => { active = false }
  }, [key, valid])

  function exportRows() {
    return rows.flatMap(row => {
      const value = score(row)
      return row.questions.flatMap(question => {
        const answer = row.answers?.[question.id]
        const actions = row.actions.filter(item => item.question_id === question.id)
        return (actions.length ? actions : [null]).map(action => [
          row.name, row.market, frequencies[cadence], row.first_day, labels[statusOf(row)], value.credited,
          value.expected, percent(value), onTimePercent(value), row.due_at, row.completed_at, row.submitted_at, question.text,
          statuses[answer?.status], row.timing?.[question.id]?.due_at, answer?.completed_at, itemTiming(row, question), action?.details || answer?.details, action?.location, action?.follow_up_on,
          actionStatusLabels[action?.status], action?.resolution, action?.resolved_at,
        ])
      })
    })
  }

  async function download(excel) {
    setBusy(true)
    setExportError('')
    const data = { filename: `area-manager-daily-market-review-${cadence}-${from}-${through}`, columns, rows: exportRows(),
      totalsRow: ['Totals', '', frequencies[cadence], '', '', totals.credited, totals.expected, percent(totals), onTimePercent(totals)] }
    try {
      if (excel) await exportXlsx({ ...data, title: 'Area Manager Daily Market Review', subtitle: `${from} to ${through}` })
      else exportCsv({ ...data, rows: data.rows.map(row => row.map(safeCell)) })
    } catch (error) { setExportError(error.message) } finally { setBusy(false) }
  }

  const groups = [...new Set(rows.map(row => row.account_id + '/' + row.market))].map(group => {
    const periods = rows.filter(row => row.account_id + '/' + row.market === group)
    return { group, periods, score: addScores(periods) }
  })

  return <div data-update-safe-view={!busy || undefined} className="space-y-3">
    <details open className="rounded border border-slate-300 p-3">
      <summary className="cursor-pointer font-bold">Dates and filters</summary>
      <div className="flex flex-wrap items-end gap-3 pt-2">
        <label className="flex flex-col gap-1">Reporting frequency
          <select className={control} value={cadence} onChange={event => setCadence(event.target.value)}>
            {Object.entries(frequencies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">From
          <input className={control} type="date" value={from} onChange={event => setFrom(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">Through
          <input className={control} type="date" value={through} onChange={event => setThrough(event.target.value)} />
        </label>
        <label className="flex flex-col gap-1">Market
          <select className={control} value={market} onChange={event => setMarket(event.target.value)}>
            <option value="">All visible markets</option>
            {markets.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Area Manager
          <select className={control} value={account} onChange={event => setAccount(event.target.value)}>
            <option value="">All visible accounts</option>
            {accounts.map(([id, name]) => <option key={id} value={id}>{name || 'Account'}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Status
          <select className={control} value={status} onChange={event => setStatus(event.target.value)}>
            <option value="all">All statuses</option>
            {Object.entries(labels).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </select>
        </label>
        <button className={control} onClick={() => setRefresh(value => value + 1)}>Reload</button>
      </div>
    </details>
    {cadence === 'weekly' && <p>A week with PTO every Monday through Friday is shown but never counts.</p>}
    {cadence === 'daily' && <p>Daily compliance and exports include Monday through Friday only. Scheduled PTO days are shown but never count, even if a review is signed.</p>}
    <details>
      <summary className="cursor-pointer font-semibold">Report Information</summary>
      <p>Signed Complete and documented Action Required responses earn the same review credit. On-time compliance counts only reviews completed before their individual deadline. Late reviews still count toward overall compliance. Signed N/A and responsibilities whose deadlines are still ahead are excluded when applicable. An overdue responsibility without a signed review earns zero. Signature timing is measured separately against the submission deadline.</p>
    </details>
    <div className="flex flex-wrap gap-2">
      <button className={control} disabled={!rows.length || busy} onClick={() => download(false)}>Export CSV</button>
      <button className={control} disabled={!rows.length || busy} onClick={() => download(true)}>Export Excel</button>
      <button className={control} disabled={!groups.length} onClick={() => setOpen(Object.fromEntries(groups.map(({ group }) => [group, true])))}>Expand All</button>
      <button className={control} disabled={!groups.length} onClick={() => setOpen({})}>Collapse All</button>
    </div>
    {!valid && <p role="alert">Choose a date range of up to 92 days.</p>}
    {valid && !settled && <p role="status">Loading compliance report…</p>}
    {settled?.error && <p role="alert">{settled.error}</p>}
    {exportError && <p role="alert">{exportError}</p>}
    {settled?.rows && !rows.length && <p>No Area Manager Daily Market Review periods match these filters.</p>}
    {settled?.actions && <section className="rounded border border-slate-300 p-3">
      <h2 className="font-bold">Corrective actions</h2>
      <div className="my-2 flex flex-wrap gap-2" role="group" aria-label="Filter corrective actions">
        <button className={control} aria-pressed={actionFilter === 'all'} onClick={() => setActionFilter('all')}>All actions</button>
        {['overdue', 'open', 'resolved'].map(value => <button key={value} aria-pressed={actionFilter === value}
          className={control + (value === 'overdue' ? ' font-bold text-red-700 dark:text-red-300' : '')}
          onClick={() => setActionFilter(value)}>{actionStatusLabels[value]} {settled.actions.filter(action => action.status === value).length}</button>)}
      </div>
      <p className="text-sm">Open and overdue actions include earlier periods. Resolved actions use the selected resolution date range.</p>
      <details>
        <summary className="cursor-pointer">View corrective action details</summary>
        <ul className="divide-y">{settled.actions.filter(action => actionFilter === 'all' || action.status === actionFilter).map(action =>
          <li className="py-2" key={action.id}>
            <strong>{actionStatusLabels[action.status]}</strong> · {action.name} · {action.market} · {action.location} · Follow-up {action.follow_up_on}
            <p>{action.details}</p>{action.resolution && <p>{action.resolution}</p>}
          </li>)}</ul>
      </details>
    </section>}
    {rows.length > 0 && <p className="font-semibold">{frequencies[cadence]} compliance {percent(totals)} · On time {onTimePercent(totals)} · {totals.onTime} on time · {totals.late} late · {totals.expected} expected</p>}
    {groups.map(({ group, periods, score: summary }) => <details className="rounded border border-slate-300 p-3"
      key={group} open={!!open[group]} onToggle={event => {
        const expanded = event.currentTarget.open
        setOpen(previous => Boolean(previous[group]) === expanded ? previous : { ...previous, [group]: expanded })
      }}>
      <summary className="cursor-pointer font-semibold">{periods[0].name || 'Area Manager'} · {periods[0].market} · {percent(summary)} · On time {onTimePercent(summary)}</summary>
      {periods.map(row => <details key={row.id + '/' + row.first_day} className="border-t p-2">
        <summary className="cursor-pointer">{row.first_day} · {labels[statusOf(row)]}{onPto(row) && row.submitted_at && ' · PTO'}
          {row.submitted_at && ' · ' + timeLabel(row.submitted_at, row.timezone)} · {percent(score(row))} · On time {onTimePercent(score(row))}</summary>
        <p className="text-sm">Due {timeLabel(row.due_at, row.timezone)} · Completed {timeLabel(row.completed_at, row.timezone)} · Submitted {timeLabel(row.submitted_at, row.timezone)}</p>
        <ul className="divide-y">{row.questions.map(question => {
          const answer = row.answers?.[question.id]
          const actions = row.actions.filter(item => item.question_id === question.id)
          return <li key={question.id} className="py-2">
            <p>{question.text} <strong>· {statuses[answer?.status] || 'Unanswered'} · {itemTiming(row, question)}</strong></p>
            <p className="text-sm">Review due {timeLabel(row.timing?.[question.id]?.due_at, row.timezone)}
              {answer?.completed_at && ` · Review completed ${timeLabel(answer.completed_at, row.timezone)}`}</p>
            {answer?.details && <p>{answer.details}</p>}
            {actions.map(action => <div key={action.id} className="pl-3">
              <p>{action.details}</p>
              <p>{action.location} · Follow up {action.follow_up_on} · {actionStatusLabels[action.status]}{action.resolution && `: ${action.resolution}`}</p>
            </div>)}
          </li>
        })}</ul>
        {row.review_id && <AreaComplianceHistory assignment={row.id} cadence={cadence} period={row.first_day}
          timezone={row.timezone} questions={row.questions} revision={row.revision} />}
      </details>)}
    </details>)}
  </div>
}
