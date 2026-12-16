// Always use the wash's calendar, even on a laptop in another time zone.
const calendars = new Map()
export function siteDay(zone, now = new Date()) {
  if (!calendars.has(zone)) {
    try {
      calendars.set(zone, new Intl.DateTimeFormat('sv-SE', { timeZone: zone || undefined }))
    } catch {
      calendars.set(zone, new Intl.DateTimeFormat('sv-SE'))
    }
  }
  return calendars.get(zone).format(now)
}

export function dateAction({ selected, previous, today, approved, busy }) {
  if (selected === today) return 'current'
  if (previous !== today && selected === previous && !busy) return 'advance'
  return approved === today ? 'confirmed' : 'locked'
}

// Local checks only. Sleeping browsers can deliver input before a timer or focus.
export function watchHourlyDate(root, check, page = document, win = window) {
  const sync = () => check()
  const guard = event => {
    if (check()) return
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  const edits = ['pointerdown', 'keydown', 'beforeinput', 'input', 'change', 'click', 'paste', 'drop', 'cut']
  for (const type of edits) root.addEventListener(type, guard, true)
  win.addEventListener('focus', sync)
  win.addEventListener('pageshow', sync)
  page.addEventListener('visibilitychange', sync)
  const timer = win.setInterval(sync, 15000)
  sync()
  return () => {
    win.clearInterval(timer)
    win.removeEventListener('focus', sync)
    win.removeEventListener('pageshow', sync)
    page.removeEventListener('visibilitychange', sync)
    for (const type of edits) root.removeEventListener(type, guard, true)
  }
}
