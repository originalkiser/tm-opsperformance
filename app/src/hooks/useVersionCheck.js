import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { pendingViewWrites } from '../utils/managerViewPolicy'
import { BUILD_ID, UPDATE_PARAM, hasUpdateWork, isUpdateScreen, loadedUpdate, updateUrl } from '../utils/applicationUpdate'

const VERSION_URL = `${import.meta.env.BASE_URL}version.json`
const POLL_INTERVAL = 60_000
const NOTICE_DELAY = 2_000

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
    screen.current = { path, ready }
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
    let waiting = true
    let applyTimer, navigationTimer
    const controller = new AbortController()

    const activity = () => { lastActivity.current = Date.now() }
    const events = ['input', 'keydown', 'pointerdown', 'touchstart', 'wheel', 'compositionstart', 'compositionend']
    events.forEach(event => document.addEventListener(event, activity, true))
    let requested = null
    const automaticScreen = () => {
      if (screen.current.path === '/') {
        return !!document.querySelector('[data-entry-content="true"]') &&
          Date.now() - lastActivity.current >= 30_000
      }
      if (document.querySelector('[data-update-safe-view]') && ['/admin', '/reports/compliance/area-manager', '/weekly-labor-planner', '/checklists', '/checklist-compliance', '/reports'].includes(screen.current.path)) {
        // Only opt in when a verified, read-only view is mounted.
        return Date.now() - lastActivity.current >= 30_000
      }
      const report = document.querySelector('[data-report].tm-reports-page')?.dataset.report
      return isUpdateScreen(screen.current.path, report)
    }

    const blocker = () => {
      if (!screen.current.ready || document.hidden) return 'waiting'
      if (navigator.onLine === false) return 'offline'
      if (document.querySelector('[data-update-block]')) return 'editor'
      if (screen.current.path === '/' && Array.from(document.querySelectorAll?.('input') || [])
        .some(input => input.validity?.badInput)) return 'draft'
      if (!window.dispatchEvent(new Event('beforeunload', { cancelable: true }))) return 'draft'
      if (hasUpdateWork() || pendingViewWrites()) return 'busy'
      return null
    }

    const requestValid = () => requested && requested.href === window.location.href &&
      requested.version === version && requested.path === screen.current.path

    const apply = async () => {
      if (!version || applying || navigating || blocker()) return
      const manual = requestValid()
      if (!manual && !automaticScreen()) return
      const href = window.location.href
      const target = version
      // Keep an unsuccessful navigation marked, so a stale HTML response cannot
      // trigger another automatic reload for the same deployment.
      if (!manual && new URL(href).searchParams.get(UPDATE_PARAM) === target) return
      const url = updateUrl(href, target)
      if (manual) url.searchParams.set('tm-retry', String(Date.now()))
      requested = null
      problem = null
      applying = true
      try {
        const body = await fetchDeployment(url, controller.signal, response => response.text())
        if (controller.signal.aborted || version !== target || window.location.href !== href) return
        if (!body) { problem = 'Could not download the update. Try again.'; return }
        const html = new DOMParser().parseFromString(body, 'text/html')
        if (html.querySelector('meta[name="tm-build"]')?.content !== target) {
          problem = 'The new version is still reaching this site. Try again shortly.'
          return
        }
        if (controller.signal.aborted || version !== target || window.location.href !== href) return
        const reason = blocker()
        if (reason) {
          if (manual && reason === 'busy') requested = { href, version, path: screen.current.path }
          return
        }
        if (!automaticScreen()) {
          if (!manual || !window.confirm('Reload TM Ops now? Unsaved changes will be lost. Continue only if you have saved your work and finished any imports.')) return
          if (blocker() || window.location.href !== href) return
        }

        // Keep the current hash route and router state, along with the origin
        // that owns the Supabase session and saved preferences.
        window.history.replaceState(window.history.state, '', url)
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
      }
    }
    applyNow.current = () => {
      if (!version || navigating || applying) return
      requested = { href: window.location.href, version, path: screen.current.path }
      return refreshNotice()
    }

    const refreshNotice = (retry = false) => {
      const available = version
      const reason = available && blocker()
      if (!requestValid() || (reason && reason !== 'busy')) requested = null
      const deferred = !!available && (!!reason || !automaticScreen())
      const queued = !!requested || applying
      const failure = problem
      const entry = screen.current.path === '/'
      const stalled = !!available && new URL(window.location.href).searchParams.get(UPDATE_PARAM) === available
      setNotice(previous => {
        if (!available) return null
        if (previous?.version === available && previous.deferred === deferred && previous.stalled === stalled && previous.reason === reason && previous.queued === queued && previous.entry === entry && previous.failure === failure) return previous
        return { version: available, deferred, stalled, reason, queued, entry, failure }
      })
      if (requested && !reason) {
        clearTimeout(applyTimer)
        waiting = true
        return apply()
      }
      if (deferred || stalled || !version) clearTimeout(applyTimer)
      else if (retry || waiting) {
        clearTimeout(applyTimer)
        applyTimer = setTimeout(apply, NOTICE_DELAY)
      }
      waiting = deferred || stalled || !version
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
        if (version !== v) problem = null
        version = Number(v) > Number(BUILD_ID) ? v : null
        refreshNotice(true)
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
      clearTimeout(applyTimer)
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
