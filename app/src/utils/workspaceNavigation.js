import { meetingSections, sectionPath, sections, workspacePath } from '../leadership/amNavigation.js'
import { managementAudits } from './managementAudits.js'
import { adminCategories } from './administration.js'

export function workspaceGroups({ manager, gm, active, preview, maintenance, checklists, resources,
  reports, review, dvt, payroll, site, weekDate, locked, impersonating }) {
  const link = (label, path, extra) => ({ label, path, ...extra })
  const entry = (label, tab) => link(label, '/', { tab, state: { entryTab: tab } })
  const report = id => {
    const item = reports.find(row => row.id === id)
    return item && link(item.label, '/reports', { report: id, state: { report: id } })
  }
  const imports = manager && active
  const leadershipLink = (label, path) => link(label, path, { disabled: locked, state: { weekDate } })
  const meetingSpace = {
    label: 'Meeting Space',
    items: imports
      ? Object.entries(meetingSections).map(([id, label]) => leadershipLink(label, sectionPath(id)))
      : [link('Leadership Briefings', workspacePath)],
  }
  const groups = [
    ['Operations', '/', [
      link('Site Entry', '/'), entry('Daily Log', 'daily'), entry('Snapshot', 'snapshot'),
      site?.show_budget_tracking && entry('Daily Huddle','huddle'), entry('Rollup', 'monthly'),
      site?.show_budget_tracking && entry('Budget Tracking', 'budget'),
      site?.show_ownership_tools && entry('Ownership Log', 'ownership'),
    ]],
    ['Workforce', '/employees', [
      (manager || gm) && link('Employees', '/employees'),
      (manager || gm) && link('Weekly Labor Planner', '/weekly-labor-planner'),
      report('weekly_payroll'),
    ]],
    ['Performance', 'ratings', [
      link('Company overview', '/insights?view=company'),
      link('Market dashboard', '/insights?view=market'),
      link('Location dashboard', '/insights?view=location'),
      active && !preview && (manager || gm) && link('Performance ratings', '/insights?view=ratings'),
      active && !preview && !impersonating && (manager || gm) && link('Manager Performance', '/manager-performance', { disabled: locked }),
      report('sites'), report('team'),
    ]],
    ['Compliance', '/checklists', [
      checklists && link('Manager Checklists', '/checklists'),
      ...(checklists && !preview ? managementAudits.map(audit => link(audit.name, audit.path)) : []),
      checklists && manager && link('Recent checklist messages', '/checklists/messages'),
      report('checklist_compliance'),
    ]],
    ['Leadership', '/am-entry/leadership', [
      gm && active && !preview && link('My Scorecard', '/manager-scorecard'),
      imports && leadershipLink('Budget Targets', '/am-entry'),
      imports && leadershipLink(sections.accountability, sectionPath('accountability')),
      (imports || (gm && active)) && meetingSpace,
      imports && leadershipLink(sections.photos, sectionPath('photos')),
      imports && review && leadershipLink(review.label, review.path),
    ]],
    ['Maintenance', '/maintenance', maintenance && !preview
      ? ['To do', 'Parts needed', 'Downtime', 'Weekly PM', 'Completed'].map(board =>
        link(board, '/maintenance', { board, state: { board } })) : []],
    ['Reports', '/reports', reports.map(item => report(item.id))],
    ['Import Center', '/pos-import-center', imports ? [
      payroll && link('Weekly Payroll', '/import-center/weekly-payroll'),
      link('POS Reports', '/pos-import-center'),
      dvt && link('Official DVT', '/import-center/official-dvt'),
      link('Online Cancellation Requests', '/import-center/online-cancellations'),
      link('Monthly Budget & Goals', '/import-center/monthly-budget'),
    ] : []],
    ['Administration', '/admin', manager ? [
      link('Administration', '/admin'),
      ...adminCategories.map(category => link(category.label, '/admin?category=' + category.id)),
    ] : []],
    ['Resources', '/resources', resources ? [
      link('Resource Library', '/resources'), link('User Guides', '/resources/help'),
    ] : []],
  ]
  return groups.map(([label, icon, items]) => ({
    label, icon, items: items.filter(Boolean), manage: ['Reports','Import Center','Administration','Resources'].includes(label),
  })).filter(group => group.items.length)
}

export function currentGroup(path, query) {
  if (path === '/insights') return !query.get('view') || query.get('view') === 'home' ? '' : 'Performance'
  if (path === '/manager-performance') return 'Performance'
  if (path === '/action-center') return ''
  if (path === '/') return 'Operations'
  if (['/employees', '/weekly-labor-planner'].includes(path)) return 'Workforce'
  if (path.startsWith('/management-audits/') || path.startsWith('/checklists')) return 'Compliance'
  if (path === '/manager-scorecard' || path.startsWith('/am-entry')) return 'Leadership'
  if (path === '/maintenance') return 'Maintenance'
  if (path.startsWith('/admin')) return 'Administration'
  if (path.startsWith('/resources')) return 'Resources'
  if (path.startsWith('/import-center/') || ['/pos-import-center','/sales-reconciliation','/daily-pos-import'].includes(path)) return 'Import Center'
  return 'Reports'
}

export function workspaceDestinations(group) {
  return group.items.flatMap(item => item.items
    ? item.items.map(child => ({ ...child, parent: item.label })) : [item])
}

export function searchWorkspace(groups, value) {
  const terms = value.trim().toLowerCase().split(/\s+/)
  const seen = new Set()
  return groups.flatMap(group => workspaceDestinations(group).filter(item => {
    const key = item.path + JSON.stringify(item.state)
    const text = [group.label, item.parent, item.label].join(' ').toLowerCase()
    if (seen.has(key) || !terms.every(term => text.includes(term))) return false
    seen.add(key)
    return true
  }).map(item => ({ ...item, group: item.parent ? group.label + ' / ' + item.parent : group.label })))
}
