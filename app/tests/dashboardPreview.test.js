import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { dashboardBoundary, dashboardPreviewEnabled, dashboardPreviewPlugin } from '../preview/build.js'
import { authConfigured, sites, supabase } from '../preview/data.js'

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
