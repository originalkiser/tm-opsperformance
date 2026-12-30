import { useEffect, useRef, useState } from 'react'
import { withViewWrite } from '../utils/managerViewPolicy.js'
import { meetingAgenda, meetingTypes } from './meetingModel.js'
import { marketSections, starterFields, sectionOrder } from './meetingAgendaTools.js'
import { AgendaSections } from './MeetingSections'

const topics = meetingAgenda({}, false)
const names = Object.fromEntries(topics.map(([title]) => title.split('. ')))
const button = 'min-h-11 rounded-md border px-3 text-sm font-semibold disabled:opacity-50'
const field = 'block w-full rounded border bg-transparent p-2 font-normal'
const defaults = { sectionOrder: sectionOrder(), topicOrder: Object.keys(names), prompts: {}, intro: '' }

export default function MasterTemplate({ kind = 'one_on_one', rpc, busy }) {
  const market = kind !== 'one_on_one'
  const procedure = market ? 'market_meeting_template' : 'gm_meeting_template'
  const [record, setRecord] = useState(null)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    rpc(procedure, market ? { p_kind: kind } : {}).then(data => {
      if (active && data.canEdit) setRecord(data)
    }).catch(() => { if (active) setMessage('Template unavailable. Reload the workspace to retry.') })
    return () => { active = false }
  }, [rpc, kind, market, procedure])
  return <>
    {message && <span role="status" className="text-sm">{message}</span>}
    {record && <button className={button} disabled={busy} onClick={() => {
      setMessage('')
      setOpen(true)
    }}>Edit master template</button>}
    {open && <TemplateEditor kind={kind} record={record} close={() => setOpen(false)} publish={async settings => {
      const saved = await withViewWrite(() => rpc(procedure, {
        ...(market ? { p_kind: kind } : {}),
        p_revision: record.revision, p_settings: settings,
      }))
      setRecord(saved)
      setMessage(meetingTypes[kind] + ' template published for all AMs.')
      setOpen(false)
    }} />}
  </>
}

export function TemplateEditor({ kind = 'one_on_one', record, close, publish }) {
  const market = marketSections[kind]
  const initial = market ? { sectionOrder: Object.keys(market), starters: {} } : defaults
  const dialog = useRef(null)
  const [settings, setSettings] = useState({ ...initial, ...record.settings,
    ...(!market && { sectionOrder: sectionOrder(record.settings.sectionOrder) }) })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { dialog.current.showModal() }, [])
  const update = patch => setSettings(previous => ({ ...previous, ...patch }))
  const { sectionOrder: sections, topicOrder, intro, prompts } = settings
  const prompt = (id, label, fallback) => <label key={id} className="block text-sm font-semibold">{label}
    <textarea rows={2} className={field} maxLength={250} value={prompts[id] ?? fallback}
      onChange={e => update({ prompts: { ...prompts, [id]: e.target.value } })} />
  </label>
  async function save() {
    setSaving(true)
    setError('')
    try { await publish(settings) }
    catch (failure) { setError(failure.message); setSaving(false) }
  }
  return <dialog ref={dialog} aria-labelledby="master-title" data-update-block="true"
    onCancel={e => { e.preventDefault(); if (!saving) close() }}
    className="m-auto max-h-[90vh] w-[min(44rem,95vw)] rounded-xl bg-white text-tm-navy backdrop:bg-black/50 dark:bg-tm-dark-card dark:text-white">
    <fieldset disabled={saving} className="min-w-0 space-y-4 p-4">
      <h2 id="master-title" className="text-xl font-bold">{meetingTypes[kind]} master template</h2>
      <p className="text-sm">Publishing changes new meetings for every AM. Saved drafts and finalized meetings stay as they are. {market ? 'Starter text is shared with the market after finalization. AMs can edit it during the call.' : 'The interview count is always required.'}</p>
      <AgendaSections template names={market} required={kind === 'friday' ? ['briefing'] : []}
        sections={{}} order={sections} change={sectionOrder => update({ sectionOrder })} />
      {kind === 'friday' && <p className="text-sm">A written briefing is required to publish Friday’s update.</p>}
      {market && starterFields(kind).map(([id, label, section]) => sections.includes(section) &&
        <label key={id} className="block text-sm font-semibold">{label} · starter text
          <textarea rows={3} maxLength={2000} className={field} value={settings.starters[id] ?? ''}
            onChange={event => update({ starters: { ...settings.starters, [id]: event.target.value } })} />
        </label>)}
      {sections.includes('content') && <label className="block font-semibold">Starter text for Text and images
        <span className="block text-sm font-normal">The GM will see this text when the meeting is shared. AMs can edit it before sharing.</span>
        <textarea rows={3} maxLength={2000} className={field} value={intro} onChange={e => update({ intro: e.target.value })} />
      </label>}
      {sections.includes('coaching') && <>
        <AgendaSections template sections={{}} names={names} order={topicOrder} change={topicOrder => update({ topicOrder })} />
        <h3 className="font-bold">Private coaching questions</h3>
        <p className="text-sm">Expand a topic to edit the wording or add a question. Clear a question to hide it and its supporting panel. Responses stay private.</p>
        {topicOrder.map(key => <details className="space-y-3 rounded-lg border p-3" key={key}>
          <summary className="cursor-pointer font-semibold">{names[key]}</summary>
          {topics.find(([title]) => title.startsWith(key + '.'))[1].map(([id, label, type]) =>
            id === 'interviews' ? <p key={id}>Interviews scheduled this week (required)</p> :
              prompt(id, type === 'yesno' ? 'Yes or no' : type === 'count' ? 'Count' : 'Notes', label))}
          {prompt('extra_' + key, 'Additional question (optional)', '')}
        </details>)}
      </>}
      <button className={button} onClick={() => setSettings(initial)}>Reset template to defaults</button>
    </fieldset>
    <footer className="sticky bottom-0 flex flex-wrap justify-end gap-2 border-t bg-white p-3 dark:bg-tm-dark-card">
      {error && <p className="w-full" role="alert">{error}</p>}
      <button disabled={saving} className={button} onClick={close}>Cancel</button>
      <button disabled={saving || !sections.length} className={button + ' bg-tm-teal text-tm-navy'} onClick={save}>
        {saving ? 'Publishing…' : 'Publish for all AMs'}
      </button>
    </footer>
  </dialog>
}
