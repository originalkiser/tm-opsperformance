export default function UpdateBanner({ notice, updated, applyNow }) {
  if (!notice && !updated) return null
  const message = !notice ? 'TM Ops is up to date.' : notice.stalled
    ? 'A TM Ops update is available. It can be applied on your next visit.'
    : notice.deferred
      ? 'A TM Ops update is available. It will apply automatically when safe.'
      : 'A TM Ops update is available and will apply automatically.'

  return (
    <div className="fixed inset-x-3 bottom-3 z-50 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-tm-navy px-3 py-2 text-sm text-white shadow-lg sm:left-auto sm:right-5">
      <p role="status">{message}</p>
      {notice && !notice.deferred && !notice.stalled && (
        <button type="button" onClick={applyNow} className="font-semibold text-tm-teal underline">
          Update Now
        </button>
      )}
    </div>
  )
}
