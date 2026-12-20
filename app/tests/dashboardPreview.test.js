import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { dashboardBoundary, dashboardPreviewEnabled, dashboardPreviewPlugin } from '../preview/build.js'
import { authConfigured, setPreviewRole, sites, supabase } from '../preview/data.js'
import { areaRows } from '../src/utils/dashboardAreaCompliance.js'
import { isRequiredPeriod } from '../src/leadership/areaManagerComplianceScoring.js'

const feature = { CF_PAGES: '1', CF_PAGES_BRANCH: 'feature/dashboard-performance-overview' }

test('only an unconfigured Cloudflare Pages feature build can select the sample entry', () => {
  assert.equal(dashboardPreviewEnabled('build', {}, feature), true)
  for (const branch of ['main', 'other', 'feature/other', 'feature/', '', undefined]) {
    assert.equal(dashboardPreviewEnabled('build', {}, { ...feature, CF_PAGES_BRANCH: branch }), false)
  }
  assert.equal(dashboardPreviewEnabled('serve', {}, feature), false)
  assert.equal(dashboardPreviewEnabled('build', {}, { ...feature, CF_PAGES: '0' }), false)
  for (const key of ['VITE_SUPABASE_URL', 'VITE_SUPABASE_PUBLISHABLE_KEY', 'VITE_SUPABASE_ANON_KEY']) {
    assert.equal(dashboardPreviewEnabled('build', { [key]: 'configured' }, feature), false)
  }
})

test('production and sample bundles reject each other’s modules, including lazy imports', () => {
  const check = (preview, module) => dashboardBoundary(preview).generateBundle.call({
    getModuleIds: () => [fileURLToPath(new URL('../' + module, import.meta.url))],
    error(message) { throw new Error(message) },
  })
  for (const source of ['src/lib/supabase.js', 'src/App.jsx', 'src/contexts/AuthContext.jsx', 'node_modules/@supabase/supabase-js/index.js']) {
    assert.throws(() => check(true, source), /connected application/)
    check(false, source)
  }
  for (const source of ['preview/main.jsx', 'preview/data.js', 'preview/LoginPreview.jsx']) {
    assert.throws(() => check(false, source), /dashboard preview/)
    check(true, source)
  }
})

test('sample entry blocks network and form submissions in both HTML and HTTP response policy', () => {
  const plugin = dashboardPreviewPlugin()
  const { html, tags } = plugin.transformIndexHtml.handler(readFileSync(new URL('../index.html', import.meta.url), 'utf8'))
  assert.match(html, /preview\/main\.jsx/)
  assert.doesNotMatch(html, /src\/main\.jsx/)
  const headers = []
  plugin.generateBundle.call({ emitFile(asset) { headers.push(asset) } })
  for (const policy of [tags[0].attrs.content, headers[0].source]) {
    assert.match(policy, /connect-src 'none'/)
    assert.match(policy, /form-action 'none'/)
    assert.doesNotMatch(policy, /https?:/)
  }
})

test('sample reads stay scoped and paginated, with no login or mutation API', async () => {
  assert.equal(authConfigured, false)
  assert.equal(supabase.auth, undefined)
  const table = supabase.from('daily_logs')
  assert.equal(table.insert, undefined)
  assert.equal(table.update, undefined)
  assert.equal(table.delete, undefined)
  const { data, count } = await table.select('*').in('location_id', [sites[0].id]).order('id').range(0, 4)
  assert.equal(data.length, 5)
  assert.ok(count > data.length)
  assert.ok(data.every(row => row.location_id === sites[0].id))
  const report = await supabase.rpc('dashboard_dvt', { p_locations: [sites[0].id] })
  assert.deepEqual(report.data.sites.map(site => site.location_id), [sites[0].id])
})

test('preview switches compliance scope using the selected account, including sign out', async t => {
  t.after(() => setPreviewRole(null))
  const date = sites[0].local_today
  const read = payload => supabase.rpc('read_area_manager_compliance', { payload }).data
  const access = () => read({ mode: 'access' })
  const report = filters => read({ mode: 'report', cadence: 'daily', from: date, through: date, ...filters })
  const checklist = () => supabase.rpc('get_checklist_compliance', { p_start: date, p_end: date }).data
  setPreviewRole('admin')
  assert.deepEqual(access(), { reviewer: true, assigned: true })
  const company = checklist()
  assert.equal(company.locations.length, 8)
  assert.equal(company.submissions.length, 13)
  assert.equal(report({ market: 'MS/MO' })[0].account_id, 'sample-admin')
  assert.deepEqual(report({ from: '2099-01-01', through: '2099-01-01' }), [])
  const cards = areaRows(report(), { id: 'sample-admin', reviewer: true })
  assert.deepEqual(cards.map(card => card.market), ['MS/MO', 'North', 'South'])
  assert.deepEqual(cards.map(card => card.status), isRequiredPeriod('daily', date)
    ? ['complete', 'overdue', 'late'] : ['complete', 'weekend', 'complete'])

  setPreviewRole('area')
  assert.deepEqual(access(), { reviewer: false, assigned: true })
  assert.deepEqual(report().map(row => row.account_id), ['sample-area'])
  assert.deepEqual(report({ account: 'sample-admin' }), [])
  const assigned = checklist()
  assert.deepEqual(assigned.locations, company.locations.filter(site => site.market === 'North'))
  assert.deepEqual(assigned.locations.map(site => site.site_code), ['9003', '9007'])
  assert.deepEqual(assigned.submissions, company.submissions.filter(row =>
    assigned.locations.some(site => site.id === row.location_id)))
  assert.deepEqual(assigned.submissions.map(row => row.template_key), ['opening', 'midday', 'opening'])

  setPreviewRole('store')
  assert.deepEqual(access(), { reviewer: false, assigned: false })
  assert.deepEqual(report(), [])
  assert.deepEqual(checklist().locations, [sites[0]])
  assert.deepEqual(checklist().submissions, company.submissions.filter(row => row.location_id === sites[0].id))

  setPreviewRole(null)
  assert.deepEqual(access(), { reviewer: false, assigned: false })
  assert.deepEqual(report(), [])
  assert.deepEqual(checklist().locations, [])
  assert.deepEqual(checklist().submissions, [])
})
