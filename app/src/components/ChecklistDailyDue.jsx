import { afterDailyDeadline, dailyDueLabel } from '../utils/checklistDeadlines.js'

export default function ChecklistDailyDue({ task, date, zone, submittedAt }) {
  const due = dailyDueLabel(task)
  if (!due) return null
  return <span className="block text-sm">Due by {due} site-local
    {afterDailyDeadline(task, date, zone, submittedAt) && <strong> · Submitted late</strong>}
  </span>
}
