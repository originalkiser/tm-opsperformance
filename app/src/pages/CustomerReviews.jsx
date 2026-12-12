import { Navigate } from 'react-router-dom'
import { useMemo, useState } from 'react'
import CustomerReviewList from '../components/CustomerReviewList'
import ExportMenu from '../components/ExportMenu'
import NavBar from '../components/NavBar'
import { useDisplayAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import { customerReviewExportSpec, fetchCustomerReviewExport } from '../utils/customerReviewHistory'
import { exportCsv, exportPdf, exportXlsx } from '../utils/exportTable'

const field = 'min-h-11 rounded border bg-transparent px-2 dark:border-tm-dark-border'
const initial = { scope: '', start: '', end: '', stars: 'all', search: '', comments_only: false, sort: 'newest' }

function ReviewSummary({ detected_at, latest_review_date, summary }) {
  return <section aria-label="Review summary" className="space-y-4 rounded-xl border p-4 dark:border-tm-dark-border">
    <dl className="flex flex-wrap gap-6 text-sm">
      <div><dt className="font-semibold">Review feed last detected update</dt>
        <dd>{detected_at ? new Date(detected_at).toLocaleString() : 'Awaiting first import'}</dd></div>
      <div><dt className="font-semibold">Latest available review date</dt><dd>{latest_review_date || 'Unavailable'}</dd></div>
      <div><dt className="font-semibold">Matching reviews</dt><dd>{summary.count.toLocaleString()}</dd></div>
      <div><dt className="font-semibold">Average rating</dt><dd>{summary.average == null ? 'Unavailable' : summary.average + ' / 5'}</dd></div>
    </dl>
    <div className="grid gap-1.5 text-sm sm:max-w-md">
      {summary.distribution.map((count, index) => {
        const rating = index + 1
        return <div key={rating} className="grid grid-cols-[5rem_1fr_3rem] items-center gap-2">
          <span>{rating} {rating === 1 ? 'star' : 'stars'}</span>
          <meter className="w-full" min={0} max={Math.max(summary.count, 1)} value={count} aria-label={rating + '-star reviews'} />
          <span className="text-right">{count.toLocaleString()}</span>
        </div>
      })}
    </div>
  </section>
}

function Reviews({ locations, admin }) {
  const [draft, setDraft] = useState(initial)
  const [applied, setApplied] = useState(initial)
  const [exporting, setExporting] = useState(false)
  const [exportError, setExportError] = useState(false)
  const change = (field, value) => setDraft(previous => ({ ...previous, [field]: value }))
  const markets = [...new Set(locations.map(site => site.market).filter(Boolean))].sort()
  const assignedLocation = locations[0].id
  const filters = useMemo(() => {
    const { scope, start, end, ...criteria } = applied
    return {
      ...criteria, start: start || null, end: end || null,
      ...(!admin ? { location: assignedLocation }
        : scope.startsWith('site:') ? { location: scope.slice(5) }
          : scope.startsWith('market:') ? { market: scope.slice(7) } : {}),
    }
  }, [admin, applied, assignedLocation])
  const filterKey = JSON.stringify(filters)

  async function download(format) {
    setExporting(true)
    setExportError(false)
    try {
      const rows = await fetchCustomerReviewExport(supabase, filters)
      const spec = customerReviewExportSpec(rows, format === 'csv')
      await { csv: exportCsv, xlsx: exportXlsx, pdf: exportPdf }[format](spec)
    } catch {
      setExportError(true)
    } finally {
      setExporting(false)
    }
  }

  return <>
    <form data-update-block={exporting || undefined} className="grid gap-3 rounded-xl border p-4 text-sm dark:border-tm-dark-border sm:grid-cols-2 lg:grid-cols-3"
      onSubmit={event => { event.preventDefault(); setApplied(draft); setExportError(false) }}>
      {admin && <label className="grid gap-1 font-semibold">Location
        <select className={field} value={draft.scope} onChange={event => change('scope', event.target.value)}>
          <option value="">All Sites</option>
          <optgroup label="Markets">{markets.map(market => <option key={market} value={'market:' + market}>{market}</option>)}</optgroup>
          <optgroup label="Individual sites">{locations.map(site => <option key={site.id} value={'site:' + site.id}>{site.name}</option>)}</optgroup>
        </select>
      </label>}
      <label className="grid gap-1 font-semibold">Start date
        <input type="date" className={field} value={draft.start} max={draft.end || undefined}
          onChange={event => change('start', event.target.value)} />
      </label>
      <label className="grid gap-1 font-semibold">End date
        <input type="date" className={field} value={draft.end} min={draft.start || undefined}
          onChange={event => change('end', event.target.value)} />
      </label>
      <label className="grid gap-1 font-semibold">Star rating
        <select className={field} value={draft.stars} onChange={event => change('stars', event.target.value)}>
          <option value="all">All ratings</option>
          <option value="negative">1–3 stars</option>
          {[1, 2, 3, 4, 5].map(value => <option key={value} value={value}>{value} {value === 1 ? 'star' : 'stars'}</option>)}
        </select>
      </label>
      <label className="grid gap-1 font-semibold">Search comments or names
        <input type="search" maxLength={200} className={field} value={draft.search}
          onChange={event => change('search', event.target.value)} />
      </label>
      <label className="grid gap-1 font-semibold">Sort
        <select className={field} value={draft.sort} onChange={event => change('sort', event.target.value)}>
          <option value="newest">Newest</option>
          <option value="lowest">Lowest rating</option>
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-4 sm:col-span-2 lg:col-span-3">
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={draft.comments_only} onChange={event => change('comments_only', event.target.checked)} /> Comments only
        </label>
        <button type="submit" className={field + ' font-semibold'}>Apply filters</button>
      </div>
    </form>
    <p className="text-sm">Individual reviews are available for 90 days. Historical ratings and counts remain in reporting snapshots.</p>
    {exportError && <p role="alert">Customer review export could not be completed.</p>}
    <CustomerReviewList key={filterKey} filters={filters} summary>
      {result => <>
        <ReviewSummary {...result} />
        {result.summary.count > 0 && <div className="flex items-center justify-end">
          {exporting ? <p role="status">Exporting reviews…</p> : <ExportMenu items={[
            { label: 'CSV', run: () => download('csv') },
            { label: 'Excel (.xlsx)', run: () => download('xlsx') },
            { label: 'PDF', run: () => download('pdf') },
          ]} />}
        </div>}
      </>}
    </CustomerReviewList>
  </>
}

export default function CustomerReviews({ embedded = false }) {
  const { locations = [], profile, managerPreview } = useDisplayAuth()
  const allowed = profile?.is_active === true && !profile.deleted_at && ['admin', 'store'].includes(profile.role)
  // Keep the original bookmark usable in Manager View, where Reports is unavailable.
  if (!embedded && !managerPreview && allowed) return <Navigate replace to="/reports" state={{ report: 'customer_reviews' }} />
  const content = allowed && locations.length
    ? <Reviews key={profile.id + ':' + profile.role + ':' + locations.map(site => site.id).join(',')}
        locations={locations} admin={profile.role === 'admin'} />
    : <p>No authorized reporting location is available.</p>
  if (embedded) return <div className="mx-auto max-w-5xl space-y-4">{content}</div>
  return <div className="min-h-screen bg-tm-cream dark:bg-tm-dark-bg">
    <NavBar />
    <main className="mx-auto max-w-5xl space-y-4 p-4">
      <h1 className="text-2xl font-bold">Customer Reviews</h1>
      {content}
    </main>
  </div>
}
