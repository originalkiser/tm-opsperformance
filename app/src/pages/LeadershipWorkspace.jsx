import { checklistTimestamp } from '../utils/checklistRules'
import { meetingSections, sections, sectionFor, sectionPath } from '../leadership/amNavigation.js'
import FlaggedPhotoQueue from '../leadership/FlaggedPhotoQueue'
import ManagerComplianceCards from '../leadership/ManagerComplianceCards'
import MeetingSchedule from '../leadership/MeetingSchedule'
import MasterTemplate from '../leadership/MasterTemplate'
import { gmSectionNames, marketFields, marketSections, templateFields } from '../leadership/meetingAgendaTools.js'
import { AgendaSections, SiteNotes } from '../leadership/MeetingSections'
import { sectionBriefingBlocks } from '../leadership/fridayBriefing.js'
import { meetingResume, reopenMeeting } from '../leadership/meetingUpdate.js'
import { WeekendForecast } from '../leadership/WeekendForecast'
import { fridayReviewSections } from '../leadership/fridayBriefing'
import { FridayBriefingView } from '../leadership/FridayBriefingContent'
import { InteractiveReportTable } from '../components/ReportTableLayout'
import { useComplianceAccess } from './AreaManagerCompliance'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useBriefings } from '../leadership/BriefingAlerts'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy.js'
import { lastCompletedBusinessDate, shiftDate } from '../utils/budgetRevenue.js'
import NavBar from '../components/NavBar'
import DeleteDraftButton from '../leadership/DeleteDraftButton'
import LeadershipEditor, { ActionsList, button, field, panel, primary } from '../leadership/LeadershipEditor'
import { SnapshotView } from '../leadership/MeetingSnapshot'
import { leadershipAccountability, leadershipWeek, meetingTypes, newActionItems, sharedFields } from '../leadership/meetingModel.js'

async function rpc(name, args) {
  const { data, error } = await supabase.rpc(name, args)
  if (error) throw Object.assign(new Error(error.message), { code: error.code })
  return data
}

function Accountability({ access, date, revision, reload, data, week, today, complete, busy }) {
  const result = leadershipAccountability(data)
  const outstanding = data.actions.filter(action => !action.disposition && !action.completed_at)
  return <div className="space-y-4">
    <section className={panel + ' space-y-3'}>
      <h2 className="text-lg font-bold">Weekly accountability</h2>
      <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Required GM 1:1s', result.oneOnOnes, data.sites.length],
          ['Monday market meetings', result.monday, data.markets.length],
          ['Friday briefings', result.friday, data.markets.length],
          ['GM acknowledgments', result.acknowledgments, result.recipients],
        ].map(([label, done, total]) => <div key={label} className="border-l-4 border-tm-teal pl-2">
          <dt className="text-sm">{label}</dt><dd className="text-xl font-bold">{done}/{total}</dd>
        </div>)}
      </dl>
      <p className="text-sm">Week starting {week}. Markets are counted where you have access to every reporting location.</p>
      <div className="space-y-1">
        <h3 className="font-bold">By area manager</h3>
        <p className="max-w-prose text-sm">Progress for each assigned market. Daily, weekly and monthly checklist items count once saved, the same as Home. Only signed reviews count toward the formal compliance report.</p>
        <ManagerComplianceCards data={data} access={access} date={date} today={today} revision={revision} retry={reload} />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-bold">Meeting acknowledgments</h3>
        <button className={button} disabled={busy} onClick={reload}>Refresh acknowledgments</button>
      </div>
      {data.entries.filter(row => row.can_open && row.status !== 'draft').map(row =>
        <details key={row.id} className="rounded-lg border p-3 text-sm">
          <summary className="cursor-pointer font-semibold">{meetingTypes[row.kind]} · {row.market || data.sites.find(site => site.id === row.location_id)?.name} · {row.meeting_date} · {row.recipients.filter(r => r.acknowledged_at).length}/{row.recipients.length} acknowledged</summary>
          {!row.recipients.length && <p>No recorded recipients.</p>}
          <ul className="divide-y">{row.recipients.map(r => <li key={r.gm_id} className="flex flex-wrap justify-between gap-2 py-2">
            <span>{data.people.find(person => person.id === r.gm_id)?.name || 'Former recipient'} · {data.sites.find(site => site.id === r.location_id)?.name}</span>
            <strong>{r.acknowledged_at ? 'Acknowledged ' + new Date(r.acknowledged_at).toLocaleString() : 'Pending'}</strong>
          </li>)}</ul>
        </details>)}
      <InteractiveReportTable id="leadership-accountability" label="Meeting accountability" className="text-left text-sm"
      columns={[
          { key: 'location', label: 'Location', type: 'text', value: row => row.site.name },
          { key: 'meeting', label: 'GM 1:1', type: 'number', value: row => Number(Boolean(row.meeting)) },
          { key: 'monday', label: 'Monday recap', type: 'number', value: row => Number(Boolean(row.monday)) },
          { key: 'friday', label: 'Friday briefing', type: 'number', value: row => Number(Boolean(row.friday)) },
          { key: 'acknowledged', label: 'Acknowledged', type: 'number', value: row => row.recipients.length
            ? row.recipients.filter(item => item.acknowledged_at).length / row.recipients.length : null },
        ]} rows={result.rows} renderRow={row => <tr key={row.site.id} className="border-t border-slate-200 dark:border-tm-dark-border">
            <th scope="row" className="p-2">{row.site.name}</th><td className="p-2">{row.meeting ? 'Complete' : 'Required'}</td>
            <td className="p-2">{row.monday ? 'Complete' : 'Pending'}</td><td className="p-2">{row.friday ? 'Published' : 'Pending'}</td>
            <td className="p-2">{row.recipients.filter(item => item.acknowledged_at).length}/{row.recipients.length}</td>
          </tr>} />
    </section>
    <section className={panel}><h2 className="font-bold">Action accountability</h2>
      <p className="text-sm">{outstanding.length} outstanding · {outstanding.filter(item => item.due_date < today).length} overdue</p>
      <ActionsList actions={data.actions} people={data.people} today={today} complete={complete} busy={busy} />
    </section>
  </div>
}

