import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ChecklistForm from '../components/ChecklistForm'
import CustomerReviewList from '../components/CustomerReviewList'
import DayOfWeekSection from '../components/DayOfWeekSection'
import LaborScheduleMatrix from '../components/LaborScheduleMatrix'
import { useDarkModeCtx } from '../contexts/DarkModeContext'
import TeamSalesTable from '../components/TeamSalesTable'
import { Link } from 'react-router-dom'
import { CATEGORIES, CATEGORY_LABEL, MAX_TOTAL, scorecardMonths, totalScore } from '../utils/scorecard.js'
import { InteractiveReportTable } from '../components/ReportTableLayout'
import useBudgetReport from '../hooks/useBudgetReport'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { supabase } from '../lib/supabase'
import { lastCompletedBusinessDate, shiftDate } from '../utils/budgetRevenue'
import { checklistTimestamp } from '../utils/checklistRules'
import { buildComplianceRows, complianceTimestamp, complianceStatusLabels, fetchChecklistCompliance } from '../utils/checklistCompliance'
import { dailyEntryRows, fetchDailyEntryCompliance } from '../utils/dailyEntryCompliance'
import { dvtMetricCoverage, summarizeOfficialPerformance } from '../utils/dvtMetricAuthority'
import { fetchEmployeeLogs } from '../utils/employeePerformance'
import { shiftPaidMinutes } from '../utils/laborPlanner'
import { readWeeklyLaborPlan, readWeeklyLaborRoster } from '../utils/weeklyLaborPlannerData'
import { agenda, gmMeetingWeeks, gmTeamSalesRange, leadershipWeek, meetingRanges } from './meetingModel'

export const supportForQuestion = {
  labor_budget: 'schedule', shift_coverage: 'sales',
  optimal_times: 'dayOfWeek', performers: 'sales', daily_trackers: 'entries', shift_checklists: 'shifts',
  missed_checklists: 'shifts', pm_admin: 'weekly', challenges: 'assessments', coaching: 'scorecards',
  interviews: 'staffing', goals: 'goals', progress: 'ownership', team_visibility: 'ownership',
  goal_awareness: 'ownership', service_cancellations: 'membership', negative_reviews: 'reviews',
  double_sold: 'salesAudit', a_number: 'salesAudit', early_cancellations: 'membership',
}

const titles = {
  schedule: 'Weekly Schedule', dayOfWeek: 'Day of Week', sales: 'Team Member Sales', entries: 'Daily Entry Compliance',
  shifts: 'Shift Checklist Compliance', weekly: 'Administrative and PM Checklist Compliance',
  assessments: 'Site Assessments', scorecards: 'Site Manager Scorecard', staffing: 'Staffing and interview notes',
  goals: 'Current site goals & Budget Tracking', ownership: 'Ownership Log',
  membership: 'Membership performance', reviews: 'Negative reviews', salesAudit: 'Membership audit context',
}
const count = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 })
const money = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })
const percent = new Intl.NumberFormat('en-US', { style: 'percent', maximumFractionDigits: 1 })
const show = (value, format = count) => value == null ? 'Unavailable' : format.format(value)

async function read(query) {
  const { data, error } = await query
  if (error) throw error
  return data
}

function ReadPanel({ load, children }) {
  const [state, setState] = useState({})
  const [request] = useState(() => load)
  useEffect(() => {
    let active = true
    request().then(data => { if (active) setState({ data }) })
      .catch(() => { if (active) setState({ error: true }) })
    return () => { active = false }
  }, [request])
  if (state.error) return <p role="alert">Supporting records could not be loaded with your current access. Close and reopen to retry.</p>
  if (!Object.hasOwn(state, 'data')) return <p role="status">Loading supporting records…</p>
  return children(state.data)
}

