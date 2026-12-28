import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { withViewWrite } from '../utils/managerViewPolicy'
import { Evidence } from './MeetingSections'

export default function FlaggedPhotoQueue({ viewer }) {
  const [rows, setRows] = useState(null)
  const [revision, refresh] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [site, filter] = useState('')
  const [notice, setNotice] = useState('')
  useEffect(() => {
    let active = true
    setRows(null)
    setError('')
    supabase.rpc('outstanding_photos').then(result => {
      if (!active) return
      if (result.error) throw result.error
      setRows(result.data ?? [])
    }).catch(() => { if (active) setError('Could not load flagged photos. Refresh to try again.') })
    return () => { active = false }
  }, [viewer, revision])

  async function remove(row) {
    if (!window.confirm(`Remove the flag for ${row.location_name} · ${row.period_date} · ${row.question}? The original photo, checklist and saved meeting content will stay in place.`)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await withViewWrite(async () => {
        const result = await supabase.rpc('remove_photo_flag', {
          p_attachment: row.evidence_id, p_flagged_at: row.flagged_at,
        })
        if (result.error) throw result.error
      })
      setRows(items => items.filter(item => item.evidence_id !== row.evidence_id))
      setNotice('Flag removed for ' + row.location_name + ' · ' + row.period_date)
    } catch {
      setError('Could not remove the flag. Refresh and check your review access or whether the flag changed.')
    } finally { setBusy(false) }
  }

  const locations = new Map((rows ?? []).map(row => [row.location_id, row.location_name]))
  const visible = (rows ?? []).filter(row => !site || site === row.location_id)
  return <section data-update-block={busy || undefined} className="space-y-3">
    <h2 className="text-xl font-bold">Flagged Photos</h2>
    <p className="text-sm">Outstanding checklist photos from all dates. Removing a flag clears it from active review. Copies already included in meetings stay in place.</p>
    <div className="flex flex-wrap items-center gap-3">
      <label>Location <select className="min-h-11 rounded border px-2 dark:bg-tm-dark-card" value={site}
        onChange={e => filter(e.target.value)}>
        <option value="">All locations</option>
        {[...locations].sort((a,b) => a[1].localeCompare(b[1])).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
        {site && !locations.has(site) && <option value={site}>Selected location</option>}
      </select></label>
      <button type="button" disabled={busy} className="min-h-11 rounded border px-3"
        onClick={() => { setNotice(''); refresh(n => n+1) }}>Refresh flags</button>
      {rows && <strong>{visible.length} outstanding</strong>}
    </div>
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    {!rows && !error && <p role="status">Loading flags…</p>}
    {rows && !visible.length && <p>No outstanding photos for this selection.</p>}
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {visible.map(row => <Evidence key={row.evidence_id} row={row} viewer={viewer} busy={busy} remove={remove} />)}
    </div>
  </section>
}
