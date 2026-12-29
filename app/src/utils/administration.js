export const adminCategories = [
  { id: 'locations', label: 'Locations & Cash Management' },
  { id: 'budget', label: 'Budget & Performance Configuration' },
  { id: 'checklists', label: 'Checklists & Audits' },
  { id: 'people', label: 'People & Access' },
  { id: 'system', label: 'System Settings' },
]

export const adminTools = [
  { id: 'locations', category: 'locations', name: 'Location settings', scope: 'Per Location', description: 'Manage markets, site email, time zones, reporting visibility, operating hours overrides, shared employees and feature switches.', aliases: 'downtime budget ownership thresholds opportunities formula partner location share employees' },
  { id: 'cash-on-hand', category: 'locations', name: 'Cash on Hand', scope: 'Per Location', description: 'Set a verified fixed cash amount and effective business date, and review its history.', aliases: 'drawer float till cash reconciliation' },
  { id: 'holiday-hours', category: 'locations', name: 'Holiday & Special Hours', scope: 'Global', description: 'Manage closed days, early closings and delayed openings for a date by network, market or location.', aliases: 'closure dates late opening early close Christmas Thanksgiving holiday hours' },
  { id: 'operating-hours', category: 'locations', name: 'Operating hours', scope: 'Global', description: 'Set standard and winter hours used by locations without overrides.', aliases: 'opening closing schedule' },
  { id: 'budget_tracking', category: 'budget', name: 'Historical MTD Starting Balances', scope: 'Per Location', description: 'Manage historical revenue opening balances and review balance changes.', aliases: 'starting balance revenue cutoff' },
  { id: 'budget-labels', category: 'budget', name: 'Budget Tracker Labels', scope: 'Global', description: 'Edit or restore Budget Tracker field labels and help text.', aliases: 'budget labels wording helper text', restricted: true },
  { id: 'performance-settings', category: 'budget', name: 'Location performance settings', scope: 'Per Location', description: 'Open Location settings for performance thresholds, opportunities formulas, and Budget Tracking or Ownership Tools switches.', aliases: 'conversion p-mix thresholds scoring', tool: 'locations' },
  { id: 'budget-targets', category: 'budget', name: 'Budget targets and workbook import', scope: 'Site and Month', description: 'Open Budget Targets to manage site targets or import a monthly budget workbook.', aliases: 'goals monthly import spreadsheet', path: '/am-entry' },
  { id: 'checklist-qr', category: 'checklists', name: 'Checklist QR access', scope: 'Per Location', description: 'Check, create, replace, or revoke a store’s guest checklist link.', aliases: 'qr code guest store access rotate revoke' },
  { id: 'management-audit-qr', category: 'checklists', name: 'Management Audit QR codes', scope: 'Global', description: 'View, download, and print the sign-in QR codes for the Monthly Site Assessment and Quarterly Safety Audit.', aliases: 'qr code monthly quarterly customer journey safety auditor' },
  { id: 'area-manager-compliance', category: 'checklists', name: 'Area Manager Daily Market Review', scope: 'Global', path: '/admin/area-manager-compliance', description: 'Configure market assignments, checklist questions and deadlines.', aliases: 'area manager compliance deadlines market assignments', restricted: true },
  { id: 'checklist-templates', category: 'checklists', name: 'Checklist and audit templates', scope: 'Global', description: 'Edit, preview, and publish template drafts or see version history.', aliases: 'checklist templates management audits questions photos', restricted: true },
  { id: 'users', category: 'people', name: 'User accounts', scope: 'Per Account', description: 'Manage roles, site assignments, email, password resets, and account status.', aliases: 'permissions access deactivate reactivate delete restore super admin' },
  { id: 'add_user', category: 'people', name: 'Add user', scope: 'Per Account', description: 'Create an account and issue its temporary password.', aliases: 'new user invite create account' },
  { id: 'employees', category: 'people', name: 'Employee roster administration', scope: 'Per Location', description: 'Add employees and manage roster activation by site.', aliases: 'staff employee roster' },
  { id: 'employee-mapping', category: 'people', name: 'Historical employee name mapping', scope: 'Per Location', description: 'Open Employees to review historical name mappings.', aliases: 'roster historical aliases duplicate names', path: '/employees', section: 'history' },
  { id: 'downtime', category: 'system', name: 'Downtime reasons and history', scope: 'Global', description: 'Maintain reason categories, review downtime history and restore cancelled events.', aliases: 'downtime reasons history' },
  { id: 'app-versions', category: 'system', name: 'App Versions', scope: 'Super Admin', description: 'Check reported versions for active accounts and find outdated apps.', aliases: 'update monitor version users', restricted: true },
  { id: 'jotform', category: 'system', name: 'Jotform integration', scope: 'Global', description: 'Configure the downtime form and field mappings.', aliases: 'jotform downtime integration' },
  { id: 'resources', category: 'system', name: 'Resource library administration', scope: 'Global', description: 'Open Resources to manage shared folders, PDFs, and document details.', aliases: 'resource catalog document file upload', path: '/resources' },
]

export function availableAdminTools(canEditConfiguration) {
  return adminTools.filter(tool => !tool.restricted || canEditConfiguration)
}

export function findAdminTools(tools, query) {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return tools.filter(({ name, description, aliases }) => {
    const searchable = `${name} ${description} ${aliases}`.toLowerCase()
    return terms.every(term => searchable.includes(term))
  })
}

export function adminDestination(tool, site) {
  const params = new URLSearchParams({ tool })
  if (site) params.set('site', site)
  return `/admin?${params}`
}

export function scopedAdminSite(locations, requested) {
  return locations.find(location => location.id === requested)?.id || ''
}
