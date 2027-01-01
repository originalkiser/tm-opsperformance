import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../lib/supabase'
import { DashboardSiteCard, DashboardSiteGrid } from '../components/DashboardSiteCards'
import { reviewStatuses, reviewStatusStyle } from '../components/HomeCompliance'
import { reviewPath } from './amNavigation.js'
import { timingLabels } from './areaManagerComplianceScoring.js'
import { loadManagerCompliance, managerCards, quarterStart } from './managerCompliance.js'

const link = 'inline-flex min-h-10 items-center text-sm font-semibold text-teal-700 underline dark:text-tm-teal'
const monthName = date => new Date(date + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' })
const quarterName = date => 'Q' + Math.ceil(Number(date.slice(5, 7)) / 3) + ' ' + date.slice(0, 4)

function Badge({ status }) {
  return <span className={'rounded px-2 py-0.5 text-xs font-semibold ' + reviewStatusStyle(status)}>{reviewStatuses[status]}</span>
}

export function Meter({ label, done, total, status, note, empty = 'Not available' }) {
  const known = total > 0
  const color = known && done >= total ? 'bg-emerald-600 dark:bg-emerald-400'
    : status === 'overdue' ? 'bg-rose-600 dark:bg-rose-400' : 'bg-teal-600 dark:bg-tm-teal'
  return <div className="py-2">
    <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
      <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">{label}{status && <Badge status={status} />}</span>
      <strong className={known ? 'text-lg tabular-nums' : 'text-xs font-normal'}>{known ? done + '/' + total : empty}</strong>
    </div>
    <div aria-hidden="true" className="mt-1 h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
      <div className={'h-full rounded-full ' + color} style={{ width: known ? Math.min(100, 100 * done / total) + '%' : 0 }} />
    </div>
    {note && <p className="mt-1 text-xs">{note}</p>}
  </div>
}

function Items({ title, items }) {
  return <div className="py-2">
    <h4 className="font-semibold">{title}</h4>
    <ul className="divide-y dark:divide-tm-dark-border">{items.map((item, index) =>
      <li key={index} className="flex items-start justify-between gap-2 py-1.5">
        <span className="min-w-0 break-words">{item.label}{item.timestamp && <span className="block">{item.timestamp}</span>}</span><span className="shrink-0 font-semibold">{item.status}</span>
      </li>)}</ul>
  </div>
}

const taskItems = progress => progress.tasks.map(task => ({
  label: task.label, timestamp: task.completed, status: task.status === 'saved' ? 'Saved'
    : progress.status === 'pto' && task.status !== 'na' ? 'Optional' : timingLabels[task.status],
}))
// An all-N/A checklist has nothing left to credit, so it is not a missing one.
const missing = progress => progress && !progress.expected ? (progress.required ? 'All N/A' : 'Optional') : 'No checklist'

export function ManagerCard({ card, date, mine, canOpen, verified }) {
  const { daily, weekly, monthly, audits } = card
  const go = cadence => ({ complianceAssignment: card.id, complianceDate: card.day, complianceCadence: cadence })
  return <DashboardSiteCard name={card.name + (mine ? ' (you)' : '')}
    flagged={[daily, weekly.checklist, monthly].some(item => item?.status === 'overdue')}>
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <span className="font-semibold">{card.market}</span><span>{card.sites.length} {card.sites.length === 1 ? 'site' : 'sites'}</span>
    </div>
    <div className="mt-1 divide-y dark:divide-tm-dark-border">
      {card.assigned && <Meter label="Daily" done={daily?.completed} total={daily?.expected} status={daily?.status} empty={missing(daily)}
        note={card.day + (card.signed.total ? ' · ' + card.signed.done + '/' + card.signed.total + ' weekday reviews signed this week' : '')} />}
      {daily?.submitted && <p className="text-xs">Submitted {daily.submitted}</p>}
      <Meter label={weekly.checklist ? 'Weekly' : 'Weekly meetings'} done={weekly.done} total={weekly.total} status={weekly.checklist?.required ? weekly.checklist.status : undefined}
        note={[...(weekly.checklist ? [weekly.checklist.required ? 'Checklist ' + weekly.checklist.completed + '/' + weekly.checklist.expected : 'Checklist optional (PTO)'] : []),
          ...weekly.parts.map(part => part.label + ' ' + part.done + '/' + part.total)].join(' · ')} />
      {weekly.checklist?.submitted && <p className="text-xs">Submitted {weekly.checklist.submitted}</p>}
      {card.assigned && <Meter label="Monthly" done={monthly?.completed} total={monthly?.expected} status={monthly?.status}
        empty={missing(monthly)} note={monthName(date) + ' checklist'} />}
      {monthly?.submitted && <p className="text-xs">Submitted {monthly.submitted}</p>}
    </div>
    {audits && <div className="mt-2 rounded-lg bg-slate-50 px-3 py-1 dark:bg-tm-dark-card">
      <h4 className="pt-1 text-xs font-bold">Site audits in this market</h4>
      {audits.map(audit => <Meter key={audit.key} label={audit.cadence === 'monthly' ? 'Monthly Site Assessment' : 'Quarterly Safety Audit'}
        done={audit.done} total={audit.total}
        note={(audit.cadence === 'monthly' ? monthName(date) : quarterName(quarterStart(date))) + ' · sites approved' +
          (audit.waiting ? ' · ' + audit.waiting + ' pending approval' : '')} />)}
    </div>}
    {!card.assigned && verified && <p className="mt-2 text-xs">No market checklist is visible to your account for this manager.</p>}
    {card.partial && <p className="mt-2 text-xs">Counts include only the sites you can access in this market.</p>}
    <p className="mt-2 text-xs">GM acknowledgments {card.acknowledged}/{card.recipients}</p>
    <details className="mt-1 text-xs">
      <summary className="cursor-pointer py-2 font-semibold">What’s included</summary>
      {daily?.tasks.length > 0 && <Items title="Daily checklist" items={taskItems(daily)} />}
      {weekly.checklist && <Items title="Weekly checklist" items={taskItems(weekly.checklist)} />}
      {weekly.parts.map(part => <Items key={part.label} title={part.label} items={part.items} />)}
      {monthly && <Items title="Monthly checklist" items={taskItems(monthly)} />}
      {audits?.map(audit => <Items key={audit.key} title={audit.name} items={audit.items} />)}
    </details>
    {card.assigned && canOpen && <nav aria-label={card.name + ' checklists'} className="mt-1 flex flex-wrap gap-x-4">
      {[['daily', mine ? 'Open my daily checklist' : 'View daily checklist'], ['weekly', 'Weekly'], ['monthly', 'Monthly']].map(([cadence, label]) =>
        <Link key={cadence} className={link} to={reviewPath} state={go(cadence)}>{label}</Link>)}
    </nav>}
  </DashboardSiteCard>
}

export default function ManagerComplianceCards({ data, access, date, today, revision, retry }) {
  const [result, setResult] = useState(null)
  const key = [access.id, access.reviewer, date, revision].join('/')
  const visible = access.visible === true
  useEffect(() => {
    if (!visible) return
    let active = true
    loadManagerCompliance(supabase, { id: access.id, reviewer: access.reviewer, date, sites: data.sites })
      .then(value => { if (active) setResult({ key, value }) })
      .catch(() => { if (active) setResult({ key, failed: true }) })
    return () => { active = false }
  }, [key, visible, data.sites])
  if (access.loading || (visible && result?.key !== key)) return <p role="status" className="text-sm">Loading manager progress…</p>
  // The access check is shared by the whole page, so only a page reload repeats it.
  const again = access.error ? () => window.location.reload() : retry
  const failed = !!access.error || (visible && result.failed)
  let cards
  let invalid = false
  try { cards = managerCards(data, failed || !visible ? null : result.value, { date, today }) }
  catch { invalid = true; cards = managerCards(data, null, { date, today }) }
  return <>
    {(failed || invalid) && <p role="alert" className="text-sm">Unable to verify checklist progress. Only meeting counts are shown. <button type="button" className="min-h-10 underline" onClick={again}>Try again</button></p>}
    {visible && result.value && !result.value.audits && <p role="alert" className="text-sm">Site audit status is unavailable. <button type="button" className="min-h-10 underline" onClick={again}>Try again</button></p>}
    {cards.length ? <DashboardSiteGrid>{cards.map(card => <ManagerCard key={card.id} card={card} date={date}
      verified={!failed && !invalid} mine={card.accountId === access.id} canOpen={access.reviewer === true || card.accountId === access.id} />)}</DashboardSiteGrid>
      : <p className="text-sm">No area managers are assigned to your markets.</p>}
  </>
}
