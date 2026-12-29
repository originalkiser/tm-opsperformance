import { useState } from 'react'
import { supabase } from '../lib/supabase'
import { read } from '../utils/weeklyLaborPlannerData.js'

// `onSaved` reloads the budgets. Schedule edits in progress are left alone.
export default function LaborOverage({ site, week, budget, overage, canApprove, disabled, control, button, onSaved }) {
  const saved = { hours: overage ? String(overage.hours) : '', reason: overage?.reason ?? '' }
  const [form, setForm] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const dirty = form.hours !== saved.hours || form.reason !== saved.reason
  const change = key => event => { setForm({ ...form, [key]: event.target.value }); setMessage('') }

  async function submit(hours, reason) {
    if (busy || disabled) return
    setBusy(true)
    setMessage('')
    try {
      await read(supabase.rpc('approve_weekly_labor_overage', { p_location: site.id, p_week: week, p_hours: hours, p_reason: reason.trim() }))
      setForm(hours ? { hours: String(hours), reason: reason.trim() } : { hours: '', reason: '' })
      setMessage(hours ? 'Extra hours approved.' : 'Approval removed.')
    } catch (error) {
      setMessage(error.message)
      setBusy(false)
      return
    }
    try { await onSaved() }
    catch { setMessage('Saved. Reload the page to see the new budget.') }
    setBusy(false)
  }

  if (!overage && !canApprove) return null
  return <section className="rounded-lg border p-3 text-sm space-y-2" data-update-block={busy || dirty || undefined}>
    {overage && <p><strong>{overage.hours} extra hourly hours approved</strong> · {overage.reason}{overage.by && ' · ' + overage.by}.
      {' '}Hourly budget: {budget.hourly - overage.hours} → <strong>{budget.hourly} h</strong></p>}
    {canApprove && <details>
      <summary className="cursor-pointer font-semibold">{overage ? 'Change approved hours' : 'Approve extra hourly hours'}</summary>
      <form className="mt-2 flex flex-wrap items-end gap-2" onSubmit={event => { event.preventDefault(); submit(Number(form.hours), form.reason) }}>
        <label className="grid gap-1">Extra hours this week
          <input type="number" className={control} min="0.25" max="500" step="0.25" required value={form.hours} onChange={change('hours')} disabled={busy || disabled} />
        </label>
        <label className="grid gap-1">Reason (visible to the site)
          <input className={control} maxLength={200} required placeholder="GM PTO coverage" value={form.reason} onChange={change('reason')} disabled={busy || disabled} />
        </label>
        <button className={button} disabled={busy || disabled || !dirty}>Approve extra hours</button>
        {overage && <button type="button" className={button} disabled={busy || disabled} onClick={() => {
          if (window.confirm('Remove ' + overage.hours + ' approved hours for ' + site.name + ', week of ' + week + '?')) submit(0, overage.reason)
        }}>Remove approval</button>}
      </form>
      <p className="mt-2">Raises this week’s hourly budget in the planner, payroll, new meetings and live Manager Scorecards. The budget with salary already includes 45 GM hours, so it rises only if the hourly budget passes it.</p>
    </details>}
    {message && <p role="status">{message}</p>}
  </section>
}
