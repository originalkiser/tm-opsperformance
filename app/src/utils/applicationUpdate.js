export const BUILD_ID = typeof __BUILD_ID__ !== 'undefined' ? __BUILD_ID__ : null
export const UPDATE_PARAM = 'tm-update'

const safeReports = new Set(['network', 'sites', 'team', 'daily', 'dow', 'snapshot', 'monthly', 'downtime', 'budget', 'customer_reviews',
  'revenue_impact', 'online_cancellations', 'ownership_scorecard', 'manager_scorecard', 'ownership_log'])

// These views have no page-level readiness check. Other screens report readiness
// from the mounted editor. All screens must also pass the shared save guards.
export function isUpdateScreen(path, report) {
  return path === '/maintenance' || path === '/am-entry' || path === '/customer-reviews' || path === '/resources/help' || path === '/insights' || (path === '/reports' && safeReports.has(report))
}

export function updateUrl(href, version) {
  const url = new URL(href)
  url.searchParams.set(UPDATE_PARAM, version)
  return url
}

export function loadedUpdate(href, build) {
  return !!build && new URL(href).searchParams.get(UPDATE_PARAM) === build
}

let activeOperations = 0
export const hasUpdateWork = () => activeOperations > 0

export async function withUpdateWork(action) {
  activeOperations++
  try {
    return await action()
  } finally {
    activeOperations--
  }
}
