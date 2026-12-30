import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { downloadChecklistEvidence } from '../utils/checklistEvidence'
import { briefingBlocks, moveBriefingBlock, sectionBriefingBlocks } from './fridayBriefing.js'
import { sectionNames, sectionOrder, siteNotes, writeNote } from './meetingAgendaTools.js'

const control = 'min-h-11 rounded border px-3 text-sm disabled:opacity-40'
export function AgendaSections({ required = [], template, order, change, busy, sections, locked, names = sectionNames }) {
  const gm = Object.hasOwn(names, 'previous')
  const main = gm || Object.hasOwn(names, 'briefing')
  const shown = sectionOrder(order, names)
  const shared = names.briefing && shown.filter(key => key !== 'actions' && key !== 'cancellations')
  const missing = Object.keys(names).filter(key => !shown.includes(key))
  return <>
    {!locked && <details open={template} className="rounded-lg border p-3">
      <summary className="cursor-pointer font-bold">{main ? 'Arrange sections' : 'Arrange coaching topics'}</summary>
      {shared && <p className="my-2 text-sm">Keep at least one market section. Cancellations are for facilitators. Assigned tasks remain in My commitments.</p>}
      {!template && !names.briefing && <p className="my-2 text-sm">Removed sections can be restored until you finalize. Assigned tasks and the required interview count stay on record.</p>}
      {shown.map((key, i) => <div key={key} className="flex flex-wrap items-center gap-2 border-t py-1">
        <span className="mr-auto font-medium">{names[key]}</span>
        {[-1, 1].map(step => <button type="button" className={control} key={step}
          aria-label={'Move ' + names[key] + (step < 0 ? ' up' : ' down')}
          disabled={busy || !shown[i + step]} onClick={() => change(moveBriefingBlock(shown,i,step))}>{step < 0 ? '↑' : '↓'}</button>)}
        <button type="button" className={control} disabled={busy || required.includes(key) || (shared?.length === 1 && shared[0] === key) || (key === 'actions' && sections.hasTasks)}
          aria-label={'Remove ' + names[key]} onClick={() => change(shown.filter(k => k !== key))}>Remove</button>
      </div>)}
      {missing.map(key => <button key={key} type="button" className={control + ' m-1'} disabled={busy}
        onClick={() => change([...shown, key])}>Restore {names[key]}</button>)}
    </details>}
    {shown.map(key => sections[key] && <div className="min-w-0" key={key}>{sections[key]}</div>)}
    {gm && !shown.includes('performance') && !locked && <div hidden key="performance">{sections.performance}</div>}
    {!shown.includes(main ? 'coaching' : '4') && !locked && sections.interviews}
  </>
}

export function SiteNotes({ body, sites, change, busy, published, children }) {
  const notes = sectionBriefingBlocks(body, 'site_notes')
  if (!change && !children && !siteNotes(body).length) return null
  return <section className="grid min-w-0 gap-3 rounded-lg border bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card">
    <h3 className="font-bold">Site notes</h3>
    {change ? <>
      <p className="text-sm">{published
        ? 'Everyone in this market can read your changes once you save. Existing acknowledgments stay in place.'
        : 'Everyone in this market can read these notes after sharing.'}</p>
      {sites.map(site => {
        const note = notes.find(item => item.siteId === site.id)
        const full = !note && briefingBlocks(body).length >= 32
        return <label key={site.id} className="grid gap-1 text-sm font-semibold">{site.name}
          <textarea rows={3} maxLength={1500} className="w-full rounded border border-slate-400 bg-transparent p-2 font-normal"
            disabled={busy || full} value={note?.text ?? ''} onChange={e => change(writeNote(body, site, e.target.value))} />
          {full && (published ? 'This briefing has reached its content limit.' : 'Remove an unused content block to add another note.')}
        </label>
      })}
    </> : siteNotes(body).map(note => <div key={note.id}><h4 className="font-semibold">{note.name}</h4>
      <p className="whitespace-pre-wrap break-words">{note.text}</p></div>)}
    {children}
  </section>
}

