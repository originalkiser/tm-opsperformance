// Track workspace views, not form data, individual filters or action payloads.
export function workspacePage(route, entry, reports, workspace) {
  const { pathname, search, state, key } = route
  const saved = {}
  if (pathname === '/') {
    // SiteEntryLayout publishes its active tab after the route mounts.
    if (!entry?.tab) return null
    saved.entryTab = entry.tab
  }
  if (pathname === '/reports') {
    if (!reports?.selected) return null
    saved.report = reports.selected
  }
  if (pathname === '/maintenance') saved.board = state?.board || 'To do'
  if (pathname === '/am-entry/leadership' && workspace?.date) saved.weekDate = workspace.date
  const to = { pathname, search }
  const id = JSON.stringify([pathname, search, saved.entryTab, saved.report, saved.board])
  return { id, key, to, state: saved }
}

export function recordPage(history, page) {
  const pages = history.pages
  const current = pages.at(-1)
  // Native Back can traverse several entries at once. Local tab changes
  // share one router key and must remain separate visits.
  const index = page.key && page.key !== current?.key
    ? pages.findLastIndex(item => item.key === page.key && item.id === page.id) : -1
  if (index >= 0) pages.splice(index)
  else if (current?.id === page.id) pages.pop()
  else if (pages.at(-2)?.id === page.id && history.returning === pages.at(-2)) pages.splice(-2)
  pages.push(page)
  if (pages.length > 100) pages.shift()
  history.returning = null
  return pages.at(-2) ?? null
}