function SharedMarket({ kind, entry }) {
  const { body, id, snapshot } = entry
  const monday = kind === 'monday'
  const names = marketSections[kind]
  const content = section => <FridayBriefingView body={body} entryId={id} section={section} />
  return <AgendaSections locked names={names} order={snapshot.marketOrder} sections={{
    briefing: <><h3 className="font-bold">{names.briefing}</h3>
      {monday && <p className="whitespace-pre-wrap break-words">{body.leadership}</p>}{content('briefing')}</>,
    reviews: <><h3 className="font-bold">{names.reviews}</h3>
      {fridayReviewSections.map(([key, label]) => <section key={key}>
        <h4 className="font-semibold">{label}</h4>{content(key)}
      </section>)}</>,
    compliance: <><h3 className="font-bold">{names.compliance}</h3><SnapshotView snapshot={snapshot} part="compliance" /></>,
    photos: <><h3 className="font-bold">{names.photos}</h3>{content('photo_review')}</>,
    performance: <><h3 className="font-bold">{names.performance}</h3><SnapshotView snapshot={snapshot} part="performance" /></>,
    forecast: <><h3 className="font-bold">{names.forecast}</h3>
      <WeekendForecast monday={monday} forecast={monday ? snapshot.weekForecast : snapshot.weekendForecast} historical />
      {!monday && content('forecast')}</>,
    notes: <SiteNotes body={body} />,
  }} />
}

