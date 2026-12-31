import { withUpdateWork } from '../utils/applicationUpdate.js'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { RESPONSE_EVIDENCE_OPTIONS } from '../utils/checklistRules'
import { changePmAnswer, pmChoices, allowsOperationalFollowups, checklistRemovalIds, moveChecklistQuestion, moveChecklistSection, newChecklistQuestion, photoBudget, questionRemovalReason, questionPresets, templateEditorAction } from '../utils/checklistTemplateEditor'
import ChecklistTemplatePreview from './ChecklistTemplatePreview'

const control = 'border rounded p-2 bg-white dark:bg-tm-dark-surface dark:border-tm-dark-border disabled:opacity-50 min-h-11'
const draftStorageKey = k => `tm_template_draft_${k}`
function readLocalDraft(k) {
  if (!k) return null
  try {
    const raw = JSON.parse(globalThis.localStorage?.getItem(draftStorageKey(k)) || 'null')
    return raw && Array.isArray(raw.items) && raw.items.length ? raw : null
  } catch { return null }
}
function writeLocalDraft(k, data) {
  if (!k) return
  try { globalThis.localStorage?.setItem(draftStorageKey(k), JSON.stringify(data)) } catch { /* ignore quota */ }
}
function clearLocalDraft(k) {
  if (!k) return
  try { globalThis.localStorage?.removeItem(draftStorageKey(k)) } catch { /* ignore */ }
}
export default function ChecklistAdmin({ templates, reload }) {
  const [key, setKey] = useState(''), [state, setState] = useState(null), [items, setItems] = useState([])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState(''), [note, setNote] = useState('')
  const [localRecovery, setLocalRecovery] = useState(null)
  const [preview, setPreview] = useState(null), [oldVersion, setOldVersion] = useState(null), [revisions, setRevisions] = useState(null), [type, setType] = useState('completion')
  const [newSection, setNewSection] = useState('')
  const [sectionTypes, setSectionTypes] = useState(new Map())
  const focusQuestion = useRef(null)
  const active = useRef(true), flight = useRef(false), generation = useRef(0)
  useEffect(() => { active.current = true; return () => { active.current = false; generation.current++ } }, [])
  const operational = allowsOperationalFollowups(key)
  const pm = key === 'weekly_pm'
  const presets = pm ? { ...questionPresets, passfail: pmChoices.passfail, completion: pmChoices.completion } : questionPresets
  const saved = state?.draft?.editing ? state.draft.definition : state?.published.definition
  const dirty = !!state && JSON.stringify(items) !== JSON.stringify(saved)
  const sections = [...new Set(items.map(i => i.section))]
  useEffect(() => {
    const warn = event => { if (dirty) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  useEffect(() => {
    if (!key || !state) return
    if (dirty) writeLocalDraft(key, { items, note, savedAt: new Date().toISOString() })
  }, [key, state, dirty, items, note])
  const errorItemId = error ? items.find(i => error.includes(i.id))?.id || null : null
  const accept = (value, templateKey = key, keepLocal = false) => {
    setState(value)
    setItems(structuredClone(value.draft?.editing ? value.draft.definition : value.published.definition))
    setPreview(null); setOldVersion(null); setRevisions(null)
    if (!keepLocal) { clearLocalDraft(templateKey); setLocalRecovery(null) }
    else setLocalRecovery(readLocalDraft(templateKey))
  }
  async function run(action) {
    if (flight.current) return
    flight.current = true; setBusy(true); setError(''); setNotice('')
    const request = ++generation.current
    try { await withUpdateWork(() => action(() => active.current && request === generation.current)) }
    catch (e) { if (active.current && request === generation.current) { setError(e.message || 'Unable to update template.'); setPreview(null) } }
    finally { flight.current = false; if (active.current) setBusy(false) }
  }
  const change = (index, patch) => { setPreview(null); setItems(old => old.map((i, n) => n === index ? { ...i, ...patch } : i)) }
  const select = next => {
    if (dirty && !window.confirm('Discard unsaved template edits? Saved drafts remain available.')) return
    run(async current => { const value = await templateEditorAction(supabase, 'read', next); if (current()) { setKey(next); setSectionTypes(new Map()); accept(value, next, true); setNote('') } })
  }
  const move = (index, direction) => {
    setPreview(null); setItems(old => moveChecklistQuestion(old, index, direction))
  }
  function addQuestion(section, questionType, index) {
    const question = newChecklistQuestion(questionType, section, undefined, presets)
    focusQuestion.current = question.id
    setPreview(null)
    setItems(old => [...old.slice(0, index), question, ...old.slice(index)])
  }
  const addFollowup = (parent, index) => {
    const trigger = parent.failure_values.find(value => parent.options.includes(value)) ?? parent.options[0]
    const child = { ...newChecklistQuestion('text', parent.section), text: 'New written follow-up',
      condition: { item_id: parent.id, value: trigger } }
    setPreview(null); setItems(old => [...old.slice(0, index + 1), child, ...old.slice(index + 1)])
  }
  const remove = item => {
    const reason = questionRemovalReason(key, item, items, state?.published.definition)
    if (reason) { setError(reason); return }
    const ids = checklistRemovalIds(key, item, items)
    const followups = items.filter(child => child.id !== item.id && ids.has(child.id))
    const cascade = followups.length ? `\n\nAlso remove these follow-ups:\n${followups.map(child => child.text).join('\n')}` : ''
    if (!window.confirm(`Remove this question from the unpublished template draft?\n\n${item.text}${cascade}\n\nSave, preview and publish to apply it only to newly started checklists. Previous versions, submissions, active checklists and evidence will remain unchanged.`)) return
    setPreview(null); setError(''); setNotice('Question removed from unsaved template edits. Save the unpublished draft, then preview before publishing.')
    setItems(old => old.filter(i => !ids.has(i.id)))
  }
  return <section className="space-y-4 border rounded-xl p-4" aria-label="Super Admin checklist editor">
    <h2 className="font-brand font-bold text-xl">Super Admin: checklist templates</h2>
    <p>Saved drafts are unpublished. Publishing affects only newly started checklists. Existing submissions and in-progress snapshots are preserved.</p>
    <div className="flex flex-wrap gap-2">{templates.map(t => <button disabled={busy} key={t.key} className={control} onClick={() => select(t.key)}>{t.name}</button>)}</div>
    {error && <p role="alert" className="text-red-700 dark:text-red-300">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {localRecovery && <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500 bg-amber-50 p-3 text-sm dark:bg-amber-950/40">
      <span>Unsaved local template edits were recovered from this browser ({localRecovery.items.length} questions).</span>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={control} onClick={() => { setItems(localRecovery.items); if (localRecovery.note) setNote(localRecovery.note); setLocalRecovery(null); setNotice('Restored unsaved local edits. Save Draft to persist to TM Ops.') }}>Restore unsaved edits</button>
        <button type="button" className={control} onClick={() => { clearLocalDraft(key); setLocalRecovery(null) }}>Discard local backup</button>
      </div>
    </div>}
    {state && <>
      <h3 className="font-bold">{state.published.name} · published v{state.published.version} · draft revision {state.draft?.revision ?? 0}</h3>
      <p className="text-sm">Keep sections grouped and follow-ups after their parent. N/A explanations are optional. Configured photos and signatures still apply. {operational ? 'Add a written follow-up from a choice question, then select its triggering response. Removing a parent also removes its follow-ups.' : key === 'monthly_site_assessment'
        ? 'Removing a parent question also removes its listed follow-ups. Review the list before confirming.'
        : 'Management Audit conditional rules are protected.'} Required-signature and system-dependent questions cannot be removed.</p>
      <p className="text-sm">Maximum required evidence: {Number.isFinite(photoBudget(items)) ? `${photoBudget(items)}/180` : 'Invalid photo count; enter 0–10'}. The 200-upload limit reserves space for retries and corrections.</p>
      <fieldset disabled={busy} className="space-y-4">
        {items.map((item, index) => { const removalReason = questionRemovalReason(key, item, items, state.published.definition)
          const parent = item.condition && items.find(question => question.id === item.condition.item_id)
          return <div key={item.id} className="space-y-2">
          <div className="border rounded p-3 space-y-2 dark:border-tm-dark-border">
          {(index === 0 || items[index - 1].section !== item.section) && <div className="space-y-2"><label className="block font-semibold">Section heading<input aria-label={`Section heading ${index + 1}`} className={`${control} block w-full`} maxLength={200} value={item.section} onChange={e => {
            const section = e.target.value; setPreview(null); setItems(old => old.map(i => i.section === item.section ? { ...i, section } : i))
          }} /></label><div className="flex flex-wrap gap-2">{[-1,1].map(direction => <button key={direction} className={control} disabled={moveChecklistSection(items, item.section, direction) === items} onClick={() => { setPreview(null); setItems(old => moveChecklistSection(old,item.section,direction)) }}>Move section {direction < 0 ? 'up' : 'down'}</button>)}</div></div>}
          <label className="block">Question {index + 1}<textarea aria-label={`Question ${index + 1}`} ref={node => {
            if (node && focusQuestion.current === item.id) {
              focusQuestion.current = null
              node.focus()
              node.select()
              node.scrollIntoView({ block: 'center' })
            }
          }} maxLength={2000} className={`${control} block w-full`} value={item.text} onChange={e => change(index, { text: e.target.value })} /></label>
          <label className="block">Instructions<textarea aria-label={`Instructions ${index + 1}`} maxLength={2000} className={`${control} block w-full`} value={item.instruction || ''} onChange={e => change(index, { instruction: e.target.value })} /></label>
          {pm && item.type !== 'text' && !item.completion_id && <div className="space-y-1">
            <label className="block font-semibold">Answer type
              <select aria-label={`Answer type for Question ${index + 1}`} className={`${control} block max-w-full font-normal`}
                value={Object.keys(pmChoices).find(k => pmChoices[k].type === item.type && pmChoices[k].failure_values[0] === item.failure_values[0]) ?? 'original'}
                onChange={event => {
                  const choice = event.target.value
                  setPreview(null)
                  setItems(previous => changePmAnswer(previous, index, choice))
                }}>
                <option disabled hidden value="original">{item.options.join(' / ')}</option>
                {Object.entries(pmChoices).map(([id, preset]) => <option key={id} value={id}>
                  {preset.options.join(' / ')}{preset.type === 'yesno' && ` (${preset.failure_values[0]} is a problem)`}
                </option>)}
              </select>
            </label>
            {item.type === 'passfail' && <p className="text-sm">Selecting {item.failure_values[0]} sends a repair request to Maintenance on submission.</p>}
          </div>}
          <div className="flex flex-wrap items-center gap-3">
            <label><input aria-label={`Critical ${index + 1}`} type="checkbox" checked={item.critical} onChange={e => change(index, { critical: e.target.checked })} /> Critical</label>
            {item.type !== 'text' && <label><input aria-label={`Allow N/A ${index + 1}`} type="checkbox" checked={item.na_allowed === true} onChange={e => change(index, { na_allowed: e.target.checked })} /> Allow N/A</label>}
            <label>Required photos (0–10)<input aria-label={`Required photos ${index + 1}`} className={`${control} w-20 ml-2`} type="number" min="0" max="10" step="1" value={item.photo_min_count ?? (item.photo_required ? 1 : 0)} onChange={e => { const count = Number(e.target.value); change(index, { photo_min_count: count, photo_required: count > 0 }) }} /></label>
            <button className={control} aria-label={`Move question ${index + 1} up`} disabled={moveChecklistQuestion(items, index, -1) === items} onClick={() => move(index, -1)}>Move up</button>
            <button className={control} aria-label={`Move question ${index + 1} down`} disabled={moveChecklistQuestion(items, index, 1) === items} onClick={() => move(index, 1)}>Move down</button>
            <button className={`${control} text-red-700 dark:text-red-300`} aria-label={`Remove question ${index + 1}`} aria-describedby={removalReason ? `removal-${item.id}` : undefined} disabled={!!removalReason} onClick={() => remove(item)}>Remove Question</button>
          </div>
          {operational && parent && <label className="block">Trigger for Question {index + 1}
            <select aria-label={`Trigger for Question ${index + 1}`} className={`${control} ml-2`} value={item.condition.value}
              onChange={e => change(index, { condition: { ...item.condition, value: e.target.value } })}>
              {parent.options.map(value => <option key={value}>{value}</option>)}
            </select>
          </label>}
          {operational && !item.condition && item.options.length > 0 && <button className={control}
            aria-label={`Add written follow-up to Question ${index + 1}`} onClick={() => addFollowup(item, index)}>Add written follow-up to Question {index + 1}</button>}
          {!operational && item.type !== 'text' && <div className="flex flex-wrap gap-3 rounded border p-2 text-sm">
            <span className="w-full font-semibold">Evidence requirements by response</span>
            {[...item.options, ...(item.na_allowed ? ['N/A'] : [])].map(resp => <label key={resp} className="grid gap-1">
              <span>When {resp}</span>
              <select aria-label={`Evidence when ${resp} ${index + 1}`} className={control}
                value={item.response_evidence?.[resp] || ''}
                onChange={e => {
                  const next = { ...(item.response_evidence || {}) }
                  if (e.target.value) next[resp] = e.target.value
                  else delete next[resp]
                  change(index, { response_evidence: Object.keys(next).length ? next : undefined })
                }}>
                {RESPONSE_EVIDENCE_OPTIONS.map(([val, label]) => <option key={val} value={val}>{label}</option>)}
              </select>
            </label>)}
          </div>}
          {errorItemId === item.id && <p role="alert" className="rounded border border-red-500 bg-red-50 p-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{error}</p>}
          {removalReason && <p id={`removal-${item.id}`} className="text-sm text-slate-600 dark:text-tm-dark-muted">{removalReason}</p>}
          <p className="text-sm">{item.type === 'text' ? 'Written response' : item.options.join(' / ')}{item.na_allowed && ' / N/A'}{key !== 'weekly_pm' && item.signature_required && ' · Required signature'}{item.photo_on_failure && ' · At least one photo on failure (preserved)'}</p>
          </div>
          {items[index + 1]?.section !== item.section && <div className="flex flex-wrap items-end gap-3 rounded-lg bg-slate-100 p-3 dark:bg-tm-dark-surface">
            <label className="grid gap-1 text-sm font-semibold">Question type
              <select className={control} aria-label={`Question type for ${item.section}`}
                value={sectionTypes.get(item.section) || 'completion'}
                onChange={e => setSectionTypes(new Map(sectionTypes).set(item.section, e.target.value))}>
                {Object.entries(presets).map(([key, preset]) =>
                  <option key={key} value={key}>{preset.options.join(' / ') || 'Written response'}</option>)}
              </select>
            </label>
            <button type="button" className="min-h-11 rounded-lg bg-tm-navy px-4 font-semibold text-white"
              aria-label={`Add question to ${item.section}`} disabled={!item.section.trim()}
              onClick={() => addQuestion(item.section, sectionTypes.get(item.section) || 'completion', index + 1)}>
              + Add Question
            </button>
          </div>}
        </div>})}
        <div className="flex flex-wrap gap-2"><label>New question type <select aria-label="New question type" className={control} value={type} onChange={e => setType(e.target.value)}>{Object.keys(presets).map(t => <option key={t} value={t}>{pm ? presets[t].options.join(' / ') || 'Written response' : t}</option>)}</select></label><label>Add to section <select aria-label="Add to section" className={control} value={sections.includes(newSection) ? newSection : sections.at(-1) || ''} onChange={e => setNewSection(e.target.value)}>{sections.map(s => <option key={s}>{s}</option>)}</select></label><button className={control} onClick={() => {
          const section = sections.includes(newSection) ? newSection : items.at(-1)?.section || 'New section'
          addQuestion(section, type, items.findLastIndex(item => item.section === section) + 1)
        }}>Add question</button></div>
        <label className="block">Revision / publication note<textarea aria-label="Revision / publication note" maxLength={2000} className={`${control} w-full block`} value={note} onChange={e => setNote(e.target.value)} /></label>
        <div className="flex flex-wrap gap-2">
          <button className={control} disabled={!dirty || photoBudget(items) > 180} onClick={() => run(async current => {
            const value = await templateEditorAction(supabase, 'save', key, state, { p_definition: items, p_note: note }); if (current()) { accept(value); setNotice('Unpublished draft saved.') }
          })}>Save unpublished draft</button>
          <button className={control} disabled={dirty || !state.draft?.editing} onClick={() => run(async current => { const value = await templateEditorAction(supabase, 'preview', key, state); if (current()) setPreview(value) })}>Preview complete checklist</button>
          <button className={`${control} font-bold`} disabled={!preview || dirty || !note.trim()} onClick={() => {
            if (!window.confirm('Publish this new template version? Only newly started checklists will use it. Existing drafts and submissions retain their original snapshots.')) return
            run(async current => { const value = await templateEditorAction(supabase, 'publish', key, state, { p_note: note }); if (current()) { accept(value); setNotice(`Published version ${value.published.version}.`); await reload() } })
          }}>Publish new version</button>
          <button className={control} onClick={() => select(key)}>Reload saved template</button>
        </div>
        {dirty && <p role="status">Unsaved template changes. Save before previewing or publishing.</p>}
      </fieldset>
      {preview && <ChecklistTemplatePreview templateKey={key} name={preview.name} definition={preview.definition} />}
      <details><summary className="cursor-pointer font-semibold">Published versions</summary><ul>{state.versions.map(version => <li key={version.version} className="border-b py-2 space-x-2">v{version.version} · {version.published_at} · {version.note}
        <button disabled={busy} className={control} onClick={() => run(async current => { const value = await templateEditorAction(supabase, 'version', key, null, { p_restore_version: version.version }); if (current()) setOldVersion(value) })}>Review version {version.version}</button>
        <button disabled={busy} className={control} onClick={() => {
          if (!window.confirm(`Copy version ${version.version} into an unpublished draft? This replaces the shared draft, not submissions or the published version.`)) return
          run(async current => { const value = await templateEditorAction(supabase, 'restore', key, state, { p_restore_version: version.version, p_note: `Restore from version ${version.version}` }); if (current()) { accept(value); setNote(`Restore from version ${version.version}`); setNotice('Prior version copied into a draft. Preview and publish to activate it as a new version.') } })
        }}>Restore version {version.version} to draft</button>
      </li>)}</ul></details>
      {oldVersion && <ChecklistTemplatePreview name={`${oldVersion.name} · version ${oldVersion.version}`} definition={oldVersion.definition} label="Previous template version preview" />}
      <details><summary className="cursor-pointer font-semibold">Draft revision history</summary><button className={control} disabled={busy} onClick={() => run(async current => { const value = await templateEditorAction(supabase, 'revisions', key); if (current()) setRevisions(value.revisions) })}>Load revision history</button>
        {revisions?.map(revision => <details key={revision.revision} className="p-2 border-b"><summary>Revision {revision.revision} · {revision.action} · {revision.recorded_at} · {revision.note}</summary><ChecklistTemplatePreview name={`${state.published.name} · revision ${revision.revision}`} definition={revision.definition} /></details>)}
      </details>
    </>}
    {busy && <p role="status">Working…</p>}
  </section>
}
