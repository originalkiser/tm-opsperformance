import { useState } from 'react'
import { evidenceLabels } from './AreaComplianceEvidence'
import { control, frequencies, writeCompliance } from './areaManagerCompliance'

export default function AreaComplianceAdministration({ directory, refresh }) {
  const [account, setAccount] = useState('')
  const [market, setMarket] = useState('')
  const [cadence, setCadence] = useState('daily')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  async function save(payload, message) {
    setError('')
    setNotice('')
    setBusy(true)
    try {
      await writeCompliance(payload)
      setNotice(message)
      refresh()
    } catch (failure) { setError(failure.message) } finally { setBusy(false) }
  }

  const versions = directory.versions.filter(version => version.cadence === cadence)
  return <div data-update-safe-view={!busy || undefined} data-update-watch className="space-y-4">
    {error && <p role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <section className="space-y-2">
      <h2 className="font-bold">Market assignments</h2>
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">Assignment account
          <select className={control} value={account} onChange={event => setAccount(event.target.value)}>
            <option value="">Select an account</option>
            {directory.accounts.map(user => <option key={user.id} value={user.id}>{user.name} · {user.email}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">Assignment market
          <select className={control} value={market} onChange={event => setMarket(event.target.value)}>
            <option value="">Select a market</option>
            {directory.markets.map(value => <option key={value}>{value}</option>)}
          </select>
        </label>
        <button className={control} disabled={busy || !account || !market ||
          directory.assignments.some(row => row.account_id === account && row.market === market && !row.ends_before)}
          onClick={() => save({ mode: 'assign', account, market }, 'Market assignment saved.')}>Assign market</button>
      </div>
      <ul>{directory.assignments.filter(row => !row.ends_before).map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 border-b py-2">
        <span>{row.name} · {row.market} · Since {row.starts_on}</span>
        <button className={control} disabled={busy} onClick={() => {
          if (window.confirm(`End ${row.name}'s assignment for ${row.market}?`)) {
            save({ mode: 'end_assignment', assignment: row.id }, 'Market assignment ended.')
          }
        }}>End assignment</button>
      </li>)}</ul>
    </section>
    <section className="space-y-2">
      <h2 className="font-bold">Questions and deadlines</h2>
      <label className="flex flex-col gap-1">Template frequency
        <select className={control + ' w-full max-w-xs'} value={cadence} onChange={event => setCadence(event.target.value)}>
          {Object.entries(frequencies).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <TemplateEditor key={versions[0]?.id} current={versions[0]} cadence={cadence} busy={busy} save={save} />
      <details>
        <summary className="cursor-pointer font-semibold">Template version history</summary>
        {versions.map(version => <details key={version.id} className="border-t p-2">
          <summary className="cursor-pointer">Effective {version.effective_on} · {version.questions.length} questions</summary>
          <p>Deadline on day {version.deadline_day} at {version.deadline_time}</p>
          <ol className="list-decimal pl-5">{version.questions.map(question => <li key={question.id}>{question.text}</li>)}</ol>
        </details>)}
      </details>
    </section>
  </div>
}

function TemplateEditor({ current, cadence, busy, save }) {
  const eveningDefault = cadence === 'daily' && (!current || current.effective_on <= '2026-12-21')
  const [questions, setQuestions] = useState(() => (current?.questions || []).map(question =>
    eveningDefault ? { ...question, schedule: 'period' } : question))
  const [date, setDate] = useState('')
  const [day, setDay] = useState(() => current?.deadline_day || 1)
  const [time, setTime] = useState(() => eveningDefault ? '18:00:00' : current?.deadline_time || '23:59:59')
  const lastDay = { daily: 1, weekly: 7, monthly: 31 }[cadence]
  const schedules = { period: 'Checklist deadline', ...(cadence === 'daily' ? { morning: 'Before 10 AM at all enabled sites' } : {}),
    ...(cadence === 'weekly' ? { sunday_monday: 'Sunday or Monday', tuesday: 'Tuesday' } : {}) }
  const sources = { daily: ['', 'shifts', 'entries', 'performance', 'prior_performance'], weekly: ['', 'admin', 'pm', 'performance'], monthly: ['', 'performance'] }[cadence]
  function update(id, key, value) {
    setQuestions(previous => previous.map(question => question.id === id ? { ...question, [key]: value } : question))
  }
  return <form className="space-y-2" onSubmit={event => {
    event.preventDefault()
    save({ mode: 'publish', cadence, date, deadline_day: day, deadline_time: time, questions }, 'Checklist version published.')
  }}>
    <p className="text-sm">New versions take effect at a future period start. Weekly periods start on Sunday. Monthly periods start on the first. Deadlines use the market time zone. A monthly day beyond month end uses the last day.</p>
    <div className="flex flex-wrap gap-3">
      <label className="flex flex-col gap-1">Effective period start
        <input className={control} required type="date" value={date} onChange={event => setDate(event.target.value)} />
      </label>
      <label className="flex flex-col gap-1">Deadline day of period
        <input className={control} required type="number" min="1" max={lastDay} value={day} onChange={event => setDay(event.target.value)} />
      </label>
      <label className="flex flex-col gap-1">Deadline local time
        <input className={control} required type="time" step="1" value={time} onChange={event => setTime(event.target.value)} />
      </label>
    </div>
    <ol className="space-y-2">
      {questions.map((question, index) => <li key={question.id} className="space-y-2 rounded border p-2">
        <label className="flex flex-col gap-1">Question {index + 1}
          <textarea className={control} required maxLength={1000} value={question.text} onChange={event => update(question.id, 'text', event.target.value)} />
        </label>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">Supporting data
            <select className={control} value={question.evidence} onChange={event => update(question.id, 'evidence', event.target.value)}>
              {sources.map(id => <option key={id} value={id}>{evidenceLabels[id]}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1">Responsibility deadline
            <select className={control} value={question.schedule || 'period'} onChange={event => update(question.id, 'schedule', event.target.value)}>
              {Object.entries(schedules).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <button type="button" className={control} onClick={() => setQuestions(previous => previous.filter(item => item.id !== question.id))}>Remove question</button>
        </div>
      </li>)}
    </ol>
    <div className="flex flex-wrap gap-2">
      <button type="button" className={control} disabled={questions.length >= 50} onClick={() => {
        setQuestions(previous => [...previous, { id: Math.max(0, ...previous.map(question => question.id)) + 1, text: '', evidence: '' }])
      }}>Add question</button>
      <button className={control} disabled={busy || !questions.length}>Publish version</button>
    </div>
  </form>
}
