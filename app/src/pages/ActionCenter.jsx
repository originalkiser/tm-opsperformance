import { useEffect, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import NavBar from '../components/NavBar'
import SetTargetsModal from '../components/SetTargetsModal'
import { useAuth } from '../contexts/AuthContext'
import { useComplianceAccess } from '../hooks/useComplianceAccess'
import { useMissingTargets } from '../hooks/useMissingTargets'
import { supabase } from '../lib/supabase'
import { Assignment, actionStatus, isOpenAction, useMeetingActions } from '../leadership/ActionInbox'
import { useBriefings, ZeroWashNotices } from '../leadership/BriefingAlerts'
import { sectionPath } from '../leadership/amNavigation.js'
import { readCompliance, today } from '../leadership/areaManagerCompliance'
import { meetingTypes } from '../leadership/meetingModel.js'
import { checklistTimestamp } from '../utils/checklistRules'
import { managementAudits } from '../utils/managementAudits.js'
import { areaChoices, flagGroups, marketLookup, orderedActions } from '../leadership/actionCenter.js'
import { loadActionCenterPrefs, saveActionCenterPrefs } from '../utils/notificationState.js'

const card = 'min-w-0 rounded-xl border border-slate-200 bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-surface'
const link = 'inline-flex min-h-11 items-center text-sm font-semibold text-teal-700 underline dark:text-tm-teal'
const tones = {
  red: 'bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200',
  amber: 'bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200',
  green: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200',
  plain: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
}
const actionTones = { Overdue: 'red', 'Completed late': 'amber', 'In progress': 'amber', Completed: 'green' }

function Pill({ tone = 'plain', children }) {
  return <span className={'shrink-0 rounded px-2 py-1 text-xs font-semibold ' + tones[tone]}>{children}</span>
}

function Item({ title, detail, pill, tone, children }) {
  return <li className="py-3">
    <div className="flex items-start justify-between gap-3">
      <p className="min-w-0 break-words font-semibold">{title}</p>{pill && <Pill tone={tone}>{pill}</Pill>}
    </div>
    {detail && <p className="mt-0.5 break-words text-sm">{detail}</p>}
    {children}
  </li>
}

// A failed or pending source never looks like an empty one.
function Section({ title, count, failed, loading, empty, retry, action, children }) {
  return <section className={card} aria-label={title}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="font-bold">{title}{count > 0 && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs tabular-nums dark:bg-slate-800">{count}</span>}</h2>{action}
    </div>
    {failed ? <p role="alert" className="text-sm">Unable to load. <button type="button" className="min-h-11 underline" onClick={retry}>Try again</button></p>
      : loading ? <p role="status" className="py-2 text-sm">Loading…</p>
      : !count ? <p className="py-2 text-sm">{empty}</p> : null}
    {!failed && !loading && children}
  </section>
}

function useSource(load, enabled, key) {
  const [state, setState] = useState({})
  const [revision, setRevision] = useState(0)
  const scope = enabled ? key : null
  useEffect(() => {
    if (!scope) return
    let active = true
    Promise.resolve().then(load).then(items => {
      if (!Array.isArray(items)) throw new Error('Unavailable')
      if (active) setState({ scope, items })
    }).catch(() => { if (active) setState({ scope, failed: true }) })
    return () => { active = false }
  }, [scope, revision])
  const current = state.scope === scope ? state : {}
  return { items: scope ? current.items : [], failed: !!scope && !!current.failed, loading: !!scope && !current.items && !current.failed,
    reload: () => setRevision(value => value + 1) }
}

async function rows(name) {
  const { data, error } = await supabase.rpc(name)
  if (error) throw error
  return data
}

export default function ActionCenter() {
  const inbox = useBriefings()
  return <div className="min-h-screen bg-tm-cream text-tm-navy dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar />
    <main className="mx-auto max-w-screen-xl space-y-4 p-4 sm:p-6">
      <header>
        <h1 className="font-brand text-2xl font-bold">Action Center</h1>
        <p className="text-sm">Actions, flags and messages that need your attention.</p>
      </header>
      {inbox ? <Center key={inbox.account} inbox={inbox} /> :
        <p role="alert">The Action Center needs an active account and is not available in Manager View.</p>}
    </main>
  </div>
}

function Center({ inbox }) {
  const { profile, locations = [] } = useAuth()
  const location = useLocation()
  const admin = inbox.admin
  const access = useComplianceAccess()
  const actions = useMeetingActions()
  const targets = useMissingTargets()
  const initialPrefs = loadActionCenterPrefs(inbox.account)
  const [view, setView] = useState(initialPrefs.view)
  const [modal, setModal] = useState(null)
  const [area, setArea] = useState(initialPrefs.area)
  const selectView = next => { setView(next); saveActionCenterPrefs(inbox.account, { view: next }) }
  const selectArea = next => { setArea(next); saveActionCenterPrefs(inbox.account, { area: next }) }
  const rememberScroll = () => saveActionCenterPrefs(inbox.account, { scrollY: globalThis.window?.scrollY || 0 })

  useEffect(() => {
    inbox.reload?.()
    if (location.state?.fromActionCenterReturn && initialPrefs.scrollY > 0) {
      globalThis.window?.scrollTo?.(0, initialPrefs.scrollY)
    }
  }, [location.key])
  const photos = useSource(() => rows('outstanding_photos'), admin, inbox.account)
  const audits = useSource(() => rows('pending_market_audits'), admin, inbox.account)
  const followUps = useSource(async () => {
    const day = today()
    const items = await readCompliance({ mode: 'action_report', from: day, through: day })
    return items.filter(item => item.status !== 'resolved')
  }, admin && access.visible, inbox.account)

  const directory = useSource(async () => (await readCompliance({ mode: 'directory' })).assignments, admin && access.visible, inbox.account)

  const choices = areaChoices(admin ? locations : [], directory.items ?? [], today())
  const selected = [...choices.markets, ...choices.managers].find(choice => choice.id === area)
  // Messages carry only their submission, so look up its site when a filter needs it.
  const messageIds = (inbox.comments ?? []).map(item => item.submission_id).sort()
  const messageSites = useSource(async () => {
    const { data, error } = await supabase.from('checklist_submissions').select('id,location_id').in('id', messageIds)
    if (error) throw error
    return data
  }, !!selected && messageIds.length > 0, inbox.account + messageIds.join())
  const messageSite = new Map((messageSites.items ?? []).map(row => [row.id, row.location_id]))
  const marketOf = marketLookup(locations)
  let unplaced = 0
  const inArea = (items, keys) => !selected ? items : items.filter(item => {
    const market = marketOf(...keys(item))
    if (!market) unplaced++
    return selected.markets.includes(market)
  })

  const openMeetings = admin ? (inbox.meetings ?? []).filter(item => item.state !== 'Completed') : inbox.pending
  const actionSite = item => [item.assigned_site, item.location]
  const open = orderedActions(inArea((actions.items ?? []).filter(isOpenAction), actionSite))
  const closed = inArea((actions.items ?? []).filter(item => !isOpenAction(item)), actionSite)
  const photoItems = inArea(photos.items ?? [], item => [item.location_id, item.market])
  const photoSites = flagGroups(photoItems)
  const missing = inArea(targets.loading ? [] : targets.missing, item => [item.location.id])
  const comments = messageSites.failed || messageSites.loading ? [] : inArea(inbox.comments ?? [], item => [messageSite.get(item.submission_id)])
  const meetings = inArea(openMeetings, item => [item.name])
  const washes = inArea(inbox.wash, item => [item.site])
  const flags = washes.length + photoItems.length + missing.length
  const followUpItems = inArea(followUps.items ?? [], item => [item.location_id, item.market])
  const auditItems = inArea(audits.items ?? [], item => [item.site_code, item.name])
  const views = [
    ['all', 'All'],
    ['actions', 'Actions', open.length + followUpItems.length, !!actions.error || followUps.failed || !!access.error],
    ['flags', 'Flags', flags, photos.failed || inbox.washFailed],
    ...(admin ? [['approvals', 'Approvals', auditItems.length, audits.failed]] : []),
    ['messages', 'Messages', comments.length, inbox.commentsFailed || messageSites.failed],
    ['meetings', 'Meetings', meetings.length, inbox.failed],
  ]
  const show = id => view === 'all' || view === id
  const assignment = item => <li key={item.id} className="flex items-start justify-between gap-3">
    <div className="min-w-0 flex-1"><Assignment card item={item} account={inbox.account} admin={admin} refresh={actions.refresh} /></div>
    <div className="pt-2"><Pill tone={actionTones[actionStatus(item)]}>{actionStatus(item)}</Pill></div>
  </li>

  return <>
    {admin && choices.markets.length > 0 && <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
      <label className="block w-full text-sm font-semibold sm:w-80">Market or area manager
        <select value={selected ? area : ''} onChange={event => selectArea(event.target.value)}
          className="mt-1 block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3 font-normal dark:border-tm-dark-border dark:bg-tm-dark-surface">
          <option value="">All markets</option>
          <optgroup label="Markets">{choices.markets.map(choice => <option key={choice.id} value={choice.id}>{choice.label}</option>)}</optgroup>
          {choices.managers.length > 0 && <optgroup label="Area managers">{choices.managers.map(choice =>
            <option key={choice.id} value={choice.id}>{choice.label + ' · ' + choice.markets.join(', ')}</option>)}</optgroup>}
        </select>
      </label>
      {directory.failed && <p role="alert" className="text-sm">Area managers are unavailable. <button type="button" className="min-h-11 underline" onClick={directory.reload}>Try again</button></p>}
      {unplaced > 0 && <p role="status" className="text-sm sm:pb-3">{unplaced === 1 ? '1 item has' : unplaced + ' items have'} no market on record and {unplaced === 1 ? 'shows' : 'show'} only under All markets.</p>}
    </div>}
    <div role="group" aria-label="Show" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
      {views.map(([id, label, count, failed]) => <button type="button" key={id} aria-pressed={view === id} onClick={() => selectView(id)}
        className={'flex min-h-14 items-center justify-between gap-2 rounded-xl border px-4 py-2 text-left text-sm font-semibold ' + (view === id
          ? 'border-tm-navy bg-tm-teal text-tm-navy dark:border-tm-teal'
          : 'border-slate-200 bg-white dark:border-tm-dark-border dark:bg-tm-dark-surface')}>
        <span>{label}</span>{count !== undefined && <span className="text-xl tabular-nums" aria-label={failed ? 'Unavailable' : undefined}>{failed ? '!' : count}</span>}
      </button>)}
    </div>
    <div className={'grid items-start gap-4 ' + (view === 'all' ? 'lg:grid-cols-2' : '')}>
      {show('actions') && <Section title="Meeting actions" count={open.length} failed={!!actions.error} loading={!actions.items}
        retry={actions.refresh} empty="No open actions."
        action={<button type="button" className={link} onClick={actions.refresh}>Refresh</button>}>
        <ul className="divide-y text-sm dark:divide-tm-dark-border">{open.map(assignment)}</ul>
        {closed.length > 0 && <details className="mt-2 text-sm">
          <summary className="min-h-11 cursor-pointer py-2 font-semibold">Completed and closed ({closed.length})</summary>
          <ul className="divide-y dark:divide-tm-dark-border">{closed.map(assignment)}</ul>
        </details>}
      </Section>}
      {show('actions') && admin && (access.visible || access.error) && <Section title="Market review follow-ups" count={followUpItems.length}
        failed={followUps.failed || !!access.error} loading={followUps.loading} retry={access.error ? () => window.location.reload() : followUps.reload} empty="No open follow-ups."
        action={<Link className={link} to="/reports/compliance/area-manager" state={{ fromActionCenter: true }} onClick={rememberScroll}>Open report</Link>}>
        <ul className="divide-y dark:divide-tm-dark-border">{followUpItems.map(item => <Item key={item.id} title={item.details}
          detail={item.location + ' · ' + item.name + ' · Follow up ' + item.follow_up_on}
          pill={item.status === 'overdue' ? 'Overdue' : 'Open'} tone={item.status === 'overdue' ? 'red' : 'plain'} />)}</ul>
      </Section>}
      {show('flags') && (washes.length > 0 || inbox.washFailed || !admin) && <Section title="Zero wash alerts" count={washes.length}
        failed={inbox.washFailed} retry={inbox.reload} empty="No zero wash alerts.">
        <div className="-mx-3 divide-y dark:divide-tm-dark-border"><ZeroWashNotices inbox={{ ...inbox, wash: washes, admin: true }} /></div>
      </Section>}
      {show('flags') && admin && <Section title="Flagged photos" count={photoItems.length} failed={photos.failed} loading={photos.loading}
        retry={photos.reload} empty="No flagged photos."
        action={<Link className={link} to={sectionPath('photos')} state={{ fromActionCenter: true }} onClick={rememberScroll}>Review photos</Link>}>
        <ul className="divide-y dark:divide-tm-dark-border">{photoSites.map(site => <Item key={site.id} title={site.name}
          detail={site.market + ' · Oldest checklist ' + site.oldest} pill={site.count + (site.count === 1 ? ' photo' : ' photos')} tone="amber" />)}</ul>
      </Section>}
      {show('flags') && admin && (missing.length > 0 || targets.loading) && <Section title="Sites needing budget targets" count={missing.length} loading={targets.loading}
        action={missing.length > 1 && <button type="button" className={link} onClick={() => setModal({ scope: targets.scope, items: missing })}>Set all {missing.length}</button>}>
        <ul className="divide-y dark:divide-tm-dark-border">{missing.map(item => <Item key={item.location.id + item.month} title={item.location.name}
          pill={item.reason === 'current' ? 'This month' : 'Next month'} tone={item.reason === 'current' ? 'red' : 'amber'}>
          <button type="button" className={link} onClick={() => setModal({ scope: targets.scope, items: [item] })}>Set targets</button>
        </Item>)}</ul>
      </Section>}
      {show('approvals') && admin && <Section title="Audits awaiting your approval" count={auditItems.length} failed={audits.failed} loading={audits.loading}
        retry={audits.reload} empty="No audits awaiting your approval.">
        <ul className="divide-y dark:divide-tm-dark-border">{auditItems.map(item => <Item key={item.id} title={item.name}
          detail={(managementAudits.find(audit => audit.key === item.template_key)?.name ?? 'Audit') + ' · ' + item.period_date + ' · Submitted ' + checklistTimestamp(item.submitted_at, item.timezone)} pill="Pending approval" tone="amber">
          <Link className={link} to={'/checklists/review/' + item.id} state={{ fromActionCenter: true }} onClick={rememberScroll}>Review audit</Link>
        </Item>)}</ul>
      </Section>}
      {show('messages') && <Section title={admin ? 'Checklist replies' : 'Checklist comments'} count={comments.length} failed={inbox.commentsFailed || messageSites.failed} loading={!inbox.comments || messageSites.loading}
        retry={inbox.commentsFailed ? inbox.reload : messageSites.reload} empty="No messages awaiting acknowledgment."
        action={admin && <Link className={link} to="/checklists/messages" state={{ fromActionCenter: true }} onClick={rememberScroll}>Recent checklist messages</Link>}>
        <ul className="divide-y dark:divide-tm-dark-border">{comments.map(item => <Item key={item.id} title={item.title + ' · ' + item.period_date}
          detail={item.author_name + ' · ' + item.body} pill={item.edited_at ? 'Edited' : 'New'}>
          <Link className={link} to={'/checklists/review/' + item.submission_id + '?message=' + item.id} state={{ fromActionCenter: true }} onClick={rememberScroll}>Open message</Link>
        </Item>)}</ul>
      </Section>}
      {show('meetings') && <Section title={admin ? 'My meetings' : 'Meetings to acknowledge'} count={meetings.length} failed={inbox.failed}
        loading={!(admin ? inbox.meetings : inbox.items)} retry={inbox.reload}
        empty={admin ? 'No meetings waiting on you.' : 'No meetings awaiting acknowledgment.'}
        action={admin && <Link className={link} to={sectionPath('schedule')} state={{ fromActionCenter: true }} onClick={rememberScroll}>Meeting Schedule</Link>}>
        <ul className="divide-y dark:divide-tm-dark-border">{meetings.map(item => admin
          ? <Item key={item.id} title={meetingTypes[item.kind] + ' · ' + item.name} pill={item.state} tone={item.state === 'Overdue' ? 'red' : item.state === 'Meeting today' ? 'amber' : 'plain'}
            detail={[item.date, item.starts?.slice(0, 5) || 'Time pending', item.zone].filter(Boolean).join(' · ')}>
            <Link className={link} to={sectionPath(item.kind)} state={{ fromActionCenter: true, openMeeting: { id: item.id, date: item.date, kind: item.kind, account: inbox.account } }} onClick={rememberScroll}>Open meeting</Link>
          </Item>
          : <Item key={item.id} title={meetingTypes[item.kind]} detail={item.meeting_date} pill={item.opened_at ? 'Opened' : 'New'} tone={item.opened_at ? 'plain' : 'amber'}>
            <Link className={link} to={'/am-entry/leadership?date=' + item.meeting_date + '&briefing=' + item.id} state={{ fromActionCenter: true }} onClick={rememberScroll}>View and acknowledge</Link>
          </Item>)}</ul>
      </Section>}
    </div>
    {modal && modal.scope === targets.scope && profile?.role === 'admin' &&
      <SetTargetsModal missing={modal.items} onClose={() => { setModal(null); targets.refetch() }} />}
  </>
}
