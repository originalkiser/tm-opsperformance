import { useEffect, useRef, useState } from 'react'
import { membershipTiers } from '../utils/dailyLogCounts'
import { allocateSharedSales } from '../utils/sharedSales'

export default function SharedHour({ row, firstName, existing, label, interval, employees, formula, onApply, onClose }) {
  const dialog = useRef(null)
  const [second, setSecond] = useState(existing ? row.employee_name : '')
  const [assigned, setAssigned] = useState(existing ?? {})
  const [extra, setExtra] = useState(() => {
    if (!existing) return false
    const original = allocateSharedSales(row, interval, formula, existing)
    const actual = existing.total_washes - existing.member_washes + (formula === 'simple' ? 0 : original.secondSales)
    return actual > original.total / 2
  })
  useEffect(() => {
    const el = dialog.current
    el.showModal()
    return () => el.close()
  }, [])
  const options = employees.filter(e => e.name.trim().toLowerCase() !== firstName.trim().toLowerCase())
  const result = allocateSharedSales(row, interval, formula, assigned, extra)
  const valid = !!firstName.trim() && !result.error && options.some(e => e.name === second)
  return <dialog ref={dialog} onCancel={onClose} aria-label="Shared Hour" className="m-auto w-[min(94vw,30rem)] rounded-xl bg-white p-5 text-tm-navy shadow-xl backdrop:bg-black/50 dark:bg-tm-dark-card dark:text-tm-dark-text">
    <h2 className="text-lg font-bold">Shared Hour · {label}</h2>
    <p className="my-3 text-sm">Split the increase since the previous entry. Assign the second seller’s sales below. {firstName} gets the rest.</p>
    {!firstName.trim() && <p role="alert">Choose the first employee on the Daily Log before splitting.</p>}
    {existing && <p className="my-2 text-sm font-semibold">Applying will rebalance these two entries. Cancel to keep the original allocation.</p>}
    <label className="block text-sm font-semibold">Second seller
      <select className="my-2 block w-full rounded border bg-inherit p-2 dark:bg-tm-dark-surface" value={second} onChange={e => setSecond(e.target.value)}>
        <option value="">Select employee</option>
        {options.map(e => <option key={e.id} value={e.name}>{e.name}</option>)}
      </select>
    </label>
    <div className="grid grid-cols-2 gap-2 text-sm">
      {membershipTiers.map(key => {
        const available = Math.max(0, interval.change[key])
        return <label key={key} className="capitalize">{key} · {available} available
          <input className="block w-full rounded border bg-transparent p-2 disabled:opacity-50" type="number" min="0" max={available} disabled={!available}
            value={assigned[key] ?? 0} onChange={e => setAssigned({ ...assigned, [key]: e.target.value })} />
        </label>
      })}
    </div>
    {result.error ? <p role="alert" className="my-3">{result.error}</p> : <>
      {result.total % 2 === 1 && <label className="mt-3 block text-sm"><input type="checkbox" checked={extra} onChange={e => setExtra(e.target.checked)} /> Give the odd opportunity to the second seller when possible</label>}
      <div aria-live="polite" className="my-3 rounded-lg border p-3 text-sm font-semibold">
        <p>{firstName} · {result.firstSales} sales · {result.firstOpp} opportunities</p>
        <p>{second || 'Second seller'} · {result.secondSales} sales · {result.secondOpp} opportunities</p>
      </div>
      <p className="text-xs">Opportunities are estimated as evenly as possible, with at least one per sale. Two running totals will appear at this time. The last row keeps the location totals.</p>
    </>}
    <div className="mt-4 flex justify-end gap-3">
      <button type="button" onClick={onClose}>Cancel</button>
      <button type="button" disabled={!valid} onClick={() => onApply(second, result)} className="rounded-lg bg-tm-navy px-4 py-2 font-bold text-white disabled:opacity-40">Apply split</button>
    </div>
  </dialog>
}
