import { afterDailyDeadline, dailyDueLabel } from '../utils/checklistDeadlines.js'

export default function ChecklistDailyDue({ task, date, zone, submittedAt, openingDue }) {
  const due = dailyDueLabel(task, openingDue)
  if (!due) return null
  return <span className="block text-sm">Due by {due} site-local{task === 'opening' && openingDue && ' · Delayed opening'}
    {afterDailyDeadline(task, date, zone, submittedAt, openingDue) && <strong> · Submitted late</strong>}
  </span>
}
