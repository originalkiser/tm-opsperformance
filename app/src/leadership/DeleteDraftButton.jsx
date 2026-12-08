import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

const danger = 'inline-flex min-h-11 items-center justify-center rounded-md border border-red-600 px-3 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50 dark:border-red-400 dark:text-red-300 dark:hover:bg-red-950'

export default function DeleteDraftButton({ disabled, beforeOpen, onCancel, onDelete }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const dialog = useRef(null)
  const pending = useRef(false)
  const id = useId()

  useEffect(() => {
    if (!open) return
    const modal = dialog.current
    modal.showModal()
    return () => modal.close()
  }, [open])

  function cancel() {
    if (pending.current) return
    setOpen(false)
    onCancel?.()
  }

  async function confirm() {
    if (pending.current) return
    pending.current = true
    setBusy(true)
    setError('')
    try {
      await onDelete()
      setOpen(false)
    } catch (failure) {
      setError(failure.message || 'The draft could not be deleted. Try again.')
    } finally {
      pending.current = false
      setBusy(false)
    }
  }

  return <>
    <button type="button" className={danger} disabled={disabled} onClick={() => {
      if (beforeOpen?.() === false) return
      setError('')
      setOpen(true)
    }}>Delete Draft</button>
    {open && createPortal(<dialog ref={dialog} aria-labelledby={id + '-title'} aria-describedby={id + '-description'}
      onCancel={event => { event.preventDefault(); cancel() }}
      className="w-[calc(100%-2rem)] max-w-md space-y-4 rounded-xl border bg-white p-4 text-tm-navy shadow-xl backdrop:bg-black/50 dark:border-tm-dark-border dark:bg-tm-dark-card dark:text-tm-dark-text">
      <h3 id={id + '-title'} className="font-bold">Delete Draft</h3>
      <p id={id + '-description'} className="text-sm">Are you sure you want to delete this draft? All saved notes and action items associated with this draft will be permanently deleted. This cannot be undone.</p>
      {error && <p role="alert" className="text-sm text-red-700 dark:text-red-300">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <button type="button" autoFocus disabled={busy} onClick={cancel} className="min-h-11 rounded-md border px-3 text-sm font-semibold">Cancel</button>
        <button type="button" disabled={busy} onClick={confirm} className={danger}>{busy ? 'Deleting…' : 'Delete Draft'}</button>
      </div>
    </dialog>, document.body)}
  </>
}
