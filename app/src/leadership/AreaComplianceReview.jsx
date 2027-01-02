import { useEffect, useRef, useState } from 'react'
import ChecklistSignature from '../components/ChecklistSignature'
import { actionStatusLabels, canSubmit, isRequiredPeriod, naNeedsExplanation, timingLabels } from './areaManagerComplianceScoring'
import AreaComplianceHistory from './AreaComplianceHistory'
import AreaComplianceEvidence from './AreaComplianceEvidence'
import { control, periodFor, readCompliance, statuses, timeLabel, writeCompliance } from './areaManagerCompliance'

export default function AreaComplianceReview({ assignment, cadence, date, readOnly = true, onPending }) {
  const [data, setData] = useState(null)
  const [actions, setActions] = useState([])
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [editing, setEditing] = useState(false)
  const [resolving, setResolving] = useState(false)
  const pending = editing || resolving
  const period = periodFor(cadence, date)

  useEffect(() => {
    let active = true
    Promise.all([
      readCompliance({ mode: 'workspace', assignment: assignment.id, cadence, date: period }),
      readCompliance({ mode: 'actions', assignment: assignment.id }),
    ]).then(([workspace, correctiveActions]) => {
      if (active) { setData(workspace); setActions(correctiveActions); setError('') }
    }).catch(failure => { if (active) setError(failure.message) })
    return () => { active = false }
  }, [assignment.id, cadence, period, refresh])

  useEffect(() => {
    onPending(pending)
    if (!pending) return
    const unload = event => { event.preventDefault(); event.returnValue = '' }
    const click = event => {
      if (event.target.closest('a[href]:not([target="_blank"])') && !window.confirm('There are unsaved changes. Leave this checklist?')) {
        event.preventDefault(); event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', unload)
    document.addEventListener('click', click, true)
    return () => {
      onPending(false)
      window.removeEventListener('beforeunload', unload)
      document.removeEventListener('click', click, true)
    }
  }, [onPending, pending])

  if (error) return <p role="alert">{error} <button className="underline" onClick={() => setRefresh(value => value + 1)}>Retry</button></p>
  if (!data) return <p role="status">Loading checklist…</p>
  return <>
    <ReviewForm key={refresh} data={data} assignment={assignment} cadence={cadence} period={period}
      readOnly={readOnly} onPending={setEditing} refresh={() => setRefresh(value => value + 1)} />
    <CorrectiveActions readOnly={readOnly} disabled={editing} actions={actions} assignment={assignment}
      onPending={setResolving} onResolved={() => setRefresh(value => value + 1)} />
  </>
}

function ReviewForm({ data, assignment, cadence, period, readOnly, onPending, refresh }) {
  const [saved, setSaved] = useState(data.review)
  const [answers, setAnswers] = useState(data.review?.answers || {})
  const [changes, setChanges] = useState(0)
  const [synced, setSynced] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [signature, setSignature] = useState('')
  const [drawing, setDrawing] = useState(false)
  const [retry, setRetry] = useState(0)
  const inFlight = useRef(false)
  const mounted = useRef(true)
  const dirty = changes !== synced
  const pending = dirty || busy || drawing || !!signature
  const required = isRequiredPeriod(cadence, period, data.time_off)
  const editable = !readOnly && data.editable && !saved?.submitted_at
  const ready = canSubmit(data.questions, answers)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])

  useEffect(() => {
    onPending(pending)
    return () => onPending(false)
  }, [pending, onPending])

  async function persist(mode) {
    if (!editable || inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const row = await writeCompliance({
        mode, assignment: assignment.id, cadence, date: period, revision: saved?.revision || 0, answers,
        ...(mode === 'submit' ? { signature } : {}),
      })
      if (!mounted.current) return
      setSaved(row)
      setSynced(changes)
      if (mode === 'submit') refresh()
    } catch (failure) {
      if (mounted.current) setError(failure.message)
    } finally {
      inFlight.current = false
      if (mounted.current) setBusy(false)
    }
  }

  useEffect(() => {
    if (!editable || !dirty || busy || error) return
    const timer = setTimeout(() => persist('save'), 650)
    return () => clearTimeout(timer)
  }, [editable, dirty, changes, busy, error, retry])

  function change(id, field, value) {
    setAnswers(previous => ({ ...previous, [id]: field === 'status' && previous[id]?.status !== value
      ? { status: value, ...(value === 'action_required' ? { actions: [{}] } : {}) }
      : { ...previous[id], [field]: value } }))
    setChanges(previous => previous + 1)
    setSignature('')
  }

  async function saveSignature(blob) {
    const reader = new FileReader()
    try {
      const image = await new Promise((resolve, reject) => {
        reader.onload = () => resolve(String(reader.result).split(',')[1])
        reader.onerror = reject
        reader.readAsDataURL(blob)
      })
      setSignature(image)
      return true
    } catch {
      setError('The signature could not be saved. Draw it again.')
      return false
    }
  }

  return <section data-update-block={pending || undefined} className="space-y-3">
    {required ? <p className="text-sm">
      Period starting {period} · Due {timeLabel(data.due_at, assignment.timezone)} ({assignment.timezone})
    </p> : data.time_off ? <p role="status">{assignment.name} has PTO scheduled {cadence === 'weekly' ? 'Monday through Friday of the week starting ' : 'for '}{period}. This checklist is optional and does not affect compliance.</p>
      : <p role="status">No daily checklist is required on weekends. Optional entries for {period} do not affect compliance.</p>}
    {!editable && !saved?.submitted_at && <p>This period is read-only.</p>}
    {saved?.submitted_at && <p>
      Completed {timeLabel(saved.completed_at, assignment.timezone)} · Signed and submitted {timeLabel(saved.submitted_at, assignment.timezone)}
    </p>}
    {editable && <p role="status">{error ? 'Changes need attention.' : busy ? 'Saving…' : dirty ? 'Unsaved changes' : saved ? `Draft saved ${timeLabel(saved.updated_at, assignment.timezone)}` : 'Draft saves as you answer.'}</p>}
    {error && <div role="alert" className="space-x-2">
      <span>{error}</span>
      {dirty && <button className="underline" onClick={() => { setError(''); setRetry(value => value + 1) }}>Retry save</button>}
      <button className="underline" onClick={() => { if (!dirty || window.confirm('Discard unsaved edits and reload?')) refresh() }}>Reload saved checklist</button>
    </div>}
    <ol className="divide-y divide-slate-300">
      {data.questions.map(question => {
        const { id } = question
        const answer = answers[id] || {}
        const timing = data.timing?.[id]
        const upcoming = Date.parse(timing?.opens_at) > Date.now()
        const recorded = saved?.answers?.[id]
        return <li key={id} className="space-y-2 py-3">
          <fieldset className="space-y-2" disabled={!editable || upcoming}>
            <legend className="font-semibold">{question.text}</legend>
            {required && timing && <p className="text-sm">Review due {timeLabel(timing.due_at, assignment.timezone)}
              {upcoming && ` · Opens ${timeLabel(timing.opens_at, assignment.timezone)}. Reload after it opens.`}
              {recorded?.timing_status && ` · ${timingLabels[recorded.timing_status]}`}</p>}
            <label className="flex flex-col gap-1">Response
              <select className={control + ' w-full max-w-xs'} value={answer.status || ''} onChange={event => change(id, 'status', event.target.value)}>
                <option value="">Select a response</option>
                {Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
            {answer.status === 'na' && <label className="flex flex-col gap-1">N/A explanation ({naNeedsExplanation(question) ? 'required' : 'optional'})
              <textarea className={control} maxLength={4000} value={answer.details || ''} onChange={event => change(id, 'details', event.target.value)} />
            </label>}
            {answer.status === 'action_required' && <IssueFields answer={answer} sites={data.sites} editable={editable}
              change={issues => change(id, 'actions', issues)} />}
          </fieldset>
          {recorded?.completed_at && <p className="text-sm">Review completed {timeLabel(recorded.completed_at, assignment.timezone)}</p>}
          <AreaComplianceEvidence source={question.evidence} assignment={assignment} sites={data.sites}
            cadence={cadence} period={period} localToday={data.today} />
        </li>
      })}
    </ol>
    {editable && <section className="space-y-2 rounded border border-slate-300 p-3">
      <h2 className="font-bold">Sign and submit</h2>
      <p>Finish all responses and required details before signing. Submission locks the checklist.</p>
      {ready && !signature && <ChecklistSignature disabled={busy || dirty} label="Area Manager handwritten signature" onDirty={setDrawing} onSave={saveSignature} />}
      {signature && <button type="button" className={control} onClick={() => setSignature('')}>Clear saved signature</button>}
      <button type="button" className={control + ' bg-tm-teal font-semibold disabled:opacity-50'} disabled={!ready || !signature || dirty || busy}
        onClick={() => persist('submit')}>Submit signed checklist</button>
    </section>}
    {saved?.id && <AreaComplianceHistory assignment={assignment.id} cadence={cadence} period={period}
      timezone={assignment.timezone} questions={data.questions} revision={saved.revision} />}
  </section>
}

function IssueFields({ answer, sites, editable, change }) {
  const issues = answer.actions || []
  const update = (index, key, value) => change(issues.map((item, i) => i === index ? { ...item, [key]: value } : item))
  return <div className="space-y-2">
    {issues.map((issue, index) => <fieldset className="space-y-2 rounded border p-2" key={index}>
      <legend>Corrective action {index + 1}</legend>
      <label className="flex flex-col gap-1">Corrective action details (required)
        <textarea className={control} maxLength={4000} value={issue.details || ''} onChange={event => update(index, 'details', event.target.value)} />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col gap-1">Corrective action location
          <select className={control} value={issue.location_id || ''} onChange={event => update(index, 'location_id', event.target.value)}>
            <option value="">Select a site</option>
            {!sites.some(site => site.id === issue.location_id) && issue.location_id && <option value={issue.location_id}>Historical location</option>}
            {sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Follow-up date
          <input className={control} type="date" value={issue.follow_up_on || ''} onChange={event => update(index, 'follow_up_on', event.target.value)} />
        </label>
      </div>
      {editable && issues.length > 1 && <button type="button" className={control} onClick={() => change(issues.filter((_, i) => index !== i))}>Remove action</button>}
    </fieldset>)}
    {editable && issues.length < 20 && <button type="button" className={control} onClick={() => change([...issues, {}])}>Add corrective action</button>}
  </div>
}

function CorrectiveActions({ actions, assignment, onResolved, disabled, readOnly, onPending }) {
  const [selected, setSelected] = useState('')
  const [resolution, setResolution] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    onPending(!!selected || busy)
    return () => onPending(false)
  }, [selected, busy, onPending])
  async function resolve(event) {
    event.preventDefault()
    if (readOnly || disabled || busy || !selected || assignment.ends_before) return
    setBusy(true)
    setError('')
    try {
      await writeCompliance({ mode: 'resolve', action: selected, resolution })
      setSelected('')
      setResolution('')
      onResolved()
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }
  return <details data-update-block={!!selected || busy || undefined} className="rounded border border-slate-300 p-3">
    <summary className="cursor-pointer font-bold">Corrective actions ({actions.filter(item => !item.resolved_at).length} open)</summary>
    {!actions.length && <p>No corrective actions recorded.</p>}
    <ul>{actions.map(item => <li key={item.id} className="space-y-2 border-b py-3">
      <p><strong>{item.location}</strong> · {actionStatusLabels[item.status]} · Follow up {item.follow_up_on} · Review {item.period_start}</p>
      <p>{item.details}</p>
      {item.resolved_at && <p>{item.resolution} · {timeLabel(item.resolved_at, assignment.timezone)}</p>}
      {!readOnly && !item.resolved_at && !assignment.ends_before && !selected && <button className={control} disabled={disabled} onClick={() => { setSelected(item.id); setResolution(''); setError('') }}>Record resolution</button>}
      {!readOnly && selected === item.id && <form className="space-y-2" onSubmit={resolve}>
        <label className="flex flex-col gap-1">Resolution details
          <textarea className={control} value={resolution} required maxLength={4000} onChange={event => setResolution(event.target.value)} />
        </label>
        {error && <p role="alert">{error}</p>}
        <button className={control} disabled={disabled || busy || !resolution.trim()}>Resolve action</button>
        <button type="button" className={control} disabled={busy} onClick={() => setSelected('')}>Cancel</button>
      </form>}
    </li>)}</ul>
  </details>
}
