import { useEffect, useRef, useState } from 'react'
import { withViewWrite } from '../utils/managerViewPolicy.js'
import { meetingAgenda } from './meetingModel.js'
import { sectionOrder } from './meetingAgendaTools.js'
import { AgendaSections } from './MeetingSections'

const topics = meetingAgenda({}, false)
const names = Object.fromEntries(topics.map(([title]) => title.split('. ')))
const button = 'min-h-11 rounded-md border px-3 text-sm font-semibold disabled:opacity-50'
const field = 'block w-full rounded border bg-transparent p-2 font-normal'
const defaults = { sectionOrder: sectionOrder(), topicOrder: Object.keys(names), prompts: {}, intro: '' }

export default function MasterTemplate({ rpc, busy }) {
  const [record, setRecord] = useState(null)
  const [open, setOpen] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    rpc('gm_meeting_template', {}).then(data => {
      if (active && data.canEdit) setRecord(data)
    }).catch(() => { if (active) setMessage('Template unavailable. Reload the workspace to retry.') })
    return () => { active = false }
  }, [rpc])
  return <>
    {message && <span role="status" className="text-sm">{message}</span>}
    {record && <button className={button} disabled={busy} onClick={() => {
      setMessage('')
      setOpen(true)
    }}>Edit master template</button>}
    {open && <TemplateEditor record={record} close={() => setOpen(false)} publish={async settings => {
      const saved = await withViewWrite(() => rpc('gm_meeting_template', {
        p_revision: record.revision, p_settings: settings,
      }))
      setRecord(saved)
      setMessage('Template published for all new GM 1:1s.')
      setOpen(false)
    }} />}
  </>
}

export function TemplateEditor({ record, close, publish }) {
  const dialog = useRef(null)
  const [settings, setSettings] = useState({ ...defaults, ...record.settings })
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
      <h2 id="master-title" className="text-xl font-bold">Weekly GM 1:1 master template</h2>
      <p className="text-sm">Publishing changes new meetings for every AM. Saved drafts and finalized meetings stay as they are. The interview count is always required.</p>
      <AgendaSections template sections={{}} order={sections} change={sectionOrder => update({ sectionOrder })} />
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
      <button className={button} onClick={() => setSettings(defaults)}>Reset template to defaults</button>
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
