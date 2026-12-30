import { AgendaSections, FlaggedPhotos, PublishedSiteNotes, SiteNotes } from './MeetingSections'
import { marketSections, publishedMarket, applyPrompts, gmSectionNames, sectionOrder, sharedDraft } from './meetingAgendaTools.js'
import { checklistTimestamp } from '../utils/checklistRules'
import { meetingReady } from './meetingUpdate.js'
import { WeekendForecast, useWeekendForecast } from './WeekendForecast'
import FridayPhotoReview, { photoFlagSummary } from './FridayPhotoReview'
import ChecklistForm from '../components/ChecklistForm'
import { supabase } from '../lib/supabase'
import FridayBriefingEditor, { FridayBriefingView } from './FridayBriefingContent'
import { briefingField, fridayReviewSections, replaceBriefingSection, sectionBriefingBlocks } from './fridayBriefing'
import { useMemo, useState } from 'react'
import OnlineCancellationReport from '../components/OnlineCancellationReport'
import DeleteDraftButton from './DeleteDraftButton'
import useMeetingDraft from './useMeetingDraft'
import MeetingSupport, { PreviousMeeting, supportForQuestion } from './MeetingSupport'
import MeetingSnapshot, { SnapshotView } from './MeetingSnapshot'
import { meetingAgenda, meetingRanges, meetingStandards, meetingTypes, newActionItems, openActionsForMeeting, recapEmail, sharedFields } from './meetingModel.js'

export const field = 'block min-h-11 w-full rounded-md border border-slate-400 bg-transparent px-2 py-1.5 text-sm'
export const button = 'inline-flex min-h-11 items-center justify-center rounded-md border border-tm-blue px-3 text-sm font-semibold dark:border-tm-teal disabled:opacity-50'
export const primary = button + ' bg-tm-teal text-tm-navy'
export const panel = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card'

function Input({ label, value = '', change, type, children, required, disabled }) {
  return <label className="grid gap-1 text-sm font-semibold">{label}
    {children
      ? <select disabled={disabled} className={field} value={value ?? ''} onChange={event => change(event.target.value)} required={required}>{children}</select>
      : type === 'notes'
        ? <textarea className={field} rows={3} maxLength={2500} value={value ?? ''} onChange={event => change(event.target.value)} required={required} />
        : <input className={field} type={type ?? 'text'} min={type === 'number' ? 0 : undefined}
          maxLength={500} value={value ?? ''} onChange={event => change(event.target.value)} required={required} />}
  </label>
}

function Person({ label, people, value, change, required = true }) {
  return <Input label={label} value={value} change={change} required={required}>
    <option value="">Select person</option>
    {people.map(person => <option key={person.id} value={person.id}>{person.name}</option>)}
  </Input>
}