function Metrics({ sites, range, viewer }) {
  const authority = useSitePerformanceDvt(sites, range, viewer.id)
  if (authority.error) return <p role="alert">Official reporting could not be loaded.</p>
  if (!authority.data) return <p role="status">Loading official performance…</p>
  if (!authority.data.enabled) return <p>Official DVT reporting is currently disabled. See the meeting performance snapshot for the selected reporting source.</p>
  const metrics = summarizeOfficialPerformance(authority.data, sites.map(site => site.id), range)
  const keys = [['ms', 'Memberships sold'], ['conversion', 'Conversion', percent], ['p_mix', 'Membership sales P-Mix', percent],
    ['members', 'Active memberships'], ['cancellations', 'Cancellations'], ['declines', 'Declines']]
  return <>
    <p>Official DVT · {new Date(authority.data.source_at).toLocaleString()}</p>
    <dl>{keys.map(([key, label, format]) => {
      const metric = metrics[key]
      return <div key={key} className="border-b py-1"><dt className="font-medium">{label}</dt>
        <dd>{show(metric?.value, format)} {metric && <span>· {dvtMetricCoverage(metric, value => show(value, format))}</span>}</dd></div>
    })}</dl>
    <p>Published totals do not identify individual sales, cancellation reasons, or days from sale to cancellation.</p>
  </>
}

function Budget({ sites, end }) {
  const report = useBudgetReport(sites, shiftDate(end, 1))
  if (report.loading) return <p role="status">Loading Budget Tracking…</p>
  if (report.error) return <p role="alert">{report.error}</p>
  const row = report.rows[0]
  if (!row) return <p>Budget Tracking is unavailable for this site and period.</p>
  return <div>
    <p>Budget Tracking · Month to date through {end}</p>
    <p>Revenue {show(row.official ? row.official.revenue.value : row.rev.reported.amount, money)}
      {' · '}Conversion {show(row.mtd.conversion, percent)} · Membership P-Mix {show(row.mtd.pmix, percent)}</p>
    {row.official && <p>Official DVT · {dvtMetricCoverage(row.official.revenue, value => show(value, money))}</p>}
    {report.goalError && <p>{report.goalError}</p>}
  </div>
}

function StatusRows({ rows, keys }) {
  return rows.length ? <ul>{rows.map(row => <li key={row.period} className="border-b py-1">
    <strong>{row.period}</strong>
    <ul>{row.cells.filter(cell => !keys || keys.includes(cell.key)).map(cell => (
      <li key={cell.key}>{cell.label} · {complianceStatusLabels[cell.displayStatus || cell.status]}
        {cell.status === 'submitted' && ' · ' + complianceTimestamp(cell, row.site.timezone)}
      </li>
    ))}</ul>
  </li>)}</ul> : <p>No applicable reporting dates.</p>
}

function AssessmentRecords({ rows, site, viewer }) {
  const [selection, setSelection] = useState(null)
  const dialog = useRef(null)
  useEffect(() => { if (selection) dialog.current.showModal() }, [selection])
  if (!rows.length) return <p>No completed assessments available for this site.</p>
  return <>
    <ul>{rows.map(row => <li key={row.id}>
      <button type="button" className="min-h-11 text-left underline" onClick={() => setSelection(row.id)}>
        {row.template_key === 'monthly_site_assessment' ? 'Monthly Site Assessment' : 'Quarterly Safety Audit'} · {row.period_date}
        {' · Submitted ' + checklistTimestamp(row.submitted_at, site.timezone)}
        {row.audit_approval?.status === 'pending' ? ' · Pending approval' : row.audit_approval?.status === 'approved' ? ' · Approved' : row.audit_approval?.status === 'rejected' ? ' · Rejected' : ''}
      </button>
    </li>)}</ul>
    {selection && createPortal(<dialog ref={dialog} onClose={() => setSelection(null)}
      aria-label="Submitted site assessment" className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-xl bg-tm-cream p-3 text-tm-navy backdrop:bg-black/50 dark:bg-tm-dark-surface dark:text-tm-dark-text">
      <button type="button" className="min-h-11 px-2 underline" onClick={() => dialog.current.close()}>Close assessment</button>
      <AssessmentRecord key={selection} id={selection} site={site} viewer={viewer} close={() => dialog.current.close()} />
    </dialog>, document.body)}
  </>
}

