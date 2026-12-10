import assert from 'node:assert/strict'
import test from 'node:test'
import { formatSubmissionAge, hourlySubmissionStatus, readSiteHealthSubmissions } from '../src/utils/siteHealth.js'

test('reads the latest manual submission independently for twenty locations', async () => {
  const sites = Array.from({ length: 20 }, (_, id) => ({ id }))
  const queries = []
  const client = { from: table => {
    assert.equal(table, 'daily_logs')
    return { select: fields => {
      assert.equal(fields, 'updated_at')
      return { eq: (column, id) => {
        assert.equal(column, 'location_id')
        queries.push(id)
        return { not: (...filter) => {
          assert.deepEqual(filter, ['updated_at', 'is', null])
          return { order: (column, options) => {
            assert.equal(column, 'updated_at')
            assert.equal(options.ascending, false)
            return { limit: max => {
              assert.equal(max, 1)
              return { maybeSingle: async () => id === 19 ? { error: { code: '57014' } } :
                id === 18 ? { data: null } : { data: { updated_at: '2026-12-10T15:04:00Z' } } }
            } }
          } }
        } }
      } }
    } }
  } }
  const rows = await readSiteHealthSubmissions(client, sites)
  assert.deepEqual(queries, sites.map(site => site.id))
  assert.equal(rows.filter(row => row.updatedAt).length, 18)
  assert.deepEqual(rows[18], { locationId: 18, updatedAt: null, unavailable: false })
  assert.deepEqual(rows[19], { locationId: 19, updatedAt: null, unavailable: true })
})

test('distinguishes missing, failed and stale submissions using the existing two-hour threshold', () => {
  const now = new Date('2026-12-10T17:04:00Z')
  const exact = { updatedAt: '2026-12-10T15:04:00Z' }
  const older = { updatedAt: '2026-12-10T15:00:00Z' }
  assert.equal(hourlySubmissionStatus(exact, true, now).stale, false)
  assert.equal(hourlySubmissionStatus(older, true, now).stale, true)
  assert.equal(formatSubmissionAge(hourlySubmissionStatus(older, true, now).age), '2h 4m')
  assert.equal(hourlySubmissionStatus(older, false, now).stale, false)
  assert.equal(hourlySubmissionStatus(null, true, now).stale, true)
  assert.equal(formatSubmissionAge(hourlySubmissionStatus({ updatedAt: 'invalid' }, true, now).age), null)
  assert.equal(hourlySubmissionStatus({ unavailable: true }, true, now).stale, false)
})
