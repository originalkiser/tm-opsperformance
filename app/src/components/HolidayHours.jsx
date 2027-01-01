import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { dailyDueLabel, delayedOpeningDue } from '../utils/checklistDeadlines.js'
import { getEffectiveSchedule, scheduleOn } from '../utils/operatingHours.js'

const control = 'block w-full min-h-11 rounded-lg border bg-white p-2 dark:bg-tm-dark-surface'
const action = 'min-h-11 rounded-lg bg-tm-blue px-4 font-semibold text-white disabled:opacity-50'
const localDate = () => new Intl.DateTimeFormat('sv-SE').format(new Date())
const kinds = { closed: 'Closed all day', early: 'Early closing', late: 'Delayed opening', both: 'Delayed opening and early closing' }

export default function HolidayHours({ locations, initialSite }) {
  const sites = locations.filter(site => !site.exclude_from_reporting)
  const markets = [...new Set(sites.map(site => site.market).filter(Boolean))].sort()
  const [day, setDay] = useState(localDate)
  const [scope, setScope] = useState(initialSite ? 'site' : '')
  const [target, setTarget] = useState(initialSite || '')
  const [kind, setKind] = useState('closed')
  const [opens, setOpens] = useState(''), [closes, setCloses] = useState('')
  const [reason, setReason] = useState('')
  const [calendar, setCalendar] = useState(null)
  const [revision, refresh] = useState(0)
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let current = true
    setCalendar(null)
    setFailed(false)
    if (!day) return
    Promise.all([
      supabase.rpc('holiday_hours', { p_day: day }),
      supabase.from('app_settings').select('value').eq('key', 'operating_hours').single(),
    ]).then(([rows, hours]) => {
      if (!current) return
      if (rows.error || hours.error || !Array.isArray(rows.data)) throw Error()
      setCalendar({ day, rows: rows.data, settings: hours.data.value })
    }).catch(() => { if (current) setFailed(true) })
    return () => { current = false }
  }, [day, revision])

  const ready = calendar && calendar.day === day
  const rows = ready ? calendar.rows : []
  const name = id => id === null ? 'Entire network' : locations.find(site => site.id === id)?.name || 'Historical location'
  const chosen = sites.filter(site => scope === 'network' || (target && (
    scope === 'market' ? site.market === target : scope === 'site' && site.id === target)))
  const late = kind === 'late' || kind === 'both'
  const early = kind === 'early' || kind === 'both'
  const preview = ready ? chosen.map(site => {
    const hours = getEffectiveSchedule(calendar.settings, site)
    const normal = scheduleOn({ monSat: hours.monSat, sun: hours.sun }, day)
    const open = late ? opens : normal.open, close = early ? closes : normal.close
    const conflict = rows.some(row => row.location_id === null || row.location_id === site.id)
    const invalid = kind !== 'closed' && (!open || !close || open >= close ||
      (late && open <= normal.open) || (early && close >= normal.close))
    return { site, normal, open, close, conflict, invalid }
  }) : []
  const valid = preview.length > 0 && reason.trim() && preview.every(row => !row.conflict && !row.invalid)

  async function change(row) {
    if (busy || !ready || (!row && !valid)) return
    const label = row ? 'Remove the exception for ' + name(row.location_id)
      : kinds[kind] + (late ? ' · open ' + opens : '') + (early ? ' · close ' + closes : '') +
        ' · ' + (scope === 'network' ? 'Entire network' : scope === 'market' ? target : name(target)) + ' (' + chosen.length + ' sites)'
    if (!window.confirm(label + ' on ' + day + '?')) return
    setBusy(true)
    setMessage('')
    try {
      const result = row ? await supabase.rpc('remove_holiday_hours', {
        p_day: day, p_site: row.location_id, p_closed: row.closed, p_recorded: row.recorded_at,
      }) : await supabase.rpc('save_holiday_hours', {
        p_day: day, p_sites: chosen.map(site => site.id), p_network: scope === 'network',
        p_closed: kind === 'closed', p_open: late ? opens : null, p_close: early ? closes : null, p_reason: reason.trim(),
      })
      if (result.error || result.data !== true) throw Error()
      setMessage((row ? 'Removed' : 'Saved') + ' for ' + day + '.')
      if (!row) { setReason(''); setOpens(''); setCloses('') }
    } catch {
      setMessage('Could not confirm the change. Check the refreshed calendar before retrying.')
    } finally {
      setCalendar(null)
      refresh(n => n + 1)
      setBusy(false)
    }
  }

  return <section className="space-y-4" data-update-block={busy || !!reason || !!opens || !!closes || undefined}>
    <p>Use each location’s local time. Regular hours and published shifts stay unchanged. Review scheduled employees separately.</p>
    <label className="block max-w-xs">Business date<input type="date" className={control} disabled={busy} value={day}
      onChange={e => { setDay(e.target.value); setMessage('') }} /></label>
    {message && <p role="status">{message}</p>}
    {failed ? <p role="alert">Calendar unavailable. <button className="underline" onClick={() => refresh(n => n + 1)}>Retry</button></p>
      : !ready ? <p>{day ? 'Loading calendar…' : 'Choose a date.'}</p> : <>
      <h3 className="font-bold">Saved for {day}</h3>
      {!rows.length && <p>No exceptions for this date.</p>}
      {rows.map(row => <div className="flex flex-wrap items-center justify-between gap-2 border-b py-1" key={row.location_id || 'network'}>
        <span>{name(row.location_id)} · {row.closed ? 'Closed' : row.opens + '–' + row.closes} · {row.reason}</span>
        <button className="min-h-11 underline" disabled={busy} aria-label={'Remove exception for ' + name(row.location_id)} onClick={() => change(row)}>Remove</button>
      </div>)}
      <form onSubmit={event => { event.preventDefault(); change(null) }}>
        <fieldset disabled={busy} className="space-y-4">
          <legend className="font-bold">Add an exception</legend>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label>Applies to<select className={control} value={scope} onChange={e => { setScope(e.target.value); setTarget('') }}>
              <option value="">Choose scope</option><option value="site">Location</option>
              <option value="market">Market</option><option value="network">Entire network</option>
            </select></label>
            {scope === 'site' && <label>Location<select className={control} value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">Choose location</option>{sites.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
            </select></label>}
            {scope === 'market' && <label>Market<select className={control} value={target} onChange={e => setTarget(e.target.value)}>
              <option value="">Choose market</option>{markets.map(market => <option key={market}>{market}</option>)}
            </select></label>}
            <label>Schedule<select className={control} value={kind} onChange={e => setKind(e.target.value)}>
              {Object.entries(kinds).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select></label>
            {late && <label>Opens at<input required type="time" className={control} value={opens} onChange={e => setOpens(e.target.value)} /></label>}
            {early && <label>Closes at<input required type="time" className={control} value={closes} onChange={e => setCloses(e.target.value)} /></label>}
            <label>Reason<input required maxLength={200} className={control} value={reason} onChange={e => setReason(e.target.value)} /></label>
          </div>
          {preview.length > 0 && <div className="rounded-lg border p-3">
            <h3 className="font-bold">Review {preview.length} {preview.length === 1 ? "location" : "locations"} · local time</h3>
            {preview.map(({ site, normal, open, close, conflict, invalid }) => <p key={site.id} className="py-1 text-sm">
              {site.name} · {normal.open}–{normal.close} → {conflict ? 'Remove existing exception first' : invalid ? 'Enter a shorter valid day'
                : kind === 'closed' ? 'Closed · daily checklists excused' : open + '–' + close + (close < '15:00' ? ' · Mid-Day excused' : '') +
                  (late ? ' · Opening Checklist due ' + dailyDueLabel('opening', delayedOpeningDue(open, normal.open)) : '')}
            </p>)}
          </div>}
          <p className="text-sm">Short days still require Opening and Closing. A delayed opening moves the 9:00 AM Opening Checklist deadline by the same amount. Mid-Day is excused only for a close before 3 PM. Only time inside operating hours counts toward downtime.</p>
          <button className={action} disabled={!valid}>Save special hours</button>
        </fieldset>
      </form>
    </>}
  </section>
}
