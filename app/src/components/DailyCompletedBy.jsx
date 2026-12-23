import { requiresDailyName } from '../utils/dailyCompletedBy'

export default function DailyCompletedBy({ entry, value, onChange }) {
  const required = requiresDailyName(entry)
  return <label className="mt-4 block max-w-md text-sm font-semibold text-gray-800 dark:text-tm-dark-text">
    Completed by:
    <input type="text" aria-label="Completed by:" autoComplete="off" maxLength={120} required={required}
      value={value ?? ''} onChange={event => onChange(event.target.value)} placeholder="Full name"
      className="mt-1 block min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 font-normal focus:ring-2 focus:ring-tm-teal dark:border-tm-dark-border dark:bg-tm-dark-surface" />
    <span className="mt-1 block text-xs font-normal text-gray-600 dark:text-tm-dark-muted">
      {required ? 'Required. Enter the name of the person who completed this entry.' : 'Leave blank if the original name is unknown.'}
    </span>
  </label>
}