function AssessmentRecord({ id, site, viewer, close }) {
  return <ReadPanel load={() => read(supabase.from('checklist_submissions').select('*')
    .eq('id', id).eq('location_id', site.id).eq('status', 'submitted').single())}>
    {record => <ChecklistForm initial={record} user={viewer} previewReadOnly reviewComments locationLabel={site.name} onClose={close} />}
  </ReadPanel>
}

function WeeklySchedule({ site, week }) {
  return <>
    <p>{site.name} · Week of {week}</p>
    <ReadPanel load={async () => {
      const data = await readWeeklyLaborPlan(supabase, site.id, week)
      const shifts = data?.draft?.plan?.shifts
      return shifts?.length ? { shifts, roster: await readWeeklyLaborRoster(supabase, site.id) } : null
    }}>
      {schedule => {
        if (!schedule) return <p>No saved shifts for this week.</p>
        const { shifts, roster } = schedule
        const combined = shifts.reduce((total, shift) => total + shiftPaidMinutes(shift), 0)
        return <LaborScheduleMatrix shifts={shifts} roster={roster} roles={[]} week={week} combined={combined} disabled />
      }}
    </ReadPanel>
  </>
}

function MeetingDayOfWeek({ sites, range }) {
  const [dark] = useDarkModeCtx()
  const site = sites[0]
  return <>
    <p>{site.name} · {range.start} through {range.end}</p>
    {range.end > lastCompletedBusinessDate(site.timezone)
      ? <p>The four weeks before this meeting are still in progress.</p>
      : <ReadPanel load={() => fetchEmployeeLogs(supabase, [site.id], range)}>
        {logs => <DayOfWeekSection logs={logs} locations={sites} dark={dark} dateRange={range} showAllHourlyDays />}
      </ReadPanel>}
  </>
}

function MeetingNegativeReviews({ site, end }) {
  const filters = useMemo(() => ({
    location: site.id, start: shiftDate(end, -6), end, stars: 'negative',
  }), [site.id, end])
  if (end > lastCompletedBusinessDate(site.timezone)) return <p>The prior week has not finished.</p>
  return <>
    <p>{site.name} · {filters.start} through {end} · 1–3 stars</p>
    <CustomerReviewList filters={filters} />
  </>
}

export function ScorecardComparison({ site, months, rows }) {
  const periods = months.map((month, i) => ({
    key: i === 0 ? 'current' : 'previous',
    label: new Date(month + 'T00:00:00Z').toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
    entry: rows.find(row => row.score_month === month),
  }))
  return <div className="min-w-0 space-y-2">
    <p className="font-semibold">{site.name} · Scores out of 10</p>
    {periods.filter(p => !p.entry).map(p => <p key={p.key}>No scorecard saved for {p.label}.</p>)}
    <InteractiveReportTable id="gm-meeting-scorecard" label="Site Manager Scorecard" rows={CATEGORIES}
      columns={[
        { key: 'metric', label: 'Scoring metric', type: 'text', width: 232, value: row => CATEGORY_LABEL[row.key] },
        ...periods.map(({key, label, entry}) => ({key, label, type: 'number', width: 134, value: row => entry?.[row.key] ?? null})),
      ]}
      renderRow={row => <tr key={row.key} className="border-t">
        <th scope="row" className="p-2 text-left">{CATEGORY_LABEL[row.key]}</th>
        {periods.map(p => <td key={p.key} className="p-2 tabular-nums">{p.entry?.[row.key] ?? '—'}</td>)}
      </tr>}
      footerGroup footer={<tr className="border-t-2 bg-sky-100 font-bold text-tm-navy">
        <th scope="row" className="p-2 text-left">Total out of {MAX_TOTAL}</th>
        {periods.map(p => <td key={p.key} className="p-2">{p.entry ? totalScore(p.entry) : '—'}</td>)}
      </tr>} />
    <p className="text-xs">A dash means no score was recorded. Totals sum the recorded scores.</p>
  </div>
}

