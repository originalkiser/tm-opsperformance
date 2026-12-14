import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { pendingViewWrites } from '../utils/managerViewPolicy'
import { BUILD_ID, UPDATE_PARAM, hasUpdateWork, isUpdateScreen, loadedUpdate, updateUrl } from '../utils/applicationUpdate'

const VERSION_URL = `${import.meta.env.BASE_URL}version.json`
const POLL_INTERVAL = 60_000
const IDLE_MS = 10_000
const NOTICE_MS = 3_000
const RETRY_MS = 15_000

async function fetchDeployment(url, signal, read) {
  const request = new AbortController()
  const cancel = () => request.abort()
  if (signal.aborted) cancel()
  signal.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(cancel, 10_000)
  try {
    const response = await fetch(url, { cache: 'no-store', signal: request.signal })
    return response.ok ? await read(response) : null
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', cancel)
  }
}

export function useVersionCheck(path, ready) {
  const [notice, setNotice] = useState(null)
  const [updated, setUpdated] = useState(() => loadedUpdate(window.location.href, BUILD_ID))
  const [checkState, setCheckState] = useState('idle')
  const [latest, setLatest] = useState(null)
  const checkNow = useRef(null)
  const screen = useRef({ path, ready })
  const applyNow = useRef(null)
  const lastActivity = useRef(Date.now())

  useLayoutEffect(() => {
    screen.current = { path: path.replace(/\/+$/, '') || '/', ready }
    lastActivity.current = Date.now()
  }, [path, ready])

  useEffect(() => {
    if (!ready || !updated) return
    const timer = setTimeout(() => setUpdated(false), 5000)
    return () => clearTimeout(timer)
  }, [ready, updated])

  useEffect(() => {
    if (!ready || !updated) return
    const initialUrl = new URL(window.location.href)
    if (loadedUpdate(initialUrl.href, BUILD_ID)) {
      initialUrl.searchParams.delete(UPDATE_PARAM)
      initialUrl.searchParams.delete('tm-retry')
      try { window.history.replaceState(window.history.state, '', initialUrl) } catch { /* The app still loaded. */ }
    }

  }, [ready, updated])

  useEffect(() => {
    if (!BUILD_ID || import.meta.env.DEV) return

    let version = null
    let checking = false
    let problem = null
    let applying = false
    let navigating = false
    let nextAttempt = 0
    let navigationTimer
    const controller = new AbortController()
    let requested = null
    let edits = 0
    let composing = false
    // Some administration panels have no draft model. Keep edits protected
    // while the edited controls remain mounted, without copying field values.
    const edited = new Set()
    const activity = event => {
      lastActivity.current = Date.now()
      if (event.type === 'compositionstart') composing = true
      if (event.type === 'compositionend') composing = false
      if (event.type === 'input' || event.type === 'change' || event.type === 'compositionstart') {
        if (event.target?.closest?.('[data-update-watch]')) edited.add(event.target)
        edits++
        requested = null
      }
    }
    const events = ['input', 'change', 'keydown', 'pointerdown', 'compositionstart', 'compositionend']
    events.forEach(event => document.addEventListener(event, activity, true))

    // Safety is independent of the click that initiated a manual update.
    const safeScreen = () => {
      const { path } = screen.current
      for (const control of edited) {
        if (!control.isConnected || !control.closest('[data-update-watch]')) edited.delete(control)
      }
      if (edited.size) return false
      if (path === '/' && document.querySelector('[data-entry-content="true"]')) return true
      // Editors declare readiness from their own save state, regardless of route.
      if (document.querySelector('[data-update-safe-view]')) return true
      return isUpdateScreen(path, document.querySelector('[data-report].tm-reports-page')?.dataset.report)
    }
    const idle = () => Date.now() - lastActivity.current >= IDLE_MS

    const blocker = () => {
      if (!screen.current.ready || document.hidden) return 'waiting'
      if (navigator.onLine === false) return 'offline'
      if (document.querySelectorAll?.('[data-update-import]')?.length) return 'import'
      if (document.querySelectorAll?.('[data-update-save]')?.length) return 'saving'
      if (document.querySelectorAll?.('[data-update-error]')?.length) return 'error'
      if (document.querySelectorAll?.('[data-update-log-warning]')?.length) return 'log'
      if (composing || document.querySelector('[data-update-block]') ||
          document.querySelectorAll?.('dialog[open]')?.length) return 'editor'
      if (Array.from(document.querySelectorAll?.('input') || []).some(input =>
        input.validity?.badInput || (screen.current.path === '/login' && input.value) ||
        (screen.current.path === '/daily-pos-import' && input.files?.length))) return 'draft'
      if (!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))) return 'draft'
      if (hasUpdateWork() || pendingViewWrites()) return 'busy'
      return null
    }

    const requestValid = () => requested && requested.href === window.location.href &&
      requested.version === version && requested.path === screen.current.path

    const apply = async () => {
      if (!version || applying || navigating || blocker()) return
      const manual = requestValid()
      if (!manual && (!safeScreen() || !idle())) return
      const revision = edits
      const path = screen.current.path
      const href = window.location.href
      const target = version
      // Keep an unsuccessful navigation marked, so a stale HTML response cannot
      // trigger another automatic reload for the same deployment.
      if (!manual && new URL(href).searchParams.get(UPDATE_PARAM) === target) return
      const url = updateUrl(href, target)
      // Give each attempt a fresh URL, including retries of a stale edge response.
      url.searchParams.set('tm-retry', String(Date.now()))
      requested = null
      problem = null
      applying = true
      try {
        const body = await fetchDeployment(url, controller.signal, response => response.text())
        if (controller.signal.aborted || version !== target || window.location.href !== href || path !== screen.current.path || revision !== edits) return
        if (!body) { problem = 'Could not download the update. Try again.'; return }
        const html = new DOMParser().parseFromString(body, 'text/html')
        if (html.querySelector('meta[name="tm-build"]')?.content !== target) {
          problem = 'The new version is still reaching this site. Try again shortly.'
          return
        }
        if (controller.signal.aborted || version !== target || window.location.href !== href || path !== screen.current.path || revision !== edits) return
        const reason = blocker()
        if (reason) {
          if (manual && reason === 'busy') requested = { href, version, path: screen.current.path }
          return
        }
        if (!manual && !idle()) return
        if (!safeScreen()) {
          if (!manual || !window.confirm('This screen may have unsaved work. Reload and discard any unsaved changes?')) return
          if (blocker() || window.location.href !== href) return
        }

        // Keep the current hash route and router state, along with the origin
        // that owns the Supabase session and saved preferences.
        const meeting = path === '/am-entry/leadership' && safeScreen()
          ? document.querySelector('[data-update-meeting]')?.dataset : null
        const state = meeting?.updateMeeting ? { ...window.history.state, tmMeeting: {
          id: meeting.updateMeeting, account: meeting.updateAccount, date: meeting.updateDate, kind: meeting.updateKind,
        } } : window.history.state
        window.history.replaceState(state, '', url)
        navigating = true
        window.location.reload()
        // A cancelled browser navigation leaves this document alive. Keep the
        // loop guard in the URL, but let the user try again.
        navigationTimer = setTimeout(() => {
          navigating = false
          problem = 'The page did not reload. Select Update Now to retry.'
          refreshNotice()
        }, 12_000)
      } catch {
        // Retry on a later check if the network or app shell was unavailable.
        navigating = false
        if (version === target) problem = 'Could not load the update. Check your connection and retry.'
      } finally {
        applying = false
        if (problem) nextAttempt = Date.now() + RETRY_MS
        if (!controller.signal.aborted && !navigating) refreshNotice(false)
      }
    }
    applyNow.current = () => {
      if (!version || navigating || applying) return
      requested = { href: window.location.href, version, path: screen.current.path }
      return refreshNotice()
    }

    // Re-evaluate every second. A short background request or an edit during
    // the download must not strand a release until the next manifest poll.
    const refreshNotice = (allowStart = true) => {
      if (!version) { setNotice(null); return }
      const reason = blocker()
      if (!requestValid() || (reason && reason !== 'busy')) requested = null
      const safe = safeScreen()
      const stalled = new URL(window.location.href).searchParams.get(UPDATE_PARAM) === version
      const automatic = safe && !stalled && !problem
      const remaining = Math.ceil(Math.max(0, nextAttempt - Date.now(),
        lastActivity.current + IDLE_MS - Date.now()) / 1000)
      const start = allowStart && !reason && !applying && !navigating &&
        (!!requested || (safe && !stalled && remaining === 0))
      const notice = { version, stalled, reason, queued: !!requested || applying || start,
        automatic, seconds: automatic && !reason ? remaining : null, failure: problem }
      setNotice(previous => previous && Object.keys(notice).every(key => previous[key] === notice[key])
        ? previous : notice)
      if (start) return apply()
    }

    const check = async () => {
      if (document.hidden || checking || navigating) return
      checking = true
      setCheckState('checking')
      try {
        const manifest = await fetchDeployment(`${VERSION_URL}?_=${Date.now()}`, controller.signal, response => response.json())
        const v = manifest?.v
        if (controller.signal.aborted) return
        if (typeof v !== 'string' || !/^\d+$/.test(v)) throw new Error('Invalid version')
        setLatest(v)
        setCheckState('checked')
        if (version !== v) { problem = null; nextAttempt = Date.now() + NOTICE_MS }
        version = Number(v) > Number(BUILD_ID) ? v : null
        refreshNotice()
      } catch {
        if (!controller.signal.aborted) {
          setLatest(null)
          setCheckState('failed')
        }
      } finally {
        checking = false
      }
    }

    checkNow.current = check
    const poll = setInterval(check, POLL_INTERVAL)
    const recheckSafety = setInterval(() => {
      if (version && !navigating) refreshNotice()
    }, 1000)
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    check()
    return () => {
      events.forEach(event => document.removeEventListener(event, activity, true))
      clearTimeout(navigationTimer)
      controller.abort()
      clearInterval(poll)
      clearInterval(recheckSafety)
      window.removeEventListener('focus', check)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', check)
      applyNow.current = null
      checkNow.current = null
    }
  }, [])

  return { notice, latest, checkState, checkNow: () => checkNow.current?.(), updated: updated && ready, applyNow: () => applyNow.current?.() }
}
