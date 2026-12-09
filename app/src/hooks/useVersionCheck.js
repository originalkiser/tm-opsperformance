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
  const screen = useRef({ path, ready })
  const applyNow = useRef(null)

  useLayoutEffect(() => {
    screen.current = { path, ready }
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
      try { window.history.replaceState(window.history.state, '', initialUrl) } catch { /* The app still loaded. */ }
    }

  }, [ready, updated])

  useEffect(() => {
    if (!BUILD_ID || import.meta.env.DEV) return

    let version = null
    let checking = false
    let applying = false
    let navigating = false
    let waiting = true
    let applyTimer
    const controller = new AbortController()

    const safe = () => {
      const { path, ready } = screen.current
      const report = document.querySelector('[data-report].tm-reports-page')?.dataset.report
      return ready && !document.hidden && navigator.onLine !== false &&
        isUpdateScreen(path, report) && !hasUpdateWork() && !pendingViewWrites() &&
        !document.querySelector('[data-update-block]') &&
        window.dispatchEvent(new Event('beforeunload', { cancelable: true }))
    }

    const apply = async () => {
      if (!version || applying || navigating || !safe()) return
      const href = window.location.href
      const target = version
      // Keep an unsuccessful navigation marked, so a stale HTML response cannot
      // trigger another automatic reload for the same deployment.
      if (new URL(href).searchParams.get(UPDATE_PARAM) === target) return
      const url = updateUrl(href, target)
      applying = true
      try {
        const body = await fetchDeployment(url, controller.signal, response => response.text())
        if (!body) return
        const html = new DOMParser().parseFromString(body, 'text/html')
        if (html.querySelector('meta[name="tm-build"]')?.content !== target) return
        if (controller.signal.aborted || version !== target || window.location.href !== href || !safe()) return

        // Keep the current hash route and router state, along with the origin
        // that owns the Supabase session and saved preferences.
        window.history.replaceState(window.history.state, '', url)
        navigating = true
        window.location.reload()
      } catch {
        // Retry on a later check if the network or app shell was unavailable.
        navigating = false
      } finally {
        applying = false
      }
    }
    applyNow.current = apply

    const refreshNotice = (retry = false) => {
      const available = version
      const deferred = !!available && !safe()
      const stalled = !!available && new URL(window.location.href).searchParams.get(UPDATE_PARAM) === available
      setNotice(previous => {
        if (!available) return null
        if (previous?.version === available && previous.deferred === deferred && previous.stalled === stalled) return previous
        return { version: available, deferred, stalled }
      })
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
      try {
        const manifest = await fetchDeployment(`${VERSION_URL}?_=${Date.now()}`, controller.signal, response => response.json())
        const v = manifest?.v
        if (controller.signal.aborted || typeof v !== 'string' || !/^\d+$/.test(v)) return
        version = Number(v) > Number(BUILD_ID) ? v : null
        refreshNotice(true)
      } catch {
        // Retain the last known version and check again on the next interval or focus.
      } finally {
        checking = false
      }
    }

    const poll = setInterval(check, POLL_INTERVAL)
    const recheckSafety = setInterval(() => {
      if (version && !navigating) refreshNotice()
    }, 1000)
    window.addEventListener('focus', check)
    window.addEventListener('online', check)
    document.addEventListener('visibilitychange', check)
    check()
    return () => {
      controller.abort()
      clearTimeout(applyTimer)
      clearInterval(poll)
      clearInterval(recheckSafety)
      window.removeEventListener('focus', check)
      window.removeEventListener('online', check)
      document.removeEventListener('visibilitychange', check)
      applyNow.current = null
    }
  }, [])

  return { notice, updated: updated && ready, applyNow: () => applyNow.current?.() }
}
