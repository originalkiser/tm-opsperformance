import { needsDailyLogs } from '../src/utils/reportReads.js'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'

const source = path => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
const noop = () => null

const CustomerReviews = () => null
function reports(initial, location = {}, role = 'admin', maintenance = false) {
  const report = locationHelpHarness('pages/Reports', {
    supabase: {}, loadCompanyReportingLocations: async () => [], RevenueImpact: noop, useAuth: () => ({ maintenance, profile: { role, is_active: true }, locations: [{ id: 'site', ...location }] }),
    needsDailyLogs, usePayrollAccess: () => null, useComplianceAccess: () => ({ id: 'reviewer', visible: true, reviewer: true }),
    useMemo: callback => callback(), useDarkModeCtx: () => [false],
    useLocation: () => ({ state: { report: initial } }),
    localStorage: { setItem() {} },
    loadSavedDateRange: () => ({ start: '2026-12-01', end: '2026-12-01' }),
    fmtDateRange: () => 'December 1',
    CustomerReviews, OnlineCancellationReport: noop, NavBar: noop, DateSelector: noop, SitePerformanceReport: noop, Link: noop,
    BudgetTrackingReport: noop, OwnershipLogReport: noop, OwnershipScorecardSection: noop,
    adminDestination: () => '/admin', ChecklistCompliance: noop, AreaManagerCompliance: noop, NetworkDayView: noop,
    TeamSalesTable: noop, DailyTrendsSection: noop, DayOfWeekSection: noop, MonthlyRollup: noop,
    TmLoader: noop, supabaseClient: {
      from: () => ({ select: () => ({ in: () => ({ gte: () => ({ lte: () => ({
        order: () => ({ range: async () => ({ data: [] }) }),
      }) }) }) }) }),
    },
    fetchEmployeeLogs: async () => [],
  })
  return report
}

test('Reports preserves the requested hierarchy and groups legacy views under it', () => {
  const report = reports('network', { show_budget_tracking: true, show_ownership_tools: true })
  assert.deepEqual(report.all(node => node.props['data-report-id']).map(node => node.props.children[1].props.children), [
    'Site Performance', 'Team Performance', 'Performance Trends', 'Downtime', 'Revenue Impact', 'Ownership Scorecard', 'Customer Reviews', 'Cancellations', 'Compliance',
  ])
  for (const [section, activeView, views] of [
    ['daily', 'Network Day View', ['Daily Trends', 'Day of Week', 'Daily Snapshot', 'Network Day View']],
    ['team', 'Team Sales', ['Team Sales', 'Monthly Rollup']],
    ['sites', 'Site Performance', ['Site Performance', 'Budget Tracking']],
    ['ownership_scorecard', 'Ownership Scorecard', ['Ownership Scorecard', 'Ownership Log']],
  ]) {
    if (section !== 'daily') report.find(node => node.props['data-report-id'] === section).props.onClick()
    const group = report.find(node => node.props.role === 'group')
    assert.deepEqual(group.props.children.map(node => node.props.children), views)
    assert.equal(group.props.children.find(node => node.props['aria-pressed']).props.children, activeView)
    assert.equal(report.find(node => node.props['data-report-id'] === section).props['aria-pressed'], true)
  }
  report.find(node => node.props['data-report-id'] === 'checklist_compliance').props.onClick()
  assert.ok(report.find(node => node.props.embedded === true))
  const complianceViews = report.find(node => node.props['aria-label'] === 'Compliance views')
  assert.deepEqual(complianceViews.props.children.map(node => node.props.children), [
    'Checklist Compliance', 'Daily Entry', 'Area Manager Daily Market Review',
  ])
  complianceViews.props.children[2].props.onClick()
  assert.ok(report.find(node => node.props.report === true && node.props.access?.reviewer))
  report.unmount()
})

test('reopening an unavailable legacy view falls back to Site Performance', () => {
  const report = reports('ownership_log')
  assert.equal(report.find(node => node.props['data-report-id'] === 'sites').props['aria-pressed'], true)
  assert.equal(report.find(node => node.props['data-report-id'] === 'ownership_scorecard'), undefined)
  assert.equal(report.find(node => node.props.role === 'group'), undefined)
  report.unmount()
})

test('Import Center tabs and existing budget editor require active Admin access', () => {
  const BudgetTargetsTable = () => null
  const PosImportCenter = () => null
  const NavLink = () => null
  const locations = [{ id: 'included', show_budget_tracking: true }, { id: 'disabled' },
    { id: 'excluded', show_budget_tracking: true, exclude_from_reporting: true }]
  for (const [profile, managerPreview, allowed] of [
    [{ role: 'admin', is_active: true }, false, true],
    [{ role: 'store', is_active: true }, false, false],
    [{ role: 'admin', is_active: true }, true, false],
    [{ role: 'admin', is_active: false }, false, false],
    [{ role: 'admin', is_active: true, deleted_at: '2026-12-01' }, false, false],
  ]) {
    const center = locationHelpHarness('pages/ImportCenter', {
      NavLink, BudgetTargetsTable, usePayrollAccess: () => null, useOfficialDvtAccess: () => false, OnlineCancellationImport: noop, PosImportCenter, EditAuditLog: noop, NavBar: noop,
      useMemo: callback => callback(), useAuth: () => ({ profile, locations, managerPreview }),
    }, { monthlyBudget: true })
    assert.deepEqual(center.all(node => node.type === NavLink).map(node => node.props.to),
      allowed ? ['/pos-import-center', '/import-center/online-cancellations', '/import-center/monthly-budget'] : [])
    const budget = center.find(node => node.type === BudgetTargetsTable)
    assert.equal(Boolean(budget), allowed)
    if (allowed) assert.deepEqual(budget.props.locations.map(location => location.id), ['included'])
    center.props({ monthlyBudget: false })
    assert.equal(Boolean(center.find(node => node.type === PosImportCenter)), allowed)
    center.unmount()
  }
  const app = source('App.jsx')
  assert.match(app, /path="\/pos-import-center" element=\{<ProtectedRoute><ManagerRoute><ImportCenter \/>/)
  assert.match(app, /path="\/import-center\/monthly-budget" element=\{<ProtectedRoute><ManagerRoute><ImportCenter monthlyBudget \/>/)
  assert.match(app, /path="\/checklist-compliance" element=\{<ProtectedRoute><ChecklistCompliance \/>/)
})

test('Admin and Store can open Customer Reviews inside Reports with its own filters', () => {
  for (const role of ['admin', 'store']) {
    const report = reports('customer_reviews', {}, role)
    assert.ok(report.find(node => node.type === CustomerReviews && node.props.embedded))
    const button = () => report.find(node => node.props['data-report-id'] === 'customer_reviews')
    assert.equal(button().props['aria-pressed'], true)
    report.find(node => node.props['data-report-id'] === 'online_cancellations').props.onClick()
    assert.equal(report.find(node => node.type === CustomerReviews), undefined)
    button().props.onClick()
    assert.ok(report.find(node => node.type === CustomerReviews))
    report.unmount()
  }
})

test('revenue impact is available to admins and facilities, hidden from ordinary store accounts', () => {
  for (const [role, maintenance, visible] of [['admin',false,true],['store',false,false],['store',true,true]]) {
    const report=reports('revenue_impact',{},role,maintenance)
    assert.equal(!!report.find(n=>n.props['data-report-id']==='revenue_impact' && n.props['aria-pressed']),visible)
    report.unmount()
  }
})
