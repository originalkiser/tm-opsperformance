const reportSections = [
  { id: 'sites', label: 'Site Performance', views: ['sites', 'budget'] },
  { id: 'team', label: 'Team Performance', views: ['team', 'monthly'] },
  { id: 'daily', label: 'Performance Trends', views: ['daily', 'dow', 'snapshot', 'network'] },
  { id: 'downtime', label: 'Downtime', views: ['downtime'] },
  { id: 'revenue_impact', label: 'Revenue Impact', icon: '$', views: ['revenue_impact'] },
  { id: 'ownership_scorecard', label: 'Ownership Scorecard', views: ['ownership_scorecard', 'ownership_log'] },
  { id: 'customer_reviews', label: 'Customer Reviews', views: ['customer_reviews'], icon: '★' },
  { id: 'weekly_payroll', label: 'Weekly Payroll', icon: '◷', views: ['weekly_payroll'] },
  { id: 'online_cancellations', label: 'Cancellations', views: ['online_cancellations'] },
  { id: 'checklist_compliance', label: 'Compliance', views: ['checklist_compliance', 'daily_entry_compliance', 'area_manager_compliance'], icon: '✓' },
]

// Use the same eligibility rules in the sidebar and the report page.
export function reportAllowed(id, { profile, managerPreview, maintenance, payrollScope, locations }) {
  const store = profile?.role === 'store'
  if (id === 'weekly_payroll') return !!payrollScope && !managerPreview && (!store || (!maintenance && !!profile.location_id))
  if (store) return ['sites', 'online_cancellations', 'customer_reviews'].includes(id)
    || (id === 'revenue_impact' && maintenance && !managerPreview)
  if (profile?.role !== 'admin') return false
  if (id === 'ownership_scorecard' || id === 'ownership_log') return locations.some(site => site.show_ownership_tools)
  if (id === 'budget') return locations.some(site => site.show_budget_tracking)
  return true
}

export function sectionsFor(access) {
  return reportSections.filter(section => reportAllowed(section.id, access))
}