export function Evidence({ kind, sites, date, viewer }) {
  const site = sites[0]
  const [lastWeek, mtd] = meetingRanges('one_on_one', date, sites)
  const range = kind === 'sales' ? gmTeamSalesRange(site.timezone) : kind === 'membership'
    ? { start: shiftDate(lastWeek.end,1), end: mtd.end } : lastWeek
  let load
  let render
  switch (kind) {
    case 'goals':
      return <>
        <h4 className="font-bold">Current site goals · {site.name} · Ownership Log</h4>
        <ReadPanel key={site.id} load={() => read(supabase.from('ownership_wash_goals')
          .select('goal_1,goal_2,goal_3').eq('location_id', site.id).maybeSingle())}>
          {row => [row?.goal_1,row?.goal_2,row?.goal_3].some(goal => goal?.trim())
            ? <ol className="space-y-2">{[row.goal_1,row.goal_2,row.goal_3].map((goal,i) => goal?.trim() &&
              <li key={i} className="whitespace-pre-wrap break-words"><strong>Goal {i+1} · </strong>{goal}</li>)}</ol>
            : <p>No site goals saved in Ownership Log.</p>}
        </ReadPanel>
        <Budget sites={sites} end={mtd.end} />
      </>
    case 'reviews':
      return <MeetingNegativeReviews site={site} end={gmMeetingWeeks(date).trends.end} />
    case 'membership':
      return range.end < range.start
        ? <p>No completed business dates in the meeting week.</p>
        : <><p>{range.start} through {range.end}</p><Metrics sites={sites} range={range} viewer={viewer} /></>
    case 'staffing':
      return <p>Interview count and coaching documentation are discussion items. Enter the GM’s confirmed count and notes above.</p>
    case 'salesAudit':
      return <p>Review the site’s existing sales audit with the GM. TM Ops performance totals do not identify the customers in these questions.</p>
    case 'schedule':
      return <WeeklySchedule site={site} week={gmMeetingWeeks(date).scheduleStart} />
    case 'dayOfWeek':
      return <MeetingDayOfWeek sites={sites} range={gmMeetingWeeks(date).trends} />
    case 'sales':
      load = () => fetchEmployeeLogs(supabase, [site.id], range)
      render = rows => <TeamSalesTable data={rows} locations={sites} dateRange={range} />
      break
    case 'entries':
      load = () => fetchDailyEntryCompliance(supabase, sites, range)
      render = data => <StatusRows rows={dailyEntryRows(data, range)} />
      break
    case 'shifts':
    case 'weekly':
      load = () => fetchChecklistCompliance(supabase, range)
      render = data => <StatusRows rows={buildComplianceRows({ ...data, locations: data.locations.filter(row => row.id === site.id) },
        kind === 'weekly' ? 'weekly' : 'daily', range)} />
      break
    case 'assessments':
      load = () => read(supabase.from('checklist_submissions').select('id,template_key,period_date,submitted_at,audit_approval')
        .eq('location_id', site.id).in('template_key', ['monthly_site_assessment', 'quarterly_safety_audit'])
        .lte('period_date', mtd.end).not('submitted_at', 'is', null).order('period_date', { ascending: false }).limit(4))
      render = rows => <AssessmentRecords rows={rows} site={site} viewer={viewer} />
      break
    case 'scorecards': {
      const months = scorecardMonths(date)
      return <><Link className="font-bold underline" to={'/manager-scorecard?site='+site.id+'&month='+date.slice(0,7)}>Open monthly score, prior month and history</Link>
      <details><summary>Legacy ratings</summary><ReadPanel load={() => read(supabase.from('ownership_scorecard_entries')
        .select(['score_month', ...CATEGORIES.map(c => c.key)].join(','))
        .eq('location_id', site.id).in('score_month', months))}>
        {rows => <ScorecardComparison site={site} months={months} rows={rows} />}
      </ReadPanel></details></>
    }
    case 'ownership':
      load = () => read(supabase.from('ownership_log_entries').select('log_date,submitted_at,biggest_challenge,plan_for_today,goal_action_today')
        .eq('location_id', site.id).gte('log_date', range.start).lte('log_date', range.end).order('log_date', { ascending: false }))
      render = rows => rows.length ? <ul>{rows.map(row => <li key={row.log_date}><strong>{row.log_date}</strong>
        {row.submitted_at && ' · Submitted ' + checklistTimestamp(row.submitted_at, site.timezone)} · {[
        row.biggest_challenge, row.plan_for_today, row.goal_action_today,
      ].filter(Boolean).join(' · ') || 'No notes'}</li>)}</ul> : <p>No saved Ownership Logs in this period.</p>
      break
    default:
      return null
  }

  if (range.end < range.start) return <p>No completed business dates in this period.</p>
  return <><p>{site.name} · {range.start} through {range.end}</p><ReadPanel key={kind === 'sales' ? range.start + ':' + range.end : undefined} load={load}>{render}</ReadPanel></>
}

