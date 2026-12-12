const reasons = {
  offline: 'Reconnect to update TM Ops.',
  editor: 'Finish editing or close the open dialog before updating.',
  draft: 'Save your changes before updating.',
  waiting: 'Waiting for TM Ops to be ready.',
}

export default function UpdateBanner({ notice, updated, applyNow }) {
  if (!notice && !updated) return null
  const message = !notice ? 'TM Ops is up to date.' : notice.stalled
    ? 'A TM Ops update is available. It can be applied on your next visit.'
    : notice.queued ? 'Update requested. Waiting for activity to finish.'
    : reasons[notice.reason] || (notice.entry
      ? 'TM Ops will update after 30 seconds of inactivity once your work is saved.'
      : 'A TM Ops update is available.')

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-tm-navy px-3 py-2 text-sm text-white shadow-lg sm:left-auto sm:right-5">
      <p role="status">{message}</p>
      {notice && !notice.stalled && (
        <button type="button" onClick={applyNow} disabled={notice.queued || !!reasons[notice.reason]} className="disabled:opacity-60 font-semibold text-tm-teal underline">
          Update Now
        </button>
      )}
    </div>
  )
}
