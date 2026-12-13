import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

test('maintenance and impact ignore cancelled outages and carry only active open events', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261213180000_exclude_cancelled_downtime.sql', import.meta.url), 'utf8')
  const db = new DatabaseSync(':memory:')
  // Integer day offsets exercise the actual date predicates without production data.
  for (const tag of ['$b$', '$i$']) {
    const filter = sql.split(tag)[1]
    const rows = db.prepare(`
      with d(location_id,status,started_at,ended_at) as (values
        (1,'cancelled',2,null),(1,'cancelled',102,103),(1,'active',1,null),
        (1,'resolved',90,101),(1,'resolved',80,90),(1,'resolved',99,null)),
        l(id,p_week,p_start,p_end) as (values(1,100,100,106))
      select started_at from d cross join l ${filter} order by started_at
    `).all()
    assert.deepEqual(rows.map(r => r.started_at), tag === '$b$' ? [1,90] : [1,80,90])
  }
  db.close()
})
