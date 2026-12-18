const titles = {
  company: 'Company overview',
  market: 'Market dashboard',
  location: 'Location dashboard',
  ratings: 'Performance ratings',
}

export function dashboardView(search, profile, managerPreview) {
  const key = new URLSearchParams(search).get('view')
  if (!Object.hasOwn(titles, key)) return 'home'
  if (key === 'ratings' && (managerPreview || profile?.is_active !== true || profile.deleted_at ||
    !['admin', 'store'].includes(profile.role))) return 'home'
  return key
}

export function dashboardHeading(view, profileName, preferredName) {
  if (view !== 'home') return titles[view]
  const first = preferredName.trim() || profileName?.trim().split(/\s+/)[0]
  return first ? 'Welcome ' + first : 'Welcome'
}

// Resolve only from the current reporting list. A saved selection is never
// authority to read a different location or the underlying operational logs.
export function dashboardScope(view, sites, assignedId, marketChoice, locationChoice) {
  const markets = [...new Set(sites.map(site => site.market).filter(Boolean))].sort()
  const assigned = sites.find(site => site.id === assignedId)
  const market = markets.includes(marketChoice) ? marketChoice : assigned?.market || markets[0] || ''
  const location = sites.find(site => site.id === locationChoice) ?? assigned ?? sites[0]
  const visible = view === 'market' ? sites.filter(site => site.market === market && market)
    : view === 'location' ? (location ? [location] : []) : sites
  return { markets, market, location, visible }
}
