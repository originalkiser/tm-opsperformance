// Read-only reports and inbox only. Never gate saves or the Daily Log clock.
export function watchBudgetReport(load, {
  page = document,
  schedule = setInterval,
  cancel = clearInterval,
  now = Date.now,
} = {}) {
  const idleMs = 15 * 60_000
  const win = page.defaultView
  let active = true, busy = false, lastActivity = now()
  const idle = () => now() - lastActivity >= idleMs
  const refresh = async () => {
    if (!active || busy || page.visibilityState === 'hidden' || idle()) return
    busy = true
    try { await load() } finally { busy = false }
  }
  const resume = () => {
    if (page.visibilityState === 'hidden') return
    lastActivity = now()
    return refresh()
  }
  const activity = () => {
    if (page.visibilityState === 'hidden') return
    const paused = idle()
    lastActivity = now()
    if (paused) return refresh()
  }
  const events = ['pointerdown', 'keydown', 'scroll', 'wheel', 'touchstart']
  for (const type of events) win?.addEventListener(type, activity, { passive: true, capture: true })
  win?.addEventListener('focus', activity)
  const timer = schedule(refresh, 60000)
  page.addEventListener('visibilitychange', resume)
  return () => {
    active = false
    cancel(timer)
    page.removeEventListener('visibilitychange', resume)
    win?.removeEventListener('focus', activity)
    for (const type of events) win?.removeEventListener(type, activity, true)
  }
}
