const reasons = {
  log: "Review the cumulative Daily Log warnings before updating.",
  import: 'Finish or clear the import. The update will resume automatically.',
  saving: 'Waiting for your save to finish…',
  error: 'Check the save error before updating.',
  offline: 'Reconnect to update.',
  editor: 'Finish the open task or close its dialog.',
  draft: 'Save or resolve your changes first.',
  waiting: 'Waiting for this page to be ready.',
}

export default function UpdateBanner({ notice, updated, applyNow }) {
  if (!notice && !updated) return null
  const message = !notice ? 'TM Ops is up to date.'
    : reasons[notice.reason] || (notice.queued
      ? notice.reason === 'busy' ? 'Update requested. Finishing a request…' : 'Loading update…'
      : notice.failure || (notice.stalled ? 'The last update did not load. Retry now.'
      : notice.reason === 'busy' ? 'Finishing a request…'
      : notice.automatic ? 'Updating in ' + notice.seconds + 's'
      : 'Finish and close the open editor to resume automatic updates.'))

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-tm-navy px-3 py-2 text-sm text-white shadow-lg sm:left-auto sm:right-5">
      <p role="status">{notice ? 'Update available' : message}</p>
      {notice && <>
        <span className="tabular-nums">{message}</span>
        <button type="button" onClick={applyNow} disabled={notice.queued || !!reasons[notice.reason]} className="disabled:opacity-60 font-semibold text-tm-teal underline">
          Update Now
        </button>
      </>}
    </div>
  )
}
