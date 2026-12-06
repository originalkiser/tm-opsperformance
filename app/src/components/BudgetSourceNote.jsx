import ReportInformation from './ReportInformation'

export default function BudgetSourceNote({ source, daily = false }) {
  if (!source.active) return null
  if (daily && !source.loading && !source.error) return <>
    {source.notes.some(note => !note.complete) && <p role="status" className="mb-1 text-xs text-amber-800 dark:text-amber-300">Some locations have incomplete Budget Tracking coverage.</p>}
    <ReportInformation>
      <p>MTD shop totals use compatible saved POS financial data first through {source.cutoff}. Daily charts use dated POS totals or previous-business-day fallback entries. Partial Daily Logs and daily review counts from Budget Tracking are unavailable.</p>
      {source.notes.map(note => <div key={note.id}>{note.name}: {note.message}</div>)}
    </ReportInformation>
  </>
  return <div className="mb-3 text-xs text-gray-700 dark:text-gray-200" role="status">
    {source.loading ? (source.gsrReporting ? 'Loading site performance…' : 'Loading Budget Tracking totals…') : source.error || <>
      {source.gsrReporting
        ? `Completed performance through ${source.cutoff} uses saved DRB GSRs and Micrologic financial reports first. Budget Tracker or Daily Log fills gaps where eligible.`
        : `MTD shop totals use compatible saved POS financial data first through ${source.cutoff}; covered Daily Logs are excluded.`}
      <details><summary className="cursor-pointer">Source details</summary>
        {source.notes.map(n => <div key={n.id}>{n.name}: {n.message}</div>)}
      </details>
    </>}
  </div>
}