function PrivateAgenda({ coaching, locked, set, support, interviews }) {
  const topics = applyPrompts(meetingAgenda(coaching, locked), coaching.templatePrompts)
  const names = Object.fromEntries(topics.map(([title]) => title.split('. ')))
  return <section className={panel + ' space-y-4'} aria-labelledby="coaching-title">
    <div><h3 id="coaching-title" className="text-lg font-bold">Private discussion and coaching</h3>
      <p className="text-sm">Only the record creator and assigned reviewer can open these responses.</p></div>
    <fieldset className="grid gap-2">
      <legend className="mb-2 font-bold">Meeting Standards Checklist</legend>
      {meetingStandards.map(([key, label]) => <label key={key} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={coaching[key] === true} onChange={event => set(key, event.target.checked)} />{label}
      </label>)}
    </fieldset>
    <AgendaSections names={names} order={coaching.topicOrder} locked={locked}
      change={order => set('topicOrder', order)}
      sections={{ interviews, ...Object.fromEntries(topics.map(([title, fields]) => [title.split('.')[0],
        <fieldset key={title} className="grid gap-3">
      <legend className="mb-2 font-bold">{title.replace(/^\d+\. /, '')}</legend>
      {fields.map(([key, label, type]) => <div key={key} className="min-w-0">
        {type === 'yesno'
          ? <Input label={label} value={coaching[key]} change={value => set(key, value)}>
            <option value="">Not answered</option><option>Yes</option><option>No</option>
          </Input>
          : <Input label={label} type={type === 'count' ? 'number' : 'notes'} value={coaching[key]} change={value => set(key, value)} />}
        {support && <MeetingSupport key={support.refreshId} kind={supportForQuestion[key]} {...support} />}
      </div>)}
      {title.startsWith('6.') && support && meetingRanges('one_on_one', support.date, support.sites).map(range =>
        <OnlineCancellationReport key={range.label + support.refreshId} label={range.label + ' online cancellation requests'}
          accountId={support.viewer.id} locations={support.sites} range={range} compact />)}
      {title.startsWith('7.') && support && <p className="text-sm">Use the site’s existing claim records to confirm each claim and corrective action with the GM.</p>}
      {title.startsWith('7.') && [1, 2, 3].map(index => <fieldset key={index} className="grid gap-2 sm:grid-cols-3">
        <legend className="text-sm font-semibold">Claim {index}</legend>
        {['Open Claim', 'What Went Wrong', 'Corrective Action Taken'].map(label =>
          <Input key={label} label={label} value={coaching[`claim_${index}_${label}`]} change={value => set(`claim_${index}_${label}`, value)} />)}
      </fieldset>)}
    </fieldset>])) }} />
    <fieldset><legend className="mb-2 font-bold">Immediate Post-Call Follow-Up</legend>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={coaching.recap_sent === true} onChange={event => set('recap_sent', event.target.checked)} />
        Recap Email Sent: Sent immediately following the meeting clearly laying out expectations and action items for the week.
      </label>
    </fieldset>
  </section>
}

function actionLabel(action, today) {
  if (action.disposition) return action.disposition
  if (action.completed_at) return 'Completed ' + checklistTimestamp(action.completed_at, 'UTC')
  return action.due_date < today ? 'Overdue' : 'Outstanding'
}

export function ActionsList({ actions, people, today, complete, busy }) {
  const names = new Map(people.map(person => [person.id, person.name]))
  return <ul className="divide-y divide-slate-200 dark:divide-tm-dark-border">
    {actions.map(action => <li className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" key={action.id}>
      <div className="min-w-0 break-words"><p className="font-semibold">{action.action}</p>
        <p>{action.target} · {names.get(action.owner_id) || 'Assigned owner'} · Due {action.due_date}</p>
        <p className={action.completed_at || action.due_date >= today ? '' : 'font-semibold text-red-700 dark:text-red-300'}>
          {actionLabel(action, today)}
        </p></div>
      {complete && !action.disposition && !action.completed_at && <button type="button" className={button} disabled={busy} onClick={() => complete(action.id)}>Mark complete</button>}
    </li>)}
  </ul>
}

