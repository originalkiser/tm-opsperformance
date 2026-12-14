const messages = {
  pending: 'Saving draft in this tab…',
  saved: 'Draft saved in this tab. Not submitted.',
  restored: 'Draft restored from this tab. Review before submitting.',
  conflict: 'The submitted entry changed. Review it before restoring your draft.',
  unavailable: 'Draft recovery is unavailable. Submit before leaving this page.',
  failed: 'Draft could not be saved. Submit before leaving this page.',
}

export default function EntryDraftNotice({ info, saving }) {
  const { status, discard, restore } = info
  const blocked = ['pending', 'failed', 'conflict'].includes(status)
  return <div data-update-save={status === 'pending' || undefined} data-update-error={status === 'failed' || undefined} data-update-block={blocked || undefined} className="my-2 flex flex-wrap gap-3 text-sm">
    <span role="status">{messages[status]}</span>
    {status === 'conflict' && <button type="button" disabled={saving} className="underline" onClick={restore}>Restore draft</button>}
    {status !== 'unavailable' && <button type="button" disabled={saving} className="underline"
      onClick={() => { if (window.confirm('Discard this draft and return to the submitted values?')) discard() }}>Discard draft</button>}
  </div>
}
