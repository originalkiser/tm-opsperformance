import test from 'node:test'
import assert from 'node:assert/strict'
import { estimateDowntimeImpact } from '../src/utils/downtimeImpact.js'
import { addDays } from '../src/utils/laborPlanner.js'

const site = { id: 'site', timezone: 'America/New_York' }
const outage = { scope: 'Site', status: 'resolved', started_at: '2026-12-05T14:30:00Z', ended_at: '2026-12-05T15:00:00Z' }
const dates = Array.from({ length: 8 }, (_, i) => addDays('2026-12-05', -7 * (i + 1)))
const rows = dates.flatMap((log_date, index) => [
  { log_date, time_slot: '09:00:00', total_washes: 20, member_washes: 10, opportunities: 12 },
  { log_date, time_slot: '10:00:00', total_washes: index === 7 ? 450 : 34, member_washes: 16, opportunities: 22 },
  { log_date, time_slot: '20:00:00', total_washes: 100, member_washes: 60 },
])
const pos = dates.map(business_date => ({ business_date, document: { quality: { revenueStatus: 'supported' },
  metrics: { retail: 40000, washes: 100, redemptions: 60 } } }))
const input = { rows, pos, outages: [], closures: [] }

test('uses comparable site-local hourly deltas and independent verified retail prices', () => {
  assert.deepEqual(estimateDowntimeImpact(outage, site, input), { retail: 4, member: 3, opportunities: 5, revenue: 40 })
  assert.equal(estimateDowntimeImpact(outage, site, { ...input, pos: [] }).revenue, null)
})

test('excluded outages and closures can leave insufficient evidence', () => {
  const closures = dates.slice(0, 3).map(day => ({ day, location_id: site.id }))
  const outages = [{ started_at: dates[3] + 'T14:00:00Z', ended_at: dates[3] + 'T15:00:00Z' }]
  assert.deepEqual(estimateDowntimeImpact(outage, site, { ...input, closures, outages }),
    { retail: null, member: null, opportunities: null, revenue: null })
  assert.equal(estimateDowntimeImpact({ ...outage, scope: 'Lane' }, site, input).retail, null)
})