export default function MeetingSupport({ kind, ...props }) {
  const [open, setOpen] = useState(false)
  if (!kind) return null
  return <details className="mt-1 rounded border border-slate-300 p-2 text-sm dark:border-tm-dark-border"
    onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer py-1 font-semibold">{titles[kind]}</summary>
    {open && <div className="mt-2 space-y-2"><Evidence key={props.sites[0].id + props.date} kind={kind} {...props} /></div>}
  </details>
}

function PreviousDetails({ date, siteId, gmId, people, today, ActionsList }) {
  const load = useState(() => async () => {
    const previousWeek = shiftDate(leadershipWeek(date), -7)
    const workspace = await read(supabase.rpc('leadership_workspace', { p_week: previousWeek }))
    const previous = workspace.entries.find(row => row.kind === 'one_on_one' && row.location_id === siteId && row.status === 'complete' && row.can_open)
    if (!previous) return null
    const record = await read(supabase.rpc('leadership_open_entry', { p_id: previous.id }))
    return record.gm_id === gmId ? record : null
  })[0]
  return <ReadPanel load={load}>{previous => previous ? <div className="space-y-2">
    <p className="font-semibold">GM 1:1 · {previous.meeting_date}</p>
    {previous.body.summary && <p className="whitespace-pre-wrap">{previous.body.summary}</p>}
    {previous.body.support && <p className="whitespace-pre-wrap">{previous.body.support}</p>}
    {previous.actions.some(action => action.completed_at) && <div>
      <h4 className="font-semibold">Completed commitments</h4>
      <ActionsList actions={previous.actions.filter(action => action.completed_at)} people={people} today={today} />
    </div>}
    <details><summary className="cursor-pointer">Previous private discussion notes</summary>
      <dl>{agenda.flatMap(([, fields]) => fields).filter(([key]) => previous.coaching[key]).map(([key, label]) =>
        <div className="my-2" key={key}><dt className="font-semibold">{label}</dt>
          <dd className="whitespace-pre-wrap">{previous.coaching[key]}</dd></div>)}</dl>
    </details>
  </div> : <p>No completed GM 1:1 is available for the prior week.</p>}</ReadPanel>
}

export function PreviousMeeting({ carry, ...props }) {
  const [open, setOpen] = useState(false)
  return <details onToggle={event => setOpen(event.currentTarget.open)} className="space-y-2">
    <summary className="cursor-pointer font-bold">Previous meeting and commitments · {carry.length} outstanding</summary>
    {open && <><PreviousDetails key={props.gmId} {...props} />
      {carry.length > 0 && <div><h4 className="font-semibold">Outstanding commitments for this site</h4>
        <props.ActionsList actions={carry} people={props.people} today={props.today} complete={props.complete} busy={props.busy} /></div>}
    </>}
  </details>
}
