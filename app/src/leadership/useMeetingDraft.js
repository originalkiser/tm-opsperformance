import { useCallback, useEffect, useRef, useState } from 'react'

export default function useMeetingDraft(entry, draft, ready, save, pendingNotes = false) {
  const persisted = useRef(entry)
  const retry = useRef(null)
  const saving = useRef(false)
  const paused = useRef(false)
  const timer = useRef(null)
  const [deletePending, setDeletePending] = useState(false)
  const [state, setState] = useState({ status: 'idle' })
  const dirty = draft !== persisted.current && draft !== state.savedDraft
  const pending = dirty || state.status === 'saving'

  const persist = useCallback(async (value, snapshot, status = 'draft') => {
    if (saving.current || paused.current) return false
    saving.current = true
    setState(previous => ({ ...previous, status: 'saving', error: '' }))
    try {
      if (retry.current) {
        const previous = retry.current
        persisted.current = await save(previous.payload)
        retry.current = null
        if (status === 'draft' && previous.value === value) {
          setState({ status: 'saved', savedDraft: value, saved: persisted.current })
          return true
        }
      }
      if (value.snapshot?.marketOrder && value.kind !== 'one_on_one') {
        snapshot = { ...snapshot, marketOrder: value.snapshot.marketOrder, templateRevision: value.snapshot.templateRevision }
      }
      const payload = { ...value, id: persisted.current.id, revision: persisted.current.revision, status, snapshot }
      if (status === 'draft') {
        payload.save_token = crypto.randomUUID()
        retry.current = { payload, value }
      }
      persisted.current = await save(payload)
      retry.current = null
      setState({ status: 'saved', savedDraft: value, saved: persisted.current })
      return true
    } catch (error) {
      // Explicit server rejections are definitive. Retry the same token after an uncertain network outcome.
      if (error.code && error.code !== '57014') retry.current = null
      setState(previous => ({ ...previous, status: 'failed', error: error.message, failedDraft: value }))
      return false
    } finally {
      saving.current = false
    }
  }, [save])

  useEffect(() => {
    if (entry.status !== 'draft' || deletePending || !ready || !dirty || state.status === 'saving' ||
        (state.status === 'failed' && state.failedDraft === draft)) return
    timer.current = setTimeout(() => persist(draft, persisted.current.meeting_date === draft.meeting_date ? persisted.current.snapshot || {} : {}), 650)
    return () => clearTimeout(timer.current)
  }, [draft, entry.status, ready, dirty, deletePending, state.status, state.failedDraft, persist])

  useEffect(() => {
    if (!pendingNotes && (entry.status !== 'draft' || !pending)) return
    function warn(event) {
      event.preventDefault()
      event.returnValue = ''
    }
    function confirmLink(event) {
      const link = event.target.closest?.('a[href]')
      if (link?.href && link.href !== window.location.href && !window.confirm('This meeting has unsaved changes. Leave the meeting?')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', confirmLink, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', confirmLink, true)
    }
  }, [entry.status, pending, pendingNotes])

  function pauseForDelete() {
    if (saving.current) return false
    paused.current = true
    clearTimeout(timer.current)
    setDeletePending(true)
    return true
  }

  function resumeAfterDeleteCancel() {
    paused.current = false
    setDeletePending(false)
  }

  return { ...state, dirty, pending, persist, getSaved: () => persisted.current, pauseForDelete, resumeAfterDeleteCancel }
}
