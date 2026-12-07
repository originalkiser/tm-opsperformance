import { useEffect, useState } from 'react'
import { readCompliance, statuses, timeLabel } from './areaManagerCompliance'

export default function AreaComplianceHistory({ assignment, cadence, period, timezone, questions, revision }) {
  const [open, setOpen] = useState(false)
  const [result, setResult] = useState(null)
  useEffect(() => {
    if (!open) return
    let current = true
    setResult(null)
    readCompliance({ mode: 'history', assignment, cadence, date: period }).then(data => {
      if (current) setResult({ data })
    }).catch(error => { if (current) setResult({ error: error.message }) })
    return () => { current = false }
  }, [open, assignment, cadence, period, revision])
  return <details className="my-2" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer font-semibold">Submission history and audit trail</summary>
    {open && !result && <p role="status">Loading history…</p>}
    {result?.error && <p role="alert">{result.error}</p>}
    {result?.data?.signature && <details>
      <summary className="cursor-pointer">View signature</summary>
      <img className="max-w-full bg-white" src={'data:image/png;base64,' + result.data.signature} alt="Area Manager handwritten signature" />
    </details>}
    <ul>{result?.data?.history.map((entry, index) => <li className="border-b py-2" key={index}>
      <strong>{entry.event}</strong> · {entry.actor} · {timeLabel(entry.recorded_at, timezone)}
      {entry.data.revision != null && ` · Revision ${entry.data.revision}`}
      {entry.data.resolution && <p>{entry.data.resolution}</p>}
      {Object.keys(entry.data.answers || {}).length > 0 && <details>
        <summary className="cursor-pointer">Responses at this revision</summary>
        <ul className="list-disc pl-5">{questions.filter(question => entry.data.answers[question.id]).map(question => {
          const answer = entry.data.answers[question.id]
          return <li key={question.id}>{question.text} · {statuses[answer.status]}
            {answer.details && <p>{answer.details}</p>}
            {answer.actions?.map((action, idx) => <p key={idx}>{action.details} {action.follow_up_on && `· Follow up ${action.follow_up_on}`}</p>)}
          </li>
        })}</ul>
      </details>}
    </li>)}</ul>
  </details>
}
