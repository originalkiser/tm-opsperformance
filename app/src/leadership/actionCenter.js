// Overdue work first, then the nearest due date.
export function orderedActions(items) {
  const overdue = item => item.today > item.due_date
  return [...items].sort((a, b) => overdue(b) - overdue(a) || a.due_date.localeCompare(b.due_date) || String(a.id).localeCompare(String(b.id)))
}

// Site totals keep the page short. Photos themselves stay in Flagged Photos.
export function flagGroups(photos) {
  const sites = new Map()
  for (const photo of photos) {
    const site = sites.get(photo.location_id) ??
      { id: photo.location_id, name: photo.location_name, market: photo.market, count: 0, oldest: photo.period_date }
    site.count++
    if (photo.period_date < site.oldest) site.oldest = photo.period_date
    sites.set(photo.location_id, site)
  }
  return [...sites.values()].sort((a, b) => a.oldest.localeCompare(b.oldest) || a.name.localeCompare(b.name))
}

// Sources name a site by id, code or name, and market-wide items by market.
export function marketLookup(locations) {
  const markets = new Map()
  for (const site of locations) {
    if (!site.market) continue
    for (const key of [site.id, site.site_code, site.name, site.market]) if (key) markets.set(key, site.market)
  }
  return (...keys) => keys.map(key => markets.get(key)).find(Boolean) ?? null
}

// Each choice is a set of markets. A manager covers every market currently assigned.
export function areaChoices(locations, assignments, day) {
  const markets = [...new Set(locations.filter(site => site.market && !site.exclude_from_reporting).map(site => site.market))].sort()
  const managers = new Map()
  for (const row of assignments) {
    if (row.starts_on > day || (row.ends_before && row.ends_before <= day)) continue
    const manager = managers.get(row.account_id) ?? { id: 'manager:' + row.account_id, label: row.name || 'Unnamed', markets: [] }
    if (!manager.markets.includes(row.market)) manager.markets.push(row.market)
    managers.set(row.account_id, manager)
  }
  return {
    markets: markets.map(market => ({ id: 'market:' + market, label: market, markets: [market] })),
    managers: [...managers.values()].sort((a, b) => a.label.localeCompare(b.label)),
  }
}
