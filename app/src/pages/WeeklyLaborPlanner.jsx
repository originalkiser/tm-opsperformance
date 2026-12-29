import { partnerConflict, span as partnerSpan } from '../crew/schedule.js'
import { useInitialLocation, useRememberLocation } from '../hooks/useEntryLocation'
import { PlannerTeam, CopySchedule } from '../components/PlannerTeam'
import { addRosterEmployee } from '../utils/employeeRoster'
import { clearSchedule, moveShift, copyWeek, pasteWeek, importedNames, rosterWithNames, scheduledPayrollReview } from '../utils/plannerWeek'
import { AdpSchedule, LeadershipSettings } from '../components/AdpSchedule'
import useEntryDraft from '../hooks/useEntryDraft'
import EntryDraftNotice from '../components/EntryDraftNotice'
import { InteractiveReportTable } from '../components/ReportTableLayout'
import LaborOverage from '../components/LaborOverage'
import LaborScheduleMatrix, { LaborShiftEditor, ScheduledHours } from '../components/LaborScheduleMatrix'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import NavBar from '../components/NavBar'
import { useDisplayAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { read, paged, plannerBudget, readWeeklyLaborPlan, readWeeklyLaborRoster } from '../utils/weeklyLaborPlannerData'
import { DEFAULT_TIMEZONE, getEffectiveSchedule, scheduleOn } from '../utils/operatingHours'
import {
  addDays, analyzePlan, applyLeadership, clock, currentStaffingSettings, days, defaults, leaders, minutes,
  recommendPlan, siteToday, summarizeTraffic, sunday,
} from '../utils/laborPlanner'
import Manager from '../crew/Manager'
import {useForecast,WeatherDay,ForecastInfo} from '../crew/Forecast'
import './weeklyLaborPlanner.css'

const control = 'rounded-md border border-gray-300 bg-white px-2 py-2 text-sm dark:border-tm-dark-border dark:bg-tm-dark-card'
const button = control + ' font-semibold hover:border-tm-teal disabled:opacity-50'
const panel = 'rounded-xl border border-gray-200 bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-surface'
const hoursText = value => (value / 60).toFixed(2) + ' h'
const elapsed = (used, target) => target == null ? 'No hours target' : target + ' h target · ' + (used / 60 - target).toFixed(2) + ' h variance' + (target>0 ? ' · '+(100*used/60/target).toFixed(1)+'% used' : '')
const payload = (id, week) => ({ p_location: id, p_week: week })

const readNames = id => read(supabase.rpc('planner_names', { p_location: id }))

async function loadPlanner(location, week) {
  const data = await readWeeklyLaborPlan(supabase, location.id, week)
  const timezone = data.location.timezone || DEFAULT_TIMEZONE
  const latestCompleted = sunday(siteToday(timezone))
  const trafficEnd = week < latestCompleted ? week : latestCompleted
  const [leadership, roster, names, trafficRows] = await Promise.all([
    read(supabase.rpc('weekly_labor_leadership', payload(location.id, week))),
    readWeeklyLaborRoster(supabase, location.id),
    readNames(location.id),
    paged(() => supabase.from('daily_logs').select('log_date,time_slot,split_index,total_washes')
      .eq('location_id', location.id).gte('log_date', addDays(trafficEnd, -28)).lt('log_date', trafficEnd)
      .order('log_date').order('time_slot').order('split_index').order('id')),
  ])
  const schedule = getEffectiveSchedule(data.network, { ...data.location, id: location.id })
  const dates = days.map((_, day) => addDays(week, day))
  const hours = { monSat: schedule.monSat, sun: schedule.sun,
    dates: Object.fromEntries(dates.filter(date => schedule.dates?.[date]).map(date => [date, schedule.dates[date]])),
    weekDays: dates.map(date => scheduleOn(schedule, date)) }
  const inputs = {
    timezone,
    season: data.network?.active === 'winter' ? 'winter' : 'standard',
    hours,
    budget: plannerBudget(data),
    settings: defaults,
    traffic: summarizeTraffic(trafficRows, trafficEnd, schedule),
    trafficEnd,
  }
  return { leadership, roster, names, inputs, draft: data.draft, regularHourly: data.target?.regular_hourly, overage: data.overage }
}

export default function WeeklyLaborPlanner({ embedded = false } = {}) {
  const { locations: available = [], profile, managerPreview } = useDisplayAuth()
  const locations = profile?.role === 'store' ? available.filter(l => l.id === profile.location_id) : available
  const [params, setParams] = useSearchParams()
  const dirty = useRef(false)
  const pending = useRef(false)
  const initialLocation = useInitialLocation()
  const location = locations.find(l => l.id === params.get('site'))
    || locations.find(l => l.id === initialLocation) || locations[0]
  const [clipboard, setClipboard] = useState(null)
  const requestedWeek = params.get('week')
  const week = /^\d{4}-\d{2}-\d{2}$/.test(requestedWeek || '') && Number.isFinite(Date.parse(requestedWeek))
    ? sunday(requestedWeek) : sunday(siteToday(location?.timezone || DEFAULT_TIMEZONE))
  const allowed = profile?.is_active === true && !profile?.deleted_at && ['admin', 'store'].includes(profile.role)

  useRememberLocation(location?.id, allowed, { change: id => select(id, week) })
  function select(site, date, transfer = null) {
    if (pending.current) return
    if (dirty.current && !window.confirm('Leave this week? Use Save draft first to share changes with TM Ops.')) return
    dirty.current = false
    setClipboard(transfer)
    setParams({ site, week: date })
  }

  useEffect(() => {
    const warn = event => { if (dirty.current) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [])

  return <div className="min-h-screen bg-tm-cream text-gray-900 dark:bg-tm-dark-bg dark:text-tm-dark-text">
    {!embedded && <div className="labor-no-print"><NavBar /></div>}
    <main className="planner-main mx-auto max-w-screen-2xl space-y-2 p-2 sm:p-3">
      <header className="labor-no-print flex flex-wrap items-center gap-x-4">
        <h1 className="font-brand text-2xl font-bold">Weekly Labor Planner</h1>

      </header>
      {allowed && location ? <>
        <div className={panel + ' labor-no-print planner-selector flex flex-wrap gap-2'}>
          <label className="grid gap-1 text-sm font-medium">Location
            <select className={control} value={location.id} onChange={e => select(e.target.value, week)}>
              {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-sm font-medium">Week of Sunday
            <input type="date" className={control} value={week} onChange={e => { if (e.target.value) select(location.id, sunday(e.target.value)) }} />
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <button className={button} onClick={()=>select(location.id,addDays(week,-7))}>Previous week</button>
            <button className={button} onClick={()=>select(location.id,sunday(siteToday(location.timezone||DEFAULT_TIMEZONE)))}>This week</button>
            <button className={button} onClick={()=>select(location.id,addDays(week,7))}>Next week</button>
          </div>
        </div>
        <PlannerWeek clip={clipboard?.site === location.id && clipboard.week === week && clipboard.account === profile.id ? clipboard : null}
          cancel={() => setClipboard(null)} transfer={data => select(location.id, data.week, data)} key={location.id + ':' + week} location={location} week={week} dirty={dirty} pending={pending}
          account={managerPreview ? null : profile.id} preview={managerPreview} admin={profile.role === 'admin'} />
      </> : <p role="alert">An active Store or Admin account with a location is required.</p>}
    </main>
  </div>
}

function PlannerWeek({ transfer, cancel, clip, account, location, week, preview, admin, dirty, pending }) {
  const [source, setSource] = useState(null)
  const [base, setPlan] = useState(null)
  const [revision, setRevision] = useState(0)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [cap, setCap] = useState('')
  const [coverageDay, setCoverageDay] = useState(0)
  const [importing, setImporting] = useState(false)
  const [undo, setUndo] = useState(null)
  const [tab, view] = useState('Schedule')
  const setup = useRef(null)
  const [weatherDay, showWeather] = useState(null)
  const forecast=useForecast(location.site_code||location.name, source?.inputs.timezone,source?.inputs.hours,week)
  const [editor, setEditor] = useState(null)
  const [loadVersion, setLoadVersion] = useState(0)
  useEffect(() => {
    let mounted = true
    loadPlanner(location, week).then(data => {
      if (!mounted) return
      setSource(data)
      setPlan(data.draft?.plan || { shifts: [], inputs: data.inputs })
      setRevision(data.draft?.revision || 0)
      setCap(data.inputs.budget.combined ?? '')
    }).catch(e => { if (mounted) setError(e.message) })
    return () => { mounted = false }
  }, [location, week, loadVersion])
  const recovery = useEntryDraft('schedule', account, location.id, week,
    { schedule: JSON.stringify(base) }, !!base, revision)
  const plan = useMemo(() => {
    if (!base || !source) return base
    let loaded = base
    if (recovery.info) {
      try {
        const copy = JSON.parse(recovery.value.schedule)
        if (Array.isArray(copy?.shifts) && copy.inputs?.settings && copy.inputs?.budget) loaded = copy
      } catch { /* Fall back to the loaded schedule. */ }
    }
    // Recalculate coverage for saved and recovered drafts without regenerating shifts.
    const { traffic, trafficEnd, hours } = source.inputs
    const budget = source.inputs.budget.method === 'hours' ? source.inputs.budget : loaded.inputs.budget
    return { ...loaded, inputs: { ...loaded.inputs, traffic, trafficEnd, hours, budget, settings: currentStaffingSettings(loaded.inputs.settings), season: source.inputs.season } }
  }, [base, source, recovery.info, recovery.value.schedule])
  useEffect(() => {
    dirty.current = !!recovery.info && recovery.info.status !== 'unavailable'
  }, [recovery.info?.status, dirty])
  const roster = useMemo(() => source ? rosterWithNames(source.roster, source.names, plan?.nameChanges) : [], [source, plan?.nameChanges])
  const homeRoster = useMemo(() => roster.filter(e => !e.home), [roster])
  const analysis = useMemo(() => plan && analyzePlan(plan.shifts, plan.inputs, roster, source.leadership), [plan, source, roster])
  const [partnerBusy, setPartnerBusy] = useState([])
  function checkPartner(items) {
    for (const item of items) {
      const shift = applyLeadership(item, source.leadership)
      const other = partnerConflict(shift, partnerBusy)
      if (other) {
        const person = roster.find(e => e.id === shift.employeeId)
        return (person?.name || 'Employee') + ' is scheduled at ' + (other.site || 'the partner site') +
          ' on ' + days[shift.day] + ' from ' + partnerSpan([other.start, other.end]) + ' (local time). Choose a different shift or refresh Crew.'
      }
    }
    return ''
  }
  function edit(change) {
    if (recovery.conflict) return false
    const next = change(plan)
    const conflict = checkPartner(next.shifts.filter(s => !plan.shifts.includes(s)))
    if (conflict) {
      setError(conflict)
      setMessage('')
      return false
    }
    dirty.current = true
    setUndo(null)
    setMessage('')
    recovery.change({ schedule: JSON.stringify(next) })
    return true
  }
  async function perform(action) {
    if (pending.current || preview || recovery.conflict) return
    pending.current = true
    setBusy(true); setError(''); setMessage('')
    try { return await action() }
    catch (e) { setError(e.message) }
    finally { pending.current = false; setBusy(false) }
  }
  function reload() {
    if (dirty.current && !window.confirm('Reload and discard unsaved changes?')) return
    dirty.current = false
    recovery.clear()
    setUndo(null)
    setImporting(false)
    setSource(null); setPlan(null); setError(''); setMessage('')
    setLoadVersion(version => version + 1)
  }
  if (!plan) return <div className={panel}>{error ? <><p role="alert">{error}</p><button className={button} onClick={reload}>Retry</button></> : <p role="status">Loading planner inputs…</p>}</div>
  const { missing: pendingPayroll } = scheduledPayrollReview(homeRoster, plan)
  const { inputs } = plan
  const policy = source.leadership
  const shifts = plan.shifts.map(s => applyLeadership(s, policy))
  const saveLeadership = values => perform(async () => {
    const leadership = await read(supabase.rpc('set_weekly_labor_leadership', {
      ...payload(location.id, week), p_revision: policy.revision || null,
      p_assigned: values.assigned, p_interim: values.interim, p_trainees: values.trainees, p_vacant: values.vacant,
    }))
    setSource(previous => ({ ...previous, leadership }))
    setMessage('Leadership assignments saved. Review any existing shifts.')
  })
  const assigned = Object.fromEntries(Object.entries(policy.assigned || {}).filter(([, id]) =>
    roster.some(employee => employee.id === id)))
  const pto = Array.isArray(plan.pto) ? plan.pto.filter(s => s && Number.isInteger(s.minutes) &&
    s.minutes > 0 && s.minutes <= 1440 && Number.isInteger(s.day) && days[s.day]) : []
  const { settings, budget } = inputs
  const latestCap = source.inputs.budget.method === 'percentage' ? source.inputs.budget.combined : null
  const canGenerate = budget.combined != null && (budget.method === 'percentage' || budget.hourly != null)
  const cwaCount = Math.max(1, homeRoster.length - leaders.length + policy.vacant.length)
  const roles = [...new Set([...leaders, ...Array.from({ length: cwaCount }, (_, i) => 'CWA ' + (i + 1)), ...shifts.map(s => s.role)])]
  const locked = preview || busy || importing || !!recovery.conflict || !!editor
  function changeSchedule(next, action) {
    if (locked || next === plan) return
    if (!edit(() => next)) return
    setUndo({ shifts: plan.shifts, pto: plan.pto, action })
    setError('')
    setMessage(action === 'clear' ? 'Schedule cleared locally. Save draft to keep this change.' : '')
  }
  function clearWeek() {
    if (locked || !window.confirm(`Clear ${shifts.length} shifts and ${pto.length} leave entries for ${location.name}, ${week} through ${addDays(week, 6)}? This only changes the local draft until you save.`)) return
    changeSchedule(clearSchedule(plan), 'clear')
  }
  function move(index, row, day) {
    try {
      changeSchedule(moveShift(plan, index, row, day, roster, policy), 'move')
    } catch (e) {
      setMessage('')
      setError(e.message)
    }
  }
  const changeSetting = (key, value) => edit(previous => ({ ...previous, inputs: { ...previous.inputs, settings: { ...previous.inputs.settings, [key]: value } } }))
  const save = () => perform(async () => {
    const renames = homeRoster.filter(e => e.link.payroll && e.name !== e.original &&
      [...shifts, ...pto].some(s => s.employeeId === e.id))
    if (renames.length && !window.confirm('Update these roster names across TM Ops? Past entries will keep the recorded name.\n' +
      renames.map(e => e.original + ' → ' + e.name).join('\n'))) return
    const current = await read(supabase.rpc('weekly_labor_leadership', payload(location.id, week)))
    if (current.revision !== policy.revision) throw Error('Leadership changed. Reload and review the schedule before saving.')
    const saved = await read(supabase.rpc('save_weekly_labor_plan', { ...payload(location.id, week), p_revision: revision, p_plan: plan }))
    if (!Number.isInteger(saved) || saved <= revision) throw Error('Could not confirm the saved revision. Keep this tab open and check the draft.')
    recovery.clear()
    const { nameChanges, ...clean } = plan
    setUndo(null)
    setPlan(clean)
    setRevision(saved)
    dirty.current = false
    try {
      const [names, refreshed] = await Promise.all([readNames(location.id), readWeeklyLaborRoster(supabase, location.id)])
      setSource(previous => ({ ...previous, names, roster: refreshed }))
      setMessage(Object.keys(nameChanges || {}).length ? 'Draft saved. Confirmed employee assignments remembered.' : 'Draft saved.')
    } catch { setError('Draft saved. Reload to refresh employee matches.') }
  })
  const changeSettingCap = combined => edit(previous => ({
    ...previous, inputs: { ...previous.inputs, budget: { ...previous.inputs.budget, combined } },
  }))
  const approveCap = event => {
    event.preventDefault()
    perform(async () => {
      const approved = await read(supabase.rpc('approve_weekly_labor_cap', { ...payload(location.id, week), p_hours: Number(cap) }))
      setSource(previous => ({ ...previous, inputs: { ...previous.inputs, budget: { ...previous.inputs.budget, combined: Number(approved) } } }))
      if (budget.method === 'percentage' && budget.percentage === source.inputs.budget.percentage) {
        changeSettingCap(Number(approved))
        setMessage('Weekly cap approved. Save the draft to preserve the new cap with this schedule.')
      } else {
        setMessage('Weekly cap approved. This draft retains its original budget inputs.')
      }
    })
  }
  // Budgets only. Unsaved schedule edits stay in place.
  const refreshBudget = async () => {
    const data = await readWeeklyLaborPlan(supabase, location.id, week)
    setSource(previous => ({ ...previous, overage: data.overage,
      inputs: { ...previous.inputs, budget: plannerBudget(data) } }))
  }
  const unsaved = !!recovery.info && recovery.info.status !== 'unavailable'
  const block = recovery.conflict ? 'Restore or discard the conflicting tab draft below.'
    : importing ? 'Finish or cancel the ADP import.' : editor ? 'Finish editing the shift first.' : ''
  return <>
    <div data-update-safe-view={!clip && !importing && !editor && !busy && !error && !recovery.info &&
      String(cap) === String(source.inputs.budget.combined ?? '') || undefined} className="labor-no-print space-y-2">
      {!preview && <Manager onPartnerBusy={setPartnerBusy} key={location.id+week} site={location.id} warnings={analysis.warnings}
        {...{week,revision,locked,roster,plan,edit,button,tab,view,save,unsaved,block}}
        saving={busy} saveError={error} message={message} />}
      {preview && error && <p role="alert">{error}</p>}
      {recovery.info && <details open={!['pending','saved'].includes(recovery.info.status)} className="planner-recovery"><summary>Draft recovery</summary><EntryDraftNotice info={{ ...recovery.info, discard: () => {
        setUndo(null)
        setMessage('')
        recovery.clear()
      } }} saving={busy} /></details>}
      <div hidden={!preview && tab !== 'Schedule'} className="planner-week space-y-2">
        {pendingPayroll.length > 0 && <p role="status" className="rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          Awaiting payroll match: {pendingPayroll.map(e => e.name).join(', ')}. You can save this schedule now; review the matches under ADP &amp; settings when payroll is available.
        </p>}
        <dl className="crew-kpis grid gap-1 text-sm sm:grid-cols-3">
          <div><dt>{policy.interim ? 'Hourly interim GM scheduled' : 'GM scheduled'}</dt><dd className="text-xl font-bold">{hoursText(policy.interim ? analysis.interimSpan : analysis.gmMinutes)}</dd>
            {policy.interim && <dd>45 h limit · {hoursText(analysis.interimPaid)} paid · {hoursText(Math.max(0, analysis.interimPaid - 2400))} over 40 paid</dd>}</div>
          <div><dt>{policy.interim ? 'Hourly paid, including interim GM' : 'Hourly paid, excluding GM'}</dt><ScheduledHours minutes={analysis.hourly} target={budget.hourly} /><dd>{elapsed(analysis.hourly, budget.hourly)}</dd></div>
          <div><dt>Combined, including GM</dt><ScheduledHours minutes={analysis.combined} target={budget.combined} /><dd>{elapsed(analysis.combined, budget.combined)}</dd></div>
        </dl>
          {budget.method === 'hours' && source.regularHourly > 0 && Object.keys(inputs.hours.dates || {}).length > 0 &&
            <section className="rounded-lg border p-3 text-sm">
              <h3 className="font-bold">Special hours · weekly labor budget</h3>
              <p>Without salary: {source.regularHourly} → <strong>{budget.hourly - (source.overage?.hours ?? 0)} h</strong> · With salary: {budget.combined} h including 45 manager hours.</p>
              <p className="text-sm">Each day has one seventh of the hourly budget. Shortened days keep the portion open. The weekly result is rounded once.</p>
            </section>}
          {budget.method === 'hours' && budget.hourly > 0 && <LaborOverage key={location.id + week} site={location} week={week} budget={budget}
            overage={source.overage} canApprove={admin && !preview} disabled={busy} control={control} button={button} onSaved={refreshBudget} />}
      <section className={panel + ' planner-grid min-w-0 space-y-1'}>
        <div className="planner-tools flex flex-wrap items-center gap-2">
          {!preview && <>
            <button className={button+' planner-generate'} disabled={locked || !canGenerate || settings.middayStart >= settings.middayEnd} onClick={() => {
              if (!shifts.length || window.confirm('Replace current shifts and assignments with a new recommendation?')) {
                const recommendation = recommendPlan({ ...inputs, leadership: policy }, homeRoster.length)
                edit(previous => ({ ...previous, shifts: recommendation.map(s => ({
                  ...s, employeeId: assigned[s.role] && !pto.some(p => p.day === s.day && p.employeeId === assigned[s.role])
                    ? assigned[s.role] : s.employeeId,
                })) }))
              }
            }}>Generate schedule</button>
          </>}
          <button className={button} onClick={() => window.print()}>Print schedule</button>
          {!preview && <>
            {undo && recovery.info && <button type="button" className={button} disabled={locked} onClick={() => {
              if (!edit(previous => ({ ...previous, shifts: undo.shifts, pto: undo.pto }))) return
              setError('')
              setMessage('Schedule restored locally.')
            }}>Undo {undo.action}</button>}
          </>}
        {!preview && <details open={!!clip} className="text-sm"><summary className="cursor-pointer font-semibold">Copy or paste week</summary>
          <CopySchedule {...{ roster, plan, button, control, clip, cancel }} next={addDays(week, 7)}
          disabled={busy || importing || !!recovery.conflict}
          copy={id => transfer(copyWeek(plan, id, location.id, week, account))}
          paste={() => {
            const affected = [...shifts, ...pto].filter(s => !clip.employeeId || s.employeeId === clip.employeeId)
            if (affected.length && !window.confirm('Replace ' + affected.length + ' existing shift or leave entries for ' +
              (clip.employeeId ? 'this employee' : 'the entire site') + ' for the week of ' + week + '?')) return
            try {
              const next = pasteWeek(plan, clip, location.id, week, account, roster, policy)
              if (!edit(() => next)) return
              cancel()
              setError('')
              setMessage('Pasted into this draft. Review leave, leadership and coverage before saving.')
            } catch (e) { setError(e.message) }
          }} /></details>}
          <details ref={setup} className="planner-setup space-y-3">
            <summary className="cursor-pointer font-semibold">ADP &amp; settings</summary>
            <p className="text-sm">Tap a time to edit. Drag or tap ⠿ to move a shift to the destination row’s position.</p>
            <p className="text-sm">{inputs.season === 'winter' ? 'Winter' : 'Standard'} · {inputs.timezone} · Mon–Sat {inputs.hours.monSat.open}–{inputs.hours.monSat.close} · Sun {inputs.hours.sun.open}–{inputs.hours.sun.close}{revision ? ' · Saved draft settings · refreshed traffic' : ''}</p>
            {Object.entries(inputs.hours.dates || {}).map(([date, window]) => <p key={date} className="text-sm font-semibold">
              {date} · {window.closed ? 'Closed' : window.open + '–' + window.close} · Special hours
            </p>)}
            {budget.method === 'percentage' && <p className="text-sm">Full-service labor target: {budget.percentage * 100}%</p>}
            {!preview && budget.method === 'percentage' && budget.percentage === source.inputs.budget.percentage && latestCap != null && latestCap !== budget.combined &&
              <button className={button} disabled={busy} onClick={() => changeSettingCap(latestCap)}>Use current approved cap ({latestCap} h)</button>}
            {admin && !preview && source.inputs.budget.method === 'percentage' && <form className="flex flex-wrap items-end gap-2" onSubmit={approveCap}>
              <label className="grid gap-1 text-sm">Approved weekly hours cap including GM
                <input type="number" className={control} min="0.25" max="2000" step="0.25" required value={cap} onChange={e => setCap(e.target.value)} disabled={busy} />
              </label>
              <button className={button} disabled={busy}>Approve cap</button>
            </form>}
            <div className="flex flex-wrap gap-2">
              <button className={button} disabled={busy || importing} onClick={reload}>Reload draft</button>
              {!preview && <>
                <button type="button" className={button + ' text-red-700 dark:text-red-300'} disabled={locked || (!shifts.length && !pto.length)} onClick={clearWeek}>Clear schedule</button>
              </>}
            </div>
            {policy.interim && <p className="text-sm">Hourly interim GM · {roster.find(e => e.id === policy.interim)?.name || 'Inactive or unavailable'}</p>}
            {!!policy.vacant.length && <p className="text-sm">Vacant · {policy.vacant.join(', ')}</p>}
            {admin && !preview && <LeadershipSettings key={policy.revision || 'initial'} policy={policy} week={week}
              roster={homeRoster} save={saveLeadership} disabled={busy || importing || !!recovery.conflict} />}
            {!preview && <PlannerTeam site={location.id} {...{ roster:homeRoster, plan, week, edit, button, control }} names={source.names}
              disabled={busy || importing || !!recovery.conflict} add={name => perform(async () => {
                const employee = await addRosterEmployee(supabase, location.id, name)
                setSource(previous => ({ ...previous, roster: [...previous.roster, employee] }))
                setMessage('Employee added to the site roster. Match to ADP when payroll is available.')
                return true
              })} />}
            {!preview && <AdpSchedule location={location} week={week} inputs={inputs} policy={policy} roster={homeRoster} names={source.names}
              shifts={shifts} hasLeave={!!pto.length} disabled={busy || !!recovery.conflict} onOpen={setImporting}
              apply={(replacement, timeOff, rows) => {
                if (!edit(previous => ({ ...previous, shifts: replacement, pto: timeOff,
                  nameChanges: importedNames(rows, homeRoster, source.names, previous.nameChanges) }))) return false
                setMessage('ADP schedule applied locally. Save draft to remember employee assignments for future weeks.')
                return true
              }} />}
            {preview && <p>Manager View is read-only.</p>}
          </details>
          <details className="planner-weather" open={weatherDay!=null} onToggle={e=>{if(!e.currentTarget.open)showWeather(null)}}>
            <summary>Forecast details{forecast.error?' · Check data':''}</summary>
            <ForecastInfo choose={showWeather} coverage={analysis.coverage} forecast={forecast} selected={weatherDay} close={()=>showWeather(null)} shifts={shifts}/>
          </details>
        </div>
        {!preview && roster.some(e => e.home) && <select aria-label="Add visiting shift" className={control + ' labor-no-print'} value="" disabled={locked}
          onChange={event => setEditor({ day: Number(event.target.value), entries: [],
            row: { name: 'Visiting employee', employeeId: '', positions: ['CWA ' + (cwaCount + 1)] } })}>
          <option value="" disabled>Add visiting shift…</option>
          {days.map((day, index) => <option key={day} value={index}>{day}</option>)}
        </select>}
        <LaborScheduleMatrix leave={pto} weather={index=><WeatherDay data={forecast.days?.[index]} onClick={()=>showWeather(index===weatherDay?null:index)}/>} assigned={policy.interim ? { ...assigned, GM: policy.interim } : assigned} shifts={shifts} roster={roster} roles={roles} week={week}
          combined={analysis.combined} disabled={locked} onMove={preview ? undefined : move} version={JSON.stringify(plan.shifts)}
          onEdit={(row, day, entries) => setEditor({ row, day, entries })} />
      </section>
      {editor && <LaborShiftEditor checkPartner={checkPartner} {...editor} policy={policy} roster={roster} roles={roles} control={control} button={button}
        onClose={() => setEditor(null)} onApply={replacement => {
          const indexes = new Set(editor.entries.map(entry => entry.index))
          return edit(previous => ({ ...previous, shifts: [...previous.shifts.filter((_, index) => !indexes.has(index)), ...replacement] }))
        }} />}
      <details className={panel}>
        <summary className="cursor-pointer font-semibold">Staffing settings</summary>
        <p className="mt-2 text-sm">One opening leader, a second employee by opening, no third before 9 AM or the first 30 minutes of operating hours (Saturday may add staff after that first 30 minutes), and exactly two closers for one hour after closing. Adjust the three-person window for your location.</p>
        <fieldset className="mt-3 flex flex-wrap gap-3" disabled={preview || busy || importing}>
          <label className="grid gap-1 text-sm">Opening prep (minutes)<input type="number" min="0" max="120" className={control} value={settings.prep} onChange={e => changeSetting('prep', Math.max(0, Math.min(120, Number(e.target.value))))} /></label>
          <label className="grid gap-1 text-sm">Midday starts<input type="time" className={control} value={clock(settings.middayStart)} onChange={e => { if (e.target.value) changeSetting('middayStart', minutes(e.target.value)) }} /></label>
          <label className="grid gap-1 text-sm">Midday ends<input type="time" className={control} value={clock(settings.middayEnd)} onChange={e => { if (e.target.value) changeSetting('middayEnd', minutes(e.target.value)) }} /></label>
          <label className="grid gap-1 text-sm">Washes/hour for four staff<input type="number" min="1" max="1000" className={control} value={settings.peak} onChange={e => changeSetting('peak', Math.max(1, Math.min(1000, Number(e.target.value))))} /></label>
          <label className="grid gap-1 text-sm">Additional washes/hour per extra employee
            <input type="number" min="1" max="1000" step="1" className={control} value={settings.peakStep ?? ''}
              placeholder="Four-person rule" onChange={e => changeSetting('peakStep', e.target.value === '' ? null : Math.max(1, Math.min(1000, Math.trunc(Number(e.target.value)))))} />
          </label>
        </fieldset>
      </details>
      <details className={panel + ' space-y-3'}>
        <summary className="cursor-pointer font-semibold">Coverage and traffic</summary>
        <label className="flex flex-wrap items-center gap-2 text-sm">Day
          <select className={control} value={coverageDay} onChange={e => setCoverageDay(Number(e.target.value))}>{days.map((day, index) => <option key={day} value={index}>{day}</option>)}</select>
        </label>
        <p className="text-sm">History {addDays(inputs.trafficEnd, -28)} through {addDays(inputs.trafficEnd, -1)}. Ranges show changes within the hour. Scheduled floor excludes GM admin time. Extra marks staffing above the suggested level or opening/closing limits.</p>
        <InteractiveReportTable id="labor-coverage" label="Coverage and traffic" className="text-left text-sm"
      columns={[
          { key: 'hour', label: 'Hour', type: 'number', value: row => row.hour },
          { key: 'minimum', label: 'Scheduled floor', type: 'number', value: row => row.minimum },
          { key: 'required', label: 'Required', type: 'number', value: row => row.required },
          { key: 'recommended', label: 'Suggested', type: 'number', value: row => row.recommended },
          { key: 'average', label: 'Avg. washes (samples)', type: 'number', value: row => row.traffic?.average },
        ]} rows={analysis.coverage.filter(row => row.day === coverageDay)} renderRow={row => <tr key={row.hour} className="border-t border-gray-200 dark:border-tm-dark-border">
            <th scope="row" className="p-2">{clock(row.hour)}–{clock(row.hour + 60)}</th><td className="p-2">{row.minimum}{row.maximum !== row.minimum ? '–' + row.maximum : ''}{row.gap && <span className="ml-1 font-semibold text-red-700 dark:text-red-300">· Gap</span>}{row.extra && <span className="ml-1 font-semibold text-amber-700 dark:text-amber-300">· Extra</span>}</td><td className="p-2">{row.minimumRequired !== row.required ? row.minimumRequired + '–' : ''}{row.required}</td><td className="p-2">{row.minimumRecommended !== row.recommended ? row.minimumRecommended + '–' : ''}{row.recommended}</td><td className="p-2">{row.traffic ? row.traffic.average.toFixed(1) + ' (' + row.traffic.samples + ')' : '— (0)'}</td>
          </tr>} />
      </details>
      <Warnings analysis={analysis} middayValid={settings.middayStart < settings.middayEnd} />
      </div>
    </div>
    <section className="labor-print">
      <LaborScheduleMatrix print shifts={shifts} roster={roster} week={week} site={location.name} leave={pto} combined={analysis.combined} />
    </section>
  </>
}

function Warnings({ analysis, middayValid }) {
  const warnings = middayValid ? analysis.warnings : ['Midday must end after it starts.', ...analysis.warnings]
  return <details className={panel}>
    <summary className="cursor-pointer font-semibold">Draft warnings ({warnings.length})</summary>
    {warnings.length ? <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul> : <p className="text-sm">No warnings for the current draft.</p>}
  </details>
}
