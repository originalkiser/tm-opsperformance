import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { fetchCustomerReviews } from '../utils/customerReviewHistory'

export default function CustomerReviewList({ filters, summary = false, children }) {
  const [cursors, setCursors] = useState([null])
  const [result, setResult] = useState(null)
  const [error, setError] = useState(false)
  const cursor = cursors.at(-1)

  useEffect(() => {
    let active = true
    setError(false)
    fetchCustomerReviews(supabase, filters, { cursor, summary: summary && !cursor }).then(data => {
      if (active) setResult(previous => ({ ...data, summary: data.summary ?? previous?.summary, cursor }))
    }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [filters, cursor, summary])

  if (error) return <p role="alert">Customer reviews could not be loaded.</p>
  if (!result || result.cursor !== cursor) return <p role="status">Loading customer reviews…</p>
  return <>
    {children?.(result)}
    {result.rows.length ? <ul className="space-y-3">
      {result.rows.map(row => <li key={row.id} className="rounded-xl border p-3 dark:border-tm-dark-border">
        <p className="font-semibold">{row.rating} / 5 · {row.source}</p>
        <p className="text-sm">{row.site_name} · {row.review_date}{row.reviewer ? ' · ' + row.reviewer : ''}</p>
        {row.message && <p className="mt-2 whitespace-pre-wrap break-words">{row.message}</p>}
        {row.public_response && <p className="mt-2 whitespace-pre-wrap break-words"><strong>Public response</strong><br />{row.public_response}</p>}
      </li>)}
    </ul> : <p>No retained reviews match these filters.</p>}
    {(cursors.length > 1 || result.more) && <div className="flex gap-4">
      <button type="button" className="min-h-11 underline disabled:opacity-50" disabled={cursors.length === 1}
        onClick={() => setCursors(previous => previous.slice(0, -1))}>Previous</button>
      <button type="button" className="min-h-11 underline disabled:opacity-50" disabled={!result.more}
        onClick={() => setCursors(previous => [...previous, result.rows.at(-1)])}>Next</button>
    </div>}
  </>
}
