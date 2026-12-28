const reportSections = [
  { id: 'sites', label: 'Site Performance', views: ['sites', 'budget', 'bloom'] },
  { id: 'comparison', label: 'Performance Comparison', views: ['comparison'] },
  { id: 'team', label: 'Team Performance', views: ['team', 'monthly'] },
  { id: 'daily', label: 'Performance Trends', views: ['daily', 'dow', 'snapshot', 'network'] },
  { id: 'downtime', label: 'Downtime', views: ['downtime'] },
  { id: 'revenue_impact', label: 'Revenue Impact', icon: '$', views: ['revenue_impact'] },
  { id: 'ownership_scorecard', label: 'Ownership Scorecard', views: ['ownership_scorecard', 'manager_scorecard', 'ownership_log'] },
  { id: 'customer_reviews', label: 'Customer Reviews', views: ['customer_reviews'], icon: '★' },
  { id: 'weekly_payroll', label: 'Weekly Payroll', icon: '◷', views: ['weekly_payroll'] },
  { id: 'online_cancellations', label: 'Cancellations', views: ['online_cancellations'] },
  { id: 'checklist_compliance', label: 'Compliance', views: ['checklist_compliance', 'daily_entry_compliance', 'area_manager_compliance'], icon: '✓' },
]

// Use the same eligibility rules in the sidebar and the report page.
export function reportAllowed(id, { profile, managerPreview, maintenance, payrollScope, locations }) {
  const store = profile?.role === 'store'
  if (id === 'weekly_payroll') return !!payrollScope && !managerPreview && (!store || (!maintenance && !!profile.location_id))
  if (store) return ['sites', 'comparison', 'online_cancellations', 'customer_reviews'].includes(id)
    || (id === 'revenue_impact' && maintenance && !managerPreview)
  if (profile?.role !== 'admin') return false
  if (['ownership_scorecard', 'manager_scorecard', 'ownership_log'].includes(id)) return locations.some(site => site.show_ownership_tools)
  if (id === 'bloom') return !!profile.is_active && !profile.deleted_at && !managerPreview && locations.some(site => site.market)
  if (id === 'budget') return locations.some(site => site.show_budget_tracking)
  return true
}

export function sectionsFor(access) {
  return reportSections.filter(section => reportAllowed(section.id, access))
}

// Preferences can change the order, never the set of authorized reports.
export function orderedReports(sections, order) {
  if (!Array.isArray(order)) return sections
  const remaining = new Map(sections.map(section => [section.id, section]))
  const result = []
  for (const id of order) {
    if (remaining.has(id)) result.push(remaining.get(id))
    remaining.delete(id)
  }
  return [...result, ...remaining.values()]
}

export function moveReport(sections, index, step, order) {
  const ids = sections.map(item => item.id)
  const target = index + step
  if (!ids[index] || !ids[target]) return order
  ;[ids[index], ids[target]] = [ids[target], ids[index]]
  // Keep hidden or still-loading choices (e.g. payroll) in their saved slots.
  const visible = new Set(ids)
  let next = 0
  return orderedReports(reportSections, order).map(({ id }) => visible.has(id) ? ids[next++] : id)
}