export default function LeadershipEditor({ refreshWorkspace, entry, sites, data, viewer, today, busy, save, saveSiteNotes, close, recordRecap, completeAction, deleteDraft }) {
  const [draft, setDraft] = useState(entry)
  const [noteState, setNoteState] = useState('idle')
  const pendingNotes = noteState === 'dirty' || noteState === 'saving'
  const [refreshId, refreshData] = useState(0)
  const [capture, setCapture] = useState(null)
  const [copyStatus, setCopyStatus] = useState('')
  const [uploadingBriefing, setUploadingBriefing] = useState(false)
  const [cancellationPeriod, setCancellationPeriod] = useState('WTD')
  const [photoSubmission, setPhotoSubmission] = useState(null)
  const [photoError, setPhotoError] = useState('')
  const gmMeeting = draft.kind === 'one_on_one'
  const locked = draft.status !== 'draft'
  const scoped = useMemo(() => sites.filter(site => gmMeeting ? site.id === draft.location_id : site.market === draft.market),
    [sites, gmMeeting, draft.location_id, draft.market])
  const siteIds = new Set(scoped.map(site => site.id))
  const managers = data.people.filter(person => person.role === 'store' && siteIds.has(person.location_id))
  const leaders = data.people.filter(person => person.role === 'admin' && (!siteIds.size || [...siteIds].every(id => person.site_ids.includes(id))))
  const people = [...managers, ...leaders]
  const set = (key, value) => setDraft(previous => ({ ...previous, [key]: value }))
  const period = gmMeeting ? draft.coaching.performancePeriod || 'comparison' : null
  const meetingKey = [draft.kind, draft.meeting_date, draft.market, ...siteIds].join(':')
  const scopeKey = [meetingKey, period, refreshId].join(':')
  const snapshot = locked ? draft.snapshot : capture?.key === scopeKey ? capture.value : draft.id && draft.meeting_date === entry.meeting_date && draft.market === entry.market && draft.location_id === entry.location_id ? entry.snapshot : null
  const monday = draft.kind === 'monday'
  const showMonday = monday && (!locked || draft.snapshot?.mondayRecap)
  const { forecast, loading: forecastLoading } = useWeekendForecast(draft.meeting_date, scoped, !locked && !gmMeeting && (draft.snapshot?.marketOrder?.includes('forecast') ?? true), monday, refreshId)
  const publishSnapshot = monday && snapshot
    ? { ...snapshot, mondayRecap: true, weekForecast: forecast }
    : draft.kind === 'friday' && forecast ? { ...snapshot, weekendForecast: forecast } : snapshot
  const carry = openActionsForMeeting(data.actions, draft).filter(action => action.entry_id !== draft.id)
  const lookup = (id, fallback) => people.find(person => person.id === id)?.name || fallback
  const recap = gmMeeting ? recapEmail(sharedDraft(draft), {
    gm: lookup(draft.gm_id, 'GM'), site: scoped[0]?.name || 'Location', reviewer: lookup(draft.reviewer_id, viewer.name || 'Leadership'),
  }, [...draft.actions.filter(action => action.action?.trim() && action.target?.trim() && action.owner_id && action.due_date), ...carry].map(action => ({ ...action, owner: lookup(action.owner_id, 'Assigned owner') }))) : ''
  const updateAction = (index, field, value) => set('actions', draft.actions.map((action, i) => i === index ? { ...action, [field]: value } : action))
  const canFinish = capture?.key === scopeKey && !!snapshot?.periods?.length && !!scoped.length && !forecastLoading
  const ready = !!scoped.length && !!draft.meeting_date && !!draft.reviewer_id &&
    (gmMeeting ? !!draft.gm_id && !!draft.scheduled_time :
      new Date(draft.meeting_date + 'T12:00:00Z').getUTCDay() === (draft.kind === 'monday' ? 1 : 5))
  const autosave = useMeetingDraft(entry, draft, ready, save, pendingNotes)
  const savedDraft = autosave.saved || entry
  const safeToUpdate = noteState === 'idle' && meetingReady(savedDraft, autosave, busy, uploadingBriefing, photoSubmission)
  const scopeLocked = locked || !!entry.id || !!autosave.saved?.id || autosave.status === 'saving'
  const support = !locked && scoped.length === 1 && draft.meeting_date
    ? { sites: scoped, date: draft.meeting_date, viewer, refreshId } : null

  const briefingContent = (section = 'briefing', review) => locked
    ? <FridayBriefingView body={draft.body} entryId={draft.id} section={section} />
    : <FridayBriefingEditor review={review} body={draft.body} entryId={savedDraft.id} section={section} busy={uploadingBriefing}
        update={blocks => setDraft(previous => ({ ...previous, body: {
          ...previous.body, [briefingField]: replaceBriefingSection(previous.body, section, [
            ...sectionBriefingBlocks(previous.body, section).filter(block => block.photoFlag), ...blocks,
          ]),
        } }))}
        ensureDraft={async () => ready && await autosave.persist(draft, snapshot || {}) ? autosave.getSaved().id : null}
        onUploading={setUploadingBriefing} />
  const briefing = showMonday ? <section className={panel + ' grid gap-3'}>
    {locked ? <>
      <h3 className="font-bold">Updates</h3>
      <p className="whitespace-pre-wrap break-words">{draft.body.leadership}</p>
    </> : <Input label="Updates" type="notes" value={draft.body.leadership}
      change={value => set('body', { ...draft.body, leadership: value })} />}
    {briefingContent()}
    {sharedFields.monday.slice(1).filter(([key]) => draft.body[key]).map(([key, label]) =>
      <div key={key}><h4 className="font-semibold">{label}</h4><p className="whitespace-pre-wrap">{draft.body[key]}</p></div>)}
  </section> : <section className={panel + ' grid gap-3'}>
    <h3 className="font-bold">{gmMeeting ? 'Recap and commitments' : 'Briefing and priorities'}</h3>
    {draft.kind === 'friday' ? briefingContent() :
      sharedFields[draft.kind].map(([key, label]) => <Input key={key} label={label} type="notes"
        value={draft.body[key]} change={value => set('body', { ...draft.body, [key]: value })} />)}
  </section>
  const showFridaySections = draft.kind === 'friday' && (!locked || draft.snapshot?.layout === 'friday-v3')
  const splitMarket = showMonday || showFridaySections
  const selectedFlags = sectionBriefingBlocks(draft.body, 'photo_review').filter(block => block.photoFlag)
  function togglePhotoFlag(row, include) {
    setDraft(previous => {
      const blocks = sectionBriefingBlocks(previous.body, 'photo_review').filter(block => block.photoFlag !== row.evidence_id)
      if (include) blocks.push({ id: crypto.randomUUID(), kind: 'text', text: photoFlagSummary(row), photoFlag: row.evidence_id })
      return { ...previous, body: { ...previous.body, [briefingField]: replaceBriefingSection(previous.body, 'photo_review', blocks) } }
    })
  }
  async function openPhotoSubmission(id, name) {
    setPhotoError('')
    const { data: record, error } = await supabase.from('checklist_submissions').select('*').eq('id', id).single()
    if (error || !record) setPhotoError('The original checklist submission is unavailable to this account.')
    else setPhotoSubmission({ record, name })
  }
  const photoReview = <section className={panel + ' space-y-3'}>
    <h3 className="font-bold">Checklist Photo Review</h3>
    {draft.market && draft.meeting_date && <FridayPhotoReview key={refreshId} market={draft.market}
      range={meetingRanges(draft.kind, draft.meeting_date, scoped)[0]} userId={viewer.id}
      selected={selectedFlags} toggle={togglePhotoFlag} locked={locked} openSubmission={openPhotoSubmission} />}
    {photoError && <p role="alert">{photoError}</p>}
    {briefingContent('photo_review')}
  </section>


  async function leave() {
    if (pendingNotes && !window.confirm('Leave without saving your site notes?')) return
    if (!locked && autosave.pending) {
      if (ready && await autosave.persist(draft, snapshot || {})) {
        close(draft)
        return
      }
      if (!window.confirm('This meeting has unsaved changes. Leave the meeting?')) return
    }
    close(autosave.saved || entry)
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(recap)
      setCopyStatus('Recap copied.')
    } catch {
      setCopyStatus('Select and copy the recap text below.')
    }
  }

  const performance = (locked || (!!scoped.length && !!draft.meeting_date)) && <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">{gmMeeting ? 'Performance snapshot' : splitMarket ? 'Checklist and performance' : 'Performance and coverage snapshot'}</h3>
      {gmMeeting && !locked && <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">Performance period
        <select className="min-h-11 max-w-full rounded border px-3 dark:bg-tm-dark-card" value={period} disabled={busy}
          onChange={event => {
            setCapture(null)
            set('coaching', { ...draft.coaching, performancePeriod: event.target.value })
          }}>
          <option value="comparison">Weekly comparison</option>
          <option value="WTD">WTD · Week to date</option>
          <option value="Last Week">LW · Last week</option>
          <option value="Prior Week">Prior week</option>
          <option value="MTD">MTD · Month to date</option>
          <option value="Last Month">Last month</option>
        </select>
      </label>}
      {locked ? splitMarket ? <>
        <h3 className="font-bold">Checklist Compliance</h3>
        <SnapshotView snapshot={draft.snapshot} part="compliance" />
        {photoReview}
        <h3 className="font-bold">{monday ? 'Last Week and MTD KPIs' : 'WTD and MTD Performance'}</h3>
        <SnapshotView snapshot={draft.snapshot} part="performance" />
      </> : <SnapshotView snapshot={draft.snapshot} /> :
        <SnapshotCapture period={period} key={scopeKey} kind={draft.kind} date={draft.meeting_date} locations={scoped}
          setCapture={setCapture} scopeKey={scopeKey} between={splitMarket ? photoReview : null} />}
    </section>
  const assignments = <>
    {(!locked || draft.actions.length > 0) && <fieldset disabled={locked || busy} className="min-w-0 space-y-4">
      <section className={panel + ' space-y-3'}>
        <h3 className="font-bold">{gmMeeting ? 'GM assignments' : 'Action items'}</h3>
        {draft.actions.map((action, index) => <fieldset className="grid gap-2 rounded-md border p-3 sm:grid-cols-2" key={action.id || index}>
          <legend className="px-1 text-sm font-semibold">Action {index + 1}</legend>
          <Input label="Action Item / Direct Behavior Expected" required value={action.action} change={value => updateAction(index, 'action', value)} />
          <Input label="Description / Target / Metric" required value={action.target} change={value => updateAction(index, 'target', value)} />
          <Person label="Responsible party" people={gmMeeting ? people.filter(p=>p.role!=='store' || p.id===draft.gm_id) : people} value={action.owner_id} change={value => updateAction(index, 'owner_id', value)} />
          <label>Priority <select className={field} value={action.priority || 'Normal'} onChange={e=>updateAction(index,'priority',e.target.value)}>
            {['Low','Normal','High'].map(value=><option key={value}>{value}</option>)}</select></label>
          <Input label="Due date" required type="date" value={action.due_date} change={value => updateAction(index, 'due_date', value)} />
          {locked ? <p className="text-sm">{actionLabel(action, today)}</p> :
            <button type="button" className={button} onClick={() => set('actions', draft.actions.filter((_, i) => i !== index))}>Remove action</button>}
        </fieldset>)}
        {!locked && <button type="button" className={button} disabled={draft.actions.length >= 30} onClick={() => set('actions', [...draft.actions, gmMeeting ? {owner_id:draft.gm_id} : {}])}>Add action</button>}
      </section>
    </fieldset>}
    {!!carry.length && (!gmMeeting || !support) && <section className={panel}><h3 className="font-bold">Carried-forward actions</h3>
      <ActionsList actions={carry} people={data.people} today={today} />
    </section>}
  </>
  const media = (key, title, review) => (!locked || sectionBriefingBlocks(draft.body, key).length > 0) &&
    <section className={panel + ' space-y-3'}>
      <h3 className="font-bold">{title}</h3>
      {!locked && !review && <p className="text-sm">Shared with the GM when finalized.</p>}
      {briefingContent(key, review)}
    </section>
  const interviews = gmMeeting && <Input type="number" label="Interviews scheduled this week (required)" value={draft.coaching.interviews}
        change={value => set('coaching', { ...draft.coaching, interviews: value })} />
  const agenda = gmMeeting && <AgendaSections names={gmSectionNames(draft.body)} locked={locked} busy={busy || uploadingBriefing}
    order={draft.coaching.sectionOrder} change={sectionOrder => set('coaching', { ...draft.coaching, sectionOrder })}
    sections={{
      previous: support && <section className={panel}>
      <PreviousMeeting key={scopeKey} date={draft.meeting_date} siteId={draft.location_id} gmId={draft.gm_id}
        carry={carry} people={data.people} today={today} ActionsList={ActionsList} complete={completeAction} busy={busy} />
    </section>,
      performance,
      photos: (support || locked) && media('photos', 'Flagged checklist photos', (include, blocks) =>
        <FlaggedPhotos key={scopeKey} site={draft.location_id} viewer={viewer.id} busy={busy || uploadingBriefing}
          include={include} blocks={blocks} start={meetingRanges(draft.kind, draft.meeting_date, scoped)[0].start}
          end={draft.meeting_date} />),
      coaching: <fieldset disabled={locked || busy} className="min-w-0">
        <PrivateAgenda interviews={interviews} coaching={draft.coaching} locked={locked} support={support} set={(key, value) => set('coaching', { ...draft.coaching, [key]: value })} />
      </fieldset>,
      interviews,
      recap: <fieldset disabled={locked || busy} className="min-w-0">{briefing}</fieldset>,
      content: media('content', 'Text and images'),
      new_actions: newActionItems(draft.body).length > 0 &&
      <section className={panel + ' min-w-0 space-y-3'}>
        <h3 className="font-bold">New Action Items</h3>
        {!locked && <p className="text-sm">Saved earlier and shared with the selected GM when finalized. Use GM assignments below to assign action items.</p>}
        <FridayBriefingView body={draft.body} entryId={draft.id} section="new_actions" />
      </section>,
      email: <section className={panel + ' space-y-2'}>
      <h3 className="font-bold">Post-meeting recap email</h3>
      <label className="block text-sm">Copyable email<textarea className={field} readOnly rows={8} value={recap} /></label>
      <button type="button" className={button} onClick={copy}>Copy recap email</button>
      {locked && !draft.coaching.recap_sent && <button type="button" className={button} disabled={busy} onClick={() => recordRecap(draft.id)}>Record recap email sent</button>}
      <p role="status" className="text-sm">{copyStatus}</p>
    </section>,
    }} />

  const names = marketSections[draft.kind]
  const order = draft.snapshot?.marketOrder
  const marketBriefing = <fieldset disabled={busy || (locked && !splitMarket)} className="min-w-0">{briefing}</fieldset>
  const reviews = showFridaySections && <section className={panel + ' space-y-3'}>
      <h3 className="font-bold">Customer Reviews</h3>
      {fridayReviewSections.map(([key, label]) => <section className="space-y-2" key={key}>
        <h4 className="font-semibold">{label}</h4>
        {briefingContent(key)}
      </section>)}
    </section>
  const cancellations = showFridaySections && !!scoped.length && draft.meeting_date && <section className={panel + ' space-y-3'}>
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="font-bold">Cancellations</h3>
        <label>Reporting period <select className="rounded border px-2 py-1" value={cancellationPeriod}
          onChange={event => setCancellationPeriod(event.target.value)}>
          <option value="WTD">Sunday–Thursday</option><option value="MTD">Month to date</option>
        </select></label>
      </div>
      {locked && <p className="text-sm">Current cancellation report for the meeting dates.</p>}
      <OnlineCancellationReport key={refreshId} label="Online cancellation requests" accountId={viewer.id} meetingScope
        locations={scoped} range={meetingRanges('friday', draft.meeting_date, scoped)[cancellationPeriod === 'MTD' ? 1 : 0]} />
    </section>
  const weekend = showFridaySections && <section className={panel + ' space-y-3'}>
      <h3 className="font-bold">Weekend Forecast</h3>
      <WeekendForecast forecast={locked ? snapshot?.weekendForecast : forecast}
        loading={forecastLoading} historical={locked} />
      {!locked && <p className="text-sm">Add Friday–Sunday planning notes or attach a forecast screenshot.</p>}
      {briefingContent('forecast')}
    </section>
  const week = showMonday && <section className={panel + ' space-y-3'}>
      <h3 className="font-bold">5-Day Forecast</h3>
      <WeekendForecast monday forecast={locked ? snapshot?.weekForecast : forecast}
        loading={forecastLoading} historical={locked} />
    </section>
  const notes = draft.kind === 'friday' && draft.status === 'published'
    ? <PublishedSiteNotes entry={entry} sites={scoped} busy={busy} saveSiteNotes={saveSiteNotes} onState={setNoteState} />
    : !gmMeeting && (locked || !!scoped.length) && <SiteNotes body={draft.body} sites={scoped} busy={busy || uploadingBriefing}
        change={locked ? null : body => set('body', body)} />
  const mondayCancellations = monday && <fieldset disabled={locked || busy} className="min-w-0 space-y-4">
      {!locked && draft.kind === 'monday' && scoped.length > 0 && draft.meeting_date &&
        <OnlineCancellationReport key={refreshId} label="Last Week online cancellation requests" accountId={viewer.id}
          locations={scoped} range={meetingRanges('monday', draft.meeting_date, scoped)[0]} compact />}
    </fieldset>
  const renderMarket = (compliance, kpis) => <AgendaSections names={names} order={order}
    locked={locked} busy={busy || uploadingBriefing} required={monday ? [] : ['briefing']}
    change={marketOrder => set('snapshot', { ...draft.snapshot, marketOrder })}
    sections={{
      briefing: marketBriefing, reviews,
      cancellations: monday ? mondayCancellations : cancellations,
      compliance: compliance && <section className={panel}>{compliance}</section>,
      photos: (locked || scoped.length > 0) && photoReview,
      performance: kpis && <section className={panel}>{kpis}</section>,
      forecast: monday ? week : weekend,
      actions: assignments, hasTasks: draft.actions.length > 0, notes,
    }} />
  const marketAgenda = !gmMeeting && (order ? locked ? renderMarket(
    <><h3 className="font-bold">{names.compliance}</h3><SnapshotView snapshot={snapshot} part="compliance" /></>,
    <><h3 className="font-bold">{names.performance}</h3><SnapshotView snapshot={snapshot} part="performance" /></>
  ) : scoped.length && draft.meeting_date
    ? <SnapshotCapture key={scopeKey} kind={draft.kind} date={draft.meeting_date} locations={scoped}
        setCapture={setCapture} scopeKey={scopeKey} renderMarket={renderMarket} />
    : renderMarket(null, null)
    : <>
      {marketBriefing}{reviews}{cancellations}{performance}{weekend}
      <MeetingExtras compact={showMonday} hasActions={draft.actions.length > 0 || carry.length > 0} locked={locked}>
        {mondayCancellations}{assignments}
      </MeetingExtras>
      {week}{notes}
    </>)

  return <>{photoSubmission && <ChecklistForm key={photoSubmission.record.id} initial={photoSubmission.record} user={viewer} previewReadOnly reviewComments
    locationLabel={photoSubmission.name} onClose={() => setPhotoSubmission(null)} />}
    <form className="space-y-4"
      data-update-safe-view={safeToUpdate || undefined}
      data-update-error={autosave.status === 'failed' || undefined}
      data-update-save={autosave.status === 'saving' || noteState === 'saving' || undefined}
      data-update-block={busy || uploadingBriefing || !!photoSubmission || noteState !== 'idle' || undefined}
      data-update-meeting={safeToUpdate ? savedDraft.id : undefined}
      data-update-account={viewer.id} data-update-date={savedDraft.meeting_date} data-update-kind={savedDraft.kind}
      onSubmit={event => {
    event.preventDefault()
    const status = event.nativeEvent.submitter?.value
    if (uploadingBriefing || !['draft', 'published', 'complete'].includes(status)) return
    if (status !== 'draft' && !canFinish) return
    if (!ready) return
    if (gmMeeting && status === 'complete') {
      const order = sectionOrder(draft.coaching.sectionOrder, gmSectionNames(draft.body)).filter(key => ['performance', 'photos', 'recap', 'content', 'new_actions'].includes(key))
      const shared = order.includes('performance') ? publishSnapshot : {
        layout: publishSnapshot.layout,
        periods: publishSnapshot.periods.map(({ start, end, label }) => ({ start, end, label, rows: [], warnings: [] })),
      }
      autosave.persist(sharedDraft(draft), { ...shared, sectionOrder: order }, status)
    } else if (!gmMeeting && order && status !== 'draft') {
      const [shared, metrics] = publishedMarket(draft, publishSnapshot)
      autosave.persist(shared, metrics, status)
    } else autosave.persist(draft, publishSnapshot || {}, status)
  }}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl font-bold">{meetingTypes[draft.kind]}</h2>
      {!locked && !!scoped.length && draft.meeting_date && <div className="flex flex-wrap items-center gap-2 text-sm">
        <span role="status">{capture?.key === scopeKey && capture.value
          ? capture.value.periods.some(p => p.sourceError) || capture.value.complianceError
            ? 'Some data unavailable. Check the warnings below and retry.' : 'KPIs refreshed at ' + capture.at
          : 'Loading meeting data…'}</span>
        <button type="button" className={button} disabled={busy || uploadingBriefing || pendingNotes || autosave.status === 'saving'}
          onClick={() => { setCapture(null); refreshData(n => n+1); refreshWorkspace?.() }}>Refresh Data</button>
      </div>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className={button} onClick={leave} disabled={busy || uploadingBriefing || autosave.status === 'saving' || noteState === 'saving'}>Back to workspace</button>
        {!locked && savedDraft.id && savedDraft.can_delete && deleteDraft && <DeleteDraftButton
          disabled={busy || uploadingBriefing || autosave.status === 'saving'} beforeOpen={autosave.pauseForDelete}
          onCancel={autosave.resumeAfterDeleteCancel} onDelete={() => deleteDraft(savedDraft.id)} />}
      </div>
    </div>
    {!locked && <p className="sticky top-0 z-10 rounded bg-tm-cream px-2 py-1 text-sm dark:bg-tm-dark-bg" role={autosave.status === 'failed' ? 'alert' : 'status'}>
      {autosave.status === 'saving' ? 'Saving draft…'
        : autosave.status === 'failed' ? 'Draft save failed. ' + autosave.error
        : autosave.dirty && !ready ? 'Complete the meeting details to start autosave.'
        : autosave.dirty ? 'Unsaved changes…'
        : entry.id || autosave.saved ? 'Draft saved.' : 'Autosave starts after your first edit.'}
    </p>}
    <fieldset disabled={locked || busy} className={panel + ' grid min-w-0 gap-3 sm:grid-cols-2'}>
      <legend className="px-2 font-bold">Meeting details</legend>
      <Input label={gmMeeting ? 'Site / Location' : 'Market'} required disabled={scopeLocked || uploadingBriefing}
        value={gmMeeting ? draft.location_id : draft.market} change={value => {
          if (gmMeeting) setDraft(previous => ({ ...previous, location_id: value, gm_id: '' }))
          else setDraft(previous => ({ ...previous, market: value,
            body: { ...previous.body, [briefingField]: replaceBriefingSection(previous.body, 'site_notes', []) } }))
        }}>
        <option value="">Select {gmMeeting ? 'location' : 'market'}</option>
        {gmMeeting ? sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)
          : data.markets.map(market => <option key={market}>{market}</option>)}
      </Input>
      <Input label={gmMeeting ? 'Meeting date' : 'Scheduled date'} type="date" required value={draft.meeting_date} change={value => set('meeting_date', value)} />
      {!gmMeeting && draft.scheduled_time && <Input label="Scheduled time (market local)" type="time" required value={draft.scheduled_time} change={value => set('scheduled_time', value)} />}
      {gmMeeting && <>
        <Input label="Scheduled time (site local)" type="time" required value={draft.scheduled_time} change={value => set('scheduled_time', value)} />
        <Person label="General Manager" people={managers} value={draft.gm_id} change={value => set('gm_id', value)} />
      </>}
      <Person label={gmMeeting ? 'Reviewer / Regional Leader' : 'Leadership owner'} people={leaders} value={draft.reviewer_id} change={value => set('reviewer_id', value)} />
    </fieldset>
    {gmMeeting ? <>{agenda}{assignments}</> : marketAgenda}
    {!locked && <div className="flex flex-wrap gap-2">
      <button className={button} type="submit" value="draft" formNoValidate disabled={busy || uploadingBriefing || !ready || autosave.status === 'saving'}>Save draft</button>
      <button className={primary} type="submit" value={draft.kind === 'friday' ? 'published' : 'complete'} disabled={order?.length === 0 || busy || uploadingBriefing || !canFinish || !ready || autosave.status === 'saving'}>
        {draft.kind === 'friday' ? 'Publish briefing' : 'Finalize & Share'}
      </button>
    </div>}
    {locked && <p role="status" className="text-sm">Saved {draft.status === 'published' ? 'briefing' : 'meeting'} · {draft.meeting_date}
      {' · ' + (draft.status === 'published' ? 'Published ' : 'Completed ') + checklistTimestamp(draft.finished_at, scoped[0]?.timezone)}
    </p>}
  </form></>
}

function MeetingExtras({ compact, hasActions, locked, children }) {
  if (!compact) return children
  if (locked && !hasActions) return null
  return <details open={hasActions} className="space-y-3">
    <summary className="cursor-pointer font-semibold">{locked ? 'Action items' : 'Online cancellations and action items'}</summary>
    {children}
  </details>
}

function SnapshotCapture({ period, kind, date, locations, scopeKey, setCapture, between, renderMarket }) {
  const receive = useMemo(() => value => setCapture({ key: scopeKey, value, at: new Date().toLocaleTimeString() }), [scopeKey, setCapture])
  return <MeetingSnapshot period={period} kind={kind} date={date} locations={locations} onCapture={receive} renderMarket={renderMarket} between={between} />
}