function StoreBriefings({ data, today, busy, action, preview, inbox, target }) {
  const receipt = item => {
    if (preview) return null
    const recipient = inbox?.items?.find(row => row.id === item.id) ?? (item.recipient ? item : null)
    if (!recipient) return item.recipient === false ? <p className="text-sm">View only</p> : null
    return recipient.acknowledged_at
      ? <p className="text-sm font-semibold">Acknowledged {new Date(recipient.acknowledged_at).toLocaleString()}</p>
      : <button className={primary} disabled={busy} onClick={() => action('leadership_acknowledge', item.id)}>Acknowledge briefing</button>
  }
  const disclosure = item => ({
    ...(item.id === target ? { open: true, id: 'selected-briefing' } : {}),
    'data-briefing': item.id,
    onToggle: event => { if (!preview && event.currentTarget.open) inbox?.opened(item.id) },
  })
  return <div className="space-y-4">
    {inbox?.failed && <button className={button} onClick={inbox.reload}>Could not load acknowledgments. Retry</button>}
    {target && ![...data.mondays, ...data.recaps, ...data.briefings].some(row => row.id === target) &&
      <p role="status">This briefing is unavailable.</p>}
    {!preview && <section className={panel + ' space-y-3'}>
      <h2 className="text-lg font-bold">Monday Market Recap</h2>
      {!data.mondays?.length && <p className="text-sm">No completed market recap for this week.</p>}
      {data.mondays?.map(meeting => <details {...disclosure(meeting)} key={meeting.id} className="space-y-3 border-t pt-3">
        <summary className="cursor-pointer font-semibold">{meeting.market} · {meeting.meeting_date} · View only</summary>
        {meeting.snapshot?.marketOrder ? <SharedMarket kind="monday" entry={meeting} /> : <>
        {sharedFields.monday.filter(([key]) => meeting.body?.[key]).map(([key, label]) => <div key={key}>
          <h3 className="font-semibold">{key === 'leadership' && meeting.snapshot?.mondayRecap ? 'Updates' : label}</h3>
          <p className="whitespace-pre-wrap break-words text-sm">{meeting.body[key]}</p>
        </div>)}
        {meeting.snapshot?.mondayRecap ? <>
          <FridayBriefingView body={meeting.body} entryId={meeting.id} />
          <h3 className="font-bold">Checklist Compliance</h3>
          <SnapshotView snapshot={meeting.snapshot} part="compliance" />
          <h3 className="font-bold">Checklist Photo Review</h3>
          <FridayBriefingView body={meeting.body} entryId={meeting.id} section="photo_review" />
          <h3 className="font-bold">Last Week and MTD KPIs</h3>
          <SnapshotView snapshot={meeting.snapshot} part="performance" />
          <h3 className="font-bold">5-Day Forecast</h3>
          <WeekendForecast monday forecast={meeting.snapshot.weekForecast} historical />
        </> : <SnapshotView snapshot={meeting.snapshot || {}} />}
        <SiteNotes body={meeting.body} />
        </>}
        {receipt(meeting)}
      </details>)}
    </section>}
    {!preview && <section className={panel + ' space-y-3'}>
      <h2 className="text-lg font-bold">My weekly GM 1:1</h2>
      {!data.recaps.length && <p className="text-sm">No completed 1:1 for you this week.</p>}
      {data.recaps.map(recap => <details {...disclosure(recap)} key={recap.id} className="space-y-3 border-t pt-3">
        <summary className="cursor-pointer font-semibold">{recap.meeting_date} · View only</summary>
        <AgendaSections locked names={gmSectionNames(recap.body)} order={recap.snapshot?.sectionOrder ?? ['recap','new_actions','performance']} sections={{
          recap: sharedFields.one_on_one.filter(([key]) => recap.body?.[key]).map(([key, name]) => <div key={key}>
            <h3 className="font-semibold">{name}</h3>
            <p className="whitespace-pre-wrap break-words text-sm">{recap.body[key]}</p>
          </div>),
          ...Object.fromEntries([['photos','Flagged checklist photos'], ['content','Text and images'], ['new_actions','New Action Items']]
            .map(([key, title]) => [key, (key === 'new_actions' ? newActionItems(recap.body) : sectionBriefingBlocks(recap.body,key)).length > 0 &&
              <section className="space-y-2"><h3 className="font-bold">{title}</h3>
                <FridayBriefingView body={recap.body} entryId={recap.id} section={key} />
              </section>])),
          performance: recap.snapshot && <SnapshotView snapshot={recap.snapshot} />,
        }} />
        {receipt(recap)}
      </details>)}
    </section>}
    <section className={panel + ' space-y-3'}>
      <h2 className="text-lg font-bold">Friday Weekend Push</h2>
      {preview ? <p className="text-sm">GM acknowledgments and assigned actions are available to the signed-in store account.</p> :
        !data.briefings.length && <p className="text-sm">No briefing for this week.</p>}
      {data.briefings.map(briefing => <details {...disclosure(briefing)} key={briefing.id} className="space-y-3 border-t pt-3">
        <summary className="cursor-pointer font-semibold">{briefing.market} · {briefing.meeting_date}</summary>
        {briefing.snapshot?.marketOrder ? <SharedMarket kind="friday" entry={briefing} /> : <>
        <FridayBriefingView body={briefing.body} entryId={briefing.id} />
        {briefing.snapshot?.layout === 'friday-v3' ? <>
          <h4 className="font-semibold">Customer Reviews</h4>
          {fridayReviewSections.map(([section, label]) => <section key={section}>
            <h5 className="font-semibold">{label}</h5>
            <FridayBriefingView body={briefing.body} entryId={briefing.id} section={section} />
          </section>)}
          <h4 className="font-semibold">Checklist Compliance</h4>
          <SnapshotView snapshot={briefing.snapshot} part="compliance" />
          <h4 className="font-semibold">Checklist Photo Review</h4>
          <FridayBriefingView body={briefing.body} entryId={briefing.id} section="photo_review" />
          <h4 className="font-semibold">WTD and MTD Performance</h4>
          <SnapshotView snapshot={briefing.snapshot} part="performance" />
          <h4 className="font-semibold">Weekend Forecast</h4>
          <WeekendForecast forecast={briefing.snapshot.weekendForecast} historical />
          <FridayBriefingView body={briefing.body} entryId={briefing.id} section="forecast" />
        </> : <SnapshotView snapshot={briefing.snapshot || {}} />}
        <SiteNotes body={briefing.body} />
        </>}
        {receipt(briefing)}
      </details>)}
    </section>
    <section className={panel}><h2 className="font-bold">My commitments</h2>
      {!data.actions.length && <p className="text-sm">No commitments to display.</p>}
      <ActionsList actions={data.actions} people={[]} today={today} busy={busy} complete={id => action('leadership_complete_action', id)} />
    </section>
  </div>
}