// Keep edits separate from meeting draft autosave. Only send changed text for
// locations that belong to both the published meeting and the current market.
export function PublishedSiteNotes({ entry, sites, busy, saveSiteNotes, onState }) {
  const [saved, setSaved] = useState(entry)
  const [editing, setEditing] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const allowed = sites.filter(site => saved.site_ids?.includes(site.id) &&
    site.market === saved.market && !site.exclude_from_reporting)
  if (!saveSiteNotes || !allowed.length || saved.can_edit_site_notes !== true ||
      saved.kind !== 'friday' || saved.status !== 'published') return <SiteNotes body={saved.body} />

  function edit(body) {
    setError('')
    if (!body) {
      setEditing(null)
      onState('idle')
      return
    }
    const previous = sectionBriefingBlocks(saved.body, 'site_notes')
    const next = sectionBriefingBlocks(body, 'site_notes')
    const text = (notes, id) => notes.find(note => note.siteId === id)?.text ?? ''
    const patch = {}
    for (const { id } of allowed) {
      const value = text(next, id)
      if (value !== text(previous, id)) patch[id] = value.trim() ? value : ''
    }
    const dirty = Object.keys(patch).length > 0
    setEditing({ body, patch, dirty })
    onState(dirty ? 'dirty' : 'editing')
  }

  async function persist() {
    if (busy || saving || !editing?.dirty) return
    setSaving(true)
    setError('')
    onState('saving')
    try {
      const result = await saveSiteNotes(saved.id, saved.revision, editing.patch)
      if (result?.id !== saved.id || result.status !== 'published' || result.revision !== saved.revision + 1) throw Error()
      setSaved(result)
      edit(null)
    } catch (failure) {
      setError(failure.code === '40001'
        ? 'This briefing changed. Copy your edits, reopen the record and check the latest notes before saving again.'
        : failure.code === '42501' ? 'You no longer have access to edit these notes.'
        : failure.code === '22023' ? failure.message
        : 'Could not confirm the save. Your edits are still here. Check your connection and try again.')
      onState('dirty')
    } finally {
      setSaving(false)
    }
  }

  return <SiteNotes published body={editing?.body ?? saved.body} sites={allowed} change={editing && edit} busy={busy || saving}>
    <div className="flex flex-wrap items-center gap-2">
      {editing ? <>
        <button type="button" className={control + ' bg-tm-teal font-semibold text-tm-navy'}
          disabled={busy || saving || !editing.dirty} onClick={persist}>
          {saving ? 'Saving…' : 'Save site notes'}
        </button>
        <button type="button" className={control + ' border-slate-400'} disabled={busy || saving} onClick={() => edit(null)}>Cancel</button>
      </> : <>
        <button type="button" className={control + ' border-tm-blue font-semibold dark:border-tm-teal'} disabled={busy} onClick={() => edit(saved.body)}>Edit site notes</button>
        {saved !== entry && <span className="text-sm" role="status">Site notes saved.</span>}
      </>}
    </div>
    {error && <p className="text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}
  </SiteNotes>
}

export function Evidence({ row, viewer, include, added, busy, remove }) {
  const [photo, setPhoto] = useState(null)
  const ref = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    let url
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return
      observer.disconnect()
      downloadChecklistEvidence(supabase, { id: row.evidence_id, object_path: row.object_path }, viewer, controller.signal)
        .then(blob => {
          if (controller.signal.aborted) return
          url = URL.createObjectURL(blob)
          setPhoto({ url, blob })
        }).catch(() => { if (!controller.signal.aborted) setPhoto({ error: true }) })
    })
    observer.observe(ref.current)
    return () => { observer.disconnect(); controller.abort(); if (url) URL.revokeObjectURL(url) }
  }, [row, viewer])
  const label = row.period_date + ' · ' + row.question
  return <article ref={ref} className="grid content-start gap-2 rounded border p-2 text-sm">
    {remove && <><strong>{row.location_name} · {row.template_key}</strong>
      <p>{row.reviewer_name || 'Reviewer unavailable'} · {new Date(row.flagged_at).toLocaleString()}</p></>}
    <strong>{label}</strong>
    {photo?.url ? <img src={photo.url} alt={label} className="max-h-64 w-full object-contain" /> :
      <p>{photo?.error ? 'Photo unavailable.' : 'Loading photo…'}</p>}
    <p>{row.reason} · {row.addressed_at ? 'Addressed' : 'Outstanding'}</p>
    {row.notes && <p className="whitespace-pre-wrap break-words">Private notes · {row.notes}</p>}
    {remove ? <button type="button" className={control + ' text-red-700 dark:text-red-300'} disabled={busy}
      onClick={() => remove(row)}>Remove flag</button> :
    <button type="button" className={control} disabled={!photo?.url || busy || added}
      onClick={() => include(photo.blob, row.evidence_id, label.slice(0,500))}>{added ? 'Included' : 'Include photo in shared 1:1'}</button>}
  </article>
}

export function FlaggedPhotos({ site, start, end, viewer, include, blocks, busy }) {
  const [rows, setRows] = useState(null)
  const [retry, refresh] = useState(0)
  useEffect(() => {
    let alive = true
    setRows(null)
    supabase.rpc('gm_meeting_photos', { p_site: site, p_start: start, p_end: end })
      .then(({data,error}) => { if (alive) setRows(error ? false : (data ?? []).filter(row => !row.addressed_at)) })
      .catch(() => { if (alive) setRows(false) })
    return () => { alive = false }
  }, [site, start, end, retry])
  return <div className="space-y-2">
    <p className="text-sm">Daily flags go only to the next Market meeting. Review other outstanding photos here. Only images and captions you include below are shared.</p>
    <button type="button" className={control} onClick={() => refresh(n => n+1)}>Refresh flags</button>
    {!rows?.length ? <p role="status">{rows === false ? 'Unable to load photos.' : rows ? 'No outstanding photos for this site.' : 'Loading flags…'}</p> :
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rows.map(row =>
        <Evidence key={row.evidence_id} row={row} viewer={viewer} include={include} busy={busy}
          added={blocks.some(b => b.evidence === row.evidence_id)} />)}</div>}
    <h4 className="font-semibold">Shared with the GM</h4>
  </div>
}
