import { useEffect, useState } from 'react'
import NavBar from '../components/NavBar'
import { useDisplayAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'

const pageSize = 50

function ReviewHistory({ locationId }) {
  const [cursors, setCursors] = useState([null])
  const [result, setResult] = useState(null)
  const [error, setError] = useState(false)
  const cursor = cursors.at(-1)

  useEffect(() => {
    let active = true
    setResult(null)
    setError(false)
    supabase.rpc('customer_review_history', {
      p_location: locationId, p_before_date: cursor?.review_date, p_before_id: cursor?.id,
    }).then(({ data, error }) => {
      if (!active) return
      if (error) setError(true)
      else setResult(data)
    }).catch(() => { if (active) setError(true) })
    return () => { active = false }
  }, [locationId, cursor])

  if (error) return <p role="alert">Customer reviews could not be loaded.</p>
  if (!result) return <p role="status">Loading customer reviews…</p>
  const rows = result.rows.slice(0, pageSize)
  return <>
    <dl className="flex flex-wrap gap-6 text-sm">
      <div><dt className="font-semibold">Review feed last detected update</dt>
        <dd>{result.detected_at ? new Date(result.detected_at).toLocaleString() : 'Awaiting first import'}</dd></div>
      <div><dt className="font-semibold">Latest available review date</dt><dd>{result.latest_review_date || 'Unavailable'}</dd></div>
    </dl>
    <p className="text-sm">Individual reviews are available for 90 days. Historical ratings and counts remain in reporting snapshots.</p>
    {rows.length ? <ul className="space-y-3">
      {rows.map(row => <li key={row.id} className="rounded-xl border p-3 dark:border-tm-dark-border">
        <p className="font-semibold">{row.rating} / 5 · {row.source}</p>
        <p className="text-sm">{row.review_date}{row.reviewer ? ' · ' + row.reviewer : ''}</p>
        {row.message && <p className="mt-2 whitespace-pre-wrap break-words">{row.message}</p>}
        {row.public_response && <p className="mt-2 whitespace-pre-wrap break-words"><strong>Public response</strong><br />{row.public_response}</p>}
      </li>)}
    </ul> : <p>No retained reviews for this location.</p>}
    {(cursors.length > 1 || result.rows.length > pageSize) && <div className="flex gap-4">
      <button type="button" className="min-h-11 underline disabled:opacity-50" disabled={cursors.length===1}
        onClick={() => setCursors(previous => previous.slice(0, -1))}>Previous</button>
      <button type="button" className="min-h-11 underline disabled:opacity-50" disabled={result.rows.length<=pageSize}
        onClick={() => setCursors(previous => [...previous, rows.at(-1)])}>Next</button>
    </div>}
  </>
}

export default function CustomerReviews() {
  const { locations = [], profile } = useDisplayAuth()
  const [selected, setSelected] = useState('')
  const location = locations.find(site => site.id === selected) || locations[0]
  const allowed = profile?.is_active === true && !profile.deleted_at && ['admin', 'store'].includes(profile.role)
  return <div className="min-h-screen bg-tm-cream dark:bg-tm-dark-bg">
    <NavBar />
    <main className="mx-auto max-w-5xl space-y-4 p-4">
      <h1 className="text-2xl font-bold">Customer Reviews</h1>
      {allowed && location ? <>
        {locations.length > 1 && <label className="flex flex-wrap items-center gap-2 text-sm font-semibold">Location
          <select className="min-h-11 rounded border bg-transparent px-2" value={location.id}
            onChange={event => setSelected(event.target.value)}>
            {locations.map(site => <option key={site.id} value={site.id}>{site.name}</option>)}
          </select>
        </label>}
        <ReviewHistory key={location.id} locationId={location.id} />
      </> : <p>No authorized reporting location is available.</p>}
    </main>
  </div>
}