const empty = { sites: [], markets: [], people: [], entries: [], actions: [], assignments: [], mondays: [], briefings: [], recaps: [] }

export default function LeadershipWorkspace() {
  const { profile, managerPreview } = useAuth()
  const route = useLocation()
  const query = new URLSearchParams(route.search)
  const date = query.get('date')
  const linked = profile?.role === 'store' && !managerPreview && /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    Number.isFinite(Date.parse(date)) && query.get('briefing')
  return <Workspace target={linked} initialDate={linked ? date : null} key={JSON.stringify([profile?.id, profile?.role, profile?.location_id, managerPreview, route.state?.openMeeting && route.key, profile?.role === 'store' && route.key])} />
}

function Workspace({ target, initialDate }) {
  const inbox = useBriefings()
  const { profile, locations, managerPreview } = useAuth()
  const compliance = useComplianceAccess()
  const route = useLocation()
  const navigate = useNavigate()
  const admin = profile?.role === 'admin' && !managerPreview
  const allowed = profile?.is_active === true && !profile.deleted_at && ['admin','store'].includes(profile.role)
  const zone = locations[0]?.timezone
  const today = shiftDate(lastCompletedBusinessDate(zone), 1)
  const [resume] = useState(() => meetingResume(window.history.state, profile?.id, allowed && admin) ||
    meetingResume({ tmMeeting: route.state?.openMeeting }, profile?.id, allowed && admin))
  const [restoring, setRestoring] = useState(!!resume)
  const weekDate = route.state?.weekDate
  const returningDate = admin && /^\d{4}-\d{2}-\d{2}$/.test(weekDate) && Number.isFinite(Date.parse(weekDate)) ? weekDate : null
  const [date, setDate] = useState(resume?.date ?? initialDate ?? returningDate ?? today)
  const week = leadershipWeek(date)
  const tab = admin ? sectionFor(route.search) : 'accountability'
  const [data, setData] = useState(empty)
  const [loadedWeek, setLoadedWeek] = useState(null)
  useEffect(() => {
    if (target && loadedWeek === week && date === initialDate) document.getElementById('selected-briefing')?.scrollIntoView({ block: 'start' })
  }, [target, loadedWeek, week, date, initialDate])
  // A deep link can open before the inbox finishes loading.
  const inboxReady = Boolean(inbox?.items)
  useEffect(() => {
    if (inboxReady && loadedWeek === week) {
      document.querySelectorAll('details[data-briefing][open]').forEach(node => inbox.opened(node.dataset.briefing))
    }
  }, [inboxReady, loadedWeek, week])
  const [entry, setEntry] = useState(null)
  const [editorKey, setEditorKey] = useState(0)
  const [refresh, setRefresh] = useState(0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const pending = useRef(false)
  const sites = useMemo(() => {
    const ids = new Set(data.sites.map(site => site.id))
    return locations.filter(site => ids.has(site.id))
  }, [locations, data.sites])

  useEffect(() => {
    if (!allowed || managerPreview) return
    let active = true
    rpc('leadership_workspace', { p_week: week }).then(result => {
      if (active) { setData({ ...empty, ...result }); setLoadedWeek(week) }
    }).catch(failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [allowed, managerPreview, week, refresh, profile?.id])

  useEffect(() => {
    if (!window.history.state?.tmMeeting) return
    const { tmMeeting, ...state } = window.history.state
    window.history.replaceState(state, '')
    if (resume) navigate(sectionPath(resume.kind), { replace: true, state: { weekDate: resume.date } })
  }, [])

  useEffect(() => {
    if (!restoring) return
    if (error || !admin || !allowed) { setRestoring(false); return }
    if (loadedWeek !== week) return
    let active = true
    reopenMeeting(resume, data.entries, rpc).then(saved => {
      if (!active) return
      if (saved) show(saved)
      else setError('This meeting is no longer available. Check your meeting list.')
    }).catch(() => {
      if (active) setError('Could not reopen the saved meeting. Open it from your meeting list.')
    }).finally(() => { if (active) setRestoring(false) })
    return () => { active = false }
  }, [restoring, resume, data.entries, loadedWeek, week, admin, allowed, error])

  async function run(operation) {
    if (pending.current) return
    pending.current = true
    setBusy(true); setError('')
    try { await operation() }
    catch (failure) { setError(failure.message) }
    finally { pending.current = false; setBusy(false) }
  }

  function show(value) {
    setEditorKey(key => key + 1)
    setEntry(value)
  }

  function sectionButton(id) {
    return <button type="button" key={id} className={id === tab ? primary : button}
      aria-pressed={id === tab} disabled={busy} onClick={() => navigate(sectionPath(id), { state: { weekDate: date } })}>
      {sections[id]}
    </button>
  }

  function newEntry() {
    const start = fields => show({ kind: tab, status: 'draft', meeting_date: tab === 'monday' ? shiftDate(week, 1) : tab === 'friday' ? shiftDate(week, 5) : date,
      reviewer_id: profile.id, draft_opened_at: data.draft_opened_at, ...fields, actions: [] })
    if (tab !== 'one_on_one') return run(async () =>
      start(marketFields(tab, await rpc('market_meeting_template', { p_kind: tab }))))
    run(async () => start(templateFields(await rpc('gm_meeting_template', {}))))
  }

  const saveMeeting = useCallback(async value => {
    const saved = await withViewWrite(() => rpc('leadership_save_entry', { p_payload: value }))
    if (value.status !== 'draft') {
      inbox?.reload()
      setDate(saved.meeting_date)
      setEditorKey(key => key + 1)
      setEntry(saved)
      setRefresh(count => count + 1)
    }
    return saved
  }, [inbox])

  async function deleteDraft(id) {
    await withViewWrite(() => rpc('leadership_delete_draft', { p_id: id }))
    inbox?.reload()
    setData(current => ({ ...current, entries: current.entries.filter(row => row.id !== id) }))
    if (entry?.id === id || entry?.status === 'draft') setEntry(null)
    setError('')
    setLoadedWeek(null)
    setRefresh(value => value + 1)
  }

  function confirmAction(name, id) {
    return run(async () => {
      await withViewWrite(() => rpc(name, { p_id: id }))
      if (name === 'leadership_acknowledge') inbox?.reload()
      setRefresh(value => value + 1)
    })
  }

  const listing = data.entries.filter(row => row.kind === tab)
  const loading = !managerPreview && loadedWeek !== week
  return <div className="min-h-screen bg-tm-cream text-tm-navy dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar amAccess={compliance} workspace={{ tab, date, locked: !!entry || busy || restoring }} />
    <main data-update-safe-view={tab !== 'schedule' && tab !== 'photos' && !entry && !busy && !loading && !restoring || undefined} className="w-full min-w-0 space-y-4 p-4 sm:p-6">
      <header className="rounded-xl bg-tm-navy p-5 text-white">
        {admin && <Link to="/am-entry" className="text-sm font-semibold text-tm-teal underline">Back to Budget Targets</Link>}
        <h1 className="mt-1 font-brand text-2xl font-bold">Leadership Workspace</h1>
        {compliance.visible && <Link to="/am-entry/leadership/compliance" state={{ weekDate: date }} className="mt-2 inline-block py-2 text-sm font-semibold text-tm-teal underline">Area Manager Daily Market Review</Link>}
      </header>
      {error && <p role="alert" className="rounded-lg bg-red-100 p-3 text-sm text-red-900">{error}</p>}
      {!allowed ? <p role="alert">An active account is required.</p> : restoring ? <p role="status">Reopening your saved meeting…</p> : entry ? (
        <LeadershipEditor refreshWorkspace={() => setRefresh(n => n + 1)} key={editorKey} entry={entry} sites={sites} data={data} viewer={profile}
          today={today} busy={busy} close={saved => {
            if (saved?.meeting_date) setDate(saved.meeting_date)
            inbox?.reload()
            if (route.state?.openMeeting) navigate(sectionPath(tab), { replace:true, state:{ weekDate:saved?.meeting_date || date } })
            setEntry(null)
            setRefresh(count => count + 1)
          }}
          recordRecap={id => run(async () => show(await withViewWrite(() => rpc('leadership_record_recap_sent', { p_id: id }))))}
          saveSiteNotes={admin ? (id, revision, notes) => withViewWrite(() => rpc('leadership_save_friday_site_notes',
            { p_id: id, p_revision: revision, p_notes: notes })) : undefined}
          completeAction={id => confirmAction('leadership_complete_action', id)}
          deleteDraft={admin ? deleteDraft : undefined}
          save={saveMeeting} />
      ) : <>
        {tab !== 'schedule' && tab !== 'photos' && <label className="grid max-w-xs gap-1 text-sm font-semibold">Week containing
          <input type="date" disabled={busy} className={field} value={date} onChange={event => {
            if (event.target.value) { setError(''); setDate(event.target.value) }
          }} />
          <span>Sun {week} – Sat {shiftDate(week, 6)}</span>
        </label>}
        {admin && <nav aria-label="Leadership sections" className="flex flex-wrap gap-2">
          {sectionButton('accountability')}
          <div role="group" aria-label="Meeting Space" className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-300 p-2 dark:border-tm-dark-border">
            <span className="text-sm font-semibold">Meeting Space</span>
            {Object.keys(meetingSections).map(sectionButton)}
          </div>
          {sectionButton('photos')}
        </nav>}
        {loading ? (error ? <button className={button} onClick={() => { setError(''); setRefresh(value => value + 1) }}>Retry workspace</button> :
          <p role="status">Loading leadership records…</p>) : !admin ? (
          <StoreBriefings inbox={inbox} target={date === initialDate ? target : null} data={data} today={today} busy={busy} action={confirmAction} preview={managerPreview} />
        ) : !sites.length ? <p role="status">No reporting locations are assigned to your leadership account.</p> : tab === 'schedule' ? (
          <MeetingSchedule data={data} today={today} rpc={rpc} reload={() => inbox?.reload()} />
        ) : tab === 'photos' ? (
          <FlaggedPhotoQueue key={profile.id} viewer={profile.id} />
        ) : tab === 'accountability' ? (
          <Accountability access={compliance} date={date} revision={refresh} reload={() => setRefresh(n => n + 1)} data={data} today={today} week={week} busy={busy}
            complete={id => confirmAction('leadership_complete_action', id)} />
        ) : <section className={panel + ' space-y-3'}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold">{meetingTypes[tab]}</h2>
            <MasterTemplate key={tab} kind={tab} rpc={rpc} busy={busy} />
            <button className={primary} disabled={busy || (tab !== 'one_on_one' && !data.markets.length)} onClick={newEntry}>New {tab === 'friday' ? 'briefing' : 'meeting'}</button>
          </div>
          {!listing.length && <p className="text-sm">No records for this week.</p>}
          <ul className="divide-y divide-slate-200 dark:divide-tm-dark-border">{listing.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
            <span className="text-sm">{row.market || sites.find(site => site.id === row.location_id)?.name || 'Location'} · {row.meeting_date} {row.scheduled_time?.slice(0,5)} · {row.status}
              {row.status !== 'draft' && ' · ' + checklistTimestamp(row.finished_at, sites.find(site => site.id === row.location_id)?.timezone || zone)}
            </span>
            <div className="flex flex-wrap gap-2">
              {row.can_open && <button className={button} disabled={busy} onClick={() => run(async () => show(await rpc('leadership_open_entry', { p_id: row.id })))}>
                {row.status === 'draft' ? 'Resume draft' : 'View record'}
              </button>}
              {admin && row.status === 'draft' && row.can_delete && <DeleteDraftButton disabled={busy} onDelete={() => deleteDraft(row.id)} />}
            </div>
          </li>)}</ul>
        </section>}
      </>}
    </main>
  </div>
}
