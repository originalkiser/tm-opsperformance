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
