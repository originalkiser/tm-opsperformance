import test from 'node:test'
import assert from 'node:assert/strict'
import { buildStatus, mergeSettings } from '../src/utils/appVersions.js'
import { availableAdminTools } from '../src/utils/administration.js'

test('version monitor distinguishes outdated, unreported and unverifiable records', () => {
  const latest = '1797086024367'
  assert.equal(buildStatus(latest, latest), 'Current')
  assert.equal(buildStatus('1797085024367', latest), 'Outdated')
  assert.equal(buildStatus(null, latest), 'Not reported')
  assert.equal(buildStatus(latest, null), 'Unverified')
  assert.equal(availableAdminTools(false).some(t => t.id === 'app-versions'), false)
  assert.equal(availableAdminTools(true).some(t => t.id === 'app-versions'), true)
})

test('a simultaneous column change survives version reporting, unchanged builds skip writes', async () => {
  let settings = { columns: ['a'] }, writes = 0
  const client = { from(table) {
    assert.equal(table, 'user_profiles')
    let patch, match
    return {
      select() { return this },
      eq(key, value) {
        if (key === 'id') assert.equal(value, 'me')
        if (key === 'settings') match = value
        return this
      },
      single: async () => ({ data: { settings } }),
      update(value) { writes++; patch = value.settings; return this },
      async maybeSingle() {
        if (writes === 1) settings = { columns: ['b'] }
        if (JSON.stringify(settings) !== match) return { data: null }
        settings = patch
        return { data: { id: 'me' } }
      },
    }
  } }
  await mergeSettings(client, 'me', { appBuild: '1797086024367' })
  await mergeSettings(client, 'me', { appBuild: '1797086024367' })
  assert.equal(writes, 2)
  assert.deepEqual(settings, { columns: ['b'], appBuild: '1797086024367' })
})

test('report filters the signed-in user and matches the original JSON in the Supabase request', async () => {
  const { createClient } = await import('@supabase/supabase-js')
  const settings = { order: ['site', 'sales'] }
  let updated = false
  const client = createClient('https://example.invalid', 'fixture', {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (url, init) => {
      const params = new URL(url).searchParams
      assert.equal(params.get('id'), 'eq.me')
      if (init.method === 'PATCH') {
        assert.equal(params.get('settings'), 'eq.' + JSON.stringify(settings))
        assert.deepEqual(JSON.parse(init.body), { settings: { ...settings, appBuild: '1797086024367' } })
        updated = true
        return Response.json([{ id: 'me' }])
      }
      return Response.json({ settings })
    } },
  })
  await mergeSettings(client, 'me', { appBuild: '1797086024367' })
  assert.ok(updated)
})
