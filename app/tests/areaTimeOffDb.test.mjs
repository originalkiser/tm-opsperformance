import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('Area Managers schedule their own PTO, which flags daily reviews and never blocks them', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema configuration_private; create schema checklist_private;
    grant usage on schema public, auth to authenticated;
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.actor',true),'')::uuid $$;
    create table user_profiles(id uuid primary key, name text, email text, is_active boolean, deleted_at timestamptz);
    create function configuration_private.is_super_admin(p uuid) returns boolean language sql stable as $$ select p=md5('super')::uuid $$;
    create function checklist_private.can_read_submission(uuid) returns boolean language sql as $$ select true $$;
    create function checklist_private.period_start(text,date) returns date language sql as $$ select $2 $$;
    create table checklist_submissions(id uuid,location_id uuid,template_key text,period_date date,submitted_at timestamptz,status text);
    create table locations(id uuid primary key,name text,site_code text,market text,timezone text,exclude_from_reporting boolean,show_budget_tracking boolean,show_ownership_tools boolean);
    insert into user_profiles select md5(n)::uuid,n,n,true,null from unnest(array['super','am','other','gm']) n;
    insert into locations values(md5('s')::uuid,'Site','1','East','America/New_York',false,true,true);
  `)
  await db.exec(await migration('20261207010100_area_manager_compliance'))
  await db.exec(await migration('20261222020000_daily_market_review_deadline'))
  await db.exec(await migration('20270101171000_area_manager_time_off'))
  await db.exec(`insert into am_compliance_private.assignments(account_id,market,timezone,starts_on)
    select md5(n)::uuid,'East','America/New_York',date '2026-01-01' from unnest(array['am','other']) n`)
  const as = async (who, run) => {
    await db.query(`select set_config('test.actor',md5($1)::uuid::text,false)`, [who])
    await db.exec('set role authenticated')
    try { return await run() } finally { await db.exec('reset role') }
  }
  const call = (who, payload) => as(who, async () => (await db.query('select write_area_manager_time_off($1) r', [JSON.stringify(payload)])).rows[0].r)
  const list = who => as(who, async () => (await db.query('select read_area_manager_time_off() r')).rows[0].r)
  const read = (who, payload) => as(who, async () => (await db.query('select read_area_manager_compliance($1) r', [JSON.stringify(payload)])).rows[0].r)
  const { rows: [{ today }] } = await db.query(`select (now() at time zone 'America/New_York')::date::text today`)
  const day = n => { const d = new Date(today + 'T12:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) }
  const { rows: [{ id: other }] } = await db.query(`select md5('other')::uuid id`)

  let rows = await call('am', { mode: 'add', from: day(1), through: day(5) })
  assert.deepEqual(rows.map(r => [r.name, r.starts_on, r.ends_on]), [['am', day(1), day(5)]])
  await assert.rejects(call('am', { mode: 'add', from: day(5), through: day(7) }), /overlap/)
  await assert.rejects(call('am', { mode: 'add', from: day(-1), through: day(-1) }), /before that day's review deadline/)
  await assert.rejects(call('am', { mode: 'add', from: day(9), through: day(8) }), /first and last day/)
  await assert.rejects(call('am', { mode: 'add', account: other, from: day(9), through: day(9) }), /your own PTO/)
  await assert.rejects(call('gm', { mode: 'add', from: day(9), through: day(9) }), /assignment is required/)
  assert.deepEqual(await list('other'), [])
  await assert.rejects(call('other', { mode: 'cancel', id: rows[0].id }), /unavailable/)
  await assert.rejects(as('am', () => db.query('select * from am_compliance_private.time_off')), /permission denied/)
  await call('am', { mode: 'cancel', id: rows[0].id })
  assert.deepEqual(await list('am'), [])

  // A Super Admin can enter PTO for anyone, including days already passed.
  rows = await call('super', { mode: 'add', account: other, from: day(-2), through: day(2) })
  const report = async cadence => (await read('super', { mode: 'report', cadence, from: day(-3), through: day(0) }))
  const flags = (await report('daily')).filter(r => r.name === 'other').map(r => [r.first_day, r.time_off])
  assert.deepEqual(flags, [[day(0), true], [day(-1), true], [day(-2), true], [day(-3), false]])
  assert.ok((await report('daily')).filter(r => r.name === 'am').every(r => r.time_off === false))
  assert.ok((await report('weekly')).every(r => r.time_off === false))

  // The review stays open and can still be saved during PTO.
  const assignment = (await report('daily')).find(r => r.name === 'other').id
  const workspace = await read('other', { mode: 'workspace', assignment, cadence: 'daily', date: today })
  assert.deepEqual([workspace.time_off, workspace.editable], [true, true])
  const saved = await as('other', () => db.query('select write_area_manager_compliance($1) r', [JSON.stringify({
    mode: 'save', assignment, cadence: 'daily', date: today, revision: 0, answers: { 1: { status: 'complete' } } })]))
  assert.equal(saved.rows[0].r.revision, 1)

  // Returning early keeps the days already taken.
  rows = await call('other', { mode: 'cancel', id: rows[0].id })
  assert.deepEqual(rows.map(r => [r.starts_on, r.ends_on]), [[day(-2), day(-1)]])
  await assert.rejects(call('other', { mode: 'cancel', id: rows[0].id }), /Only a Super Admin/)
  assert.deepEqual(await call('super', { mode: 'cancel', id: rows[0].id }), [])
  // Only PTO on every weekday excuses a weekly checklist. Split entries count together.
  const weekOff = async (from, through) => {
    await db.exec('delete from am_compliance_private.time_off')
    for (const [a, b] of [].concat(from).map((x, i) => [x, [].concat(through)[i]])) {
      await db.query(`insert into am_compliance_private.time_off(account_id,starts_on,ends_on,created_by) values($1,$2,$3,$1)`, [other, a, b])
    }
    return (await db.query(`select array(select am_compliance_private.period_time_off($1,c,date '2026-12-06') from unnest(array['weekly','monthly']) c) r`, [other])).rows[0].r
  }
  assert.deepEqual(await weekOff('2026-12-07', '2026-12-11'), [true, false])
  assert.deepEqual(await weekOff('2026-12-07', '2026-12-10'), [false, false])
  assert.deepEqual(await weekOff('2026-12-08', '2026-12-14'), [false, false])
  assert.deepEqual(await weekOff(['2026-12-07', '2026-12-10'], ['2026-12-09', '2026-12-11']), [true, false])
  const week = (await read('super', { mode: 'report', cadence: 'weekly', from: '2026-12-06', through: '2026-12-19' })).filter(r => r.name === 'other')
  assert.deepEqual(week.map(r => [r.first_day, r.time_off]), [['2026-12-13', false], ['2026-12-06', true]])

  const { rows: [{ n }] } = await db.query(`select count(*)::int n from am_compliance_private.audit where event like 'time off%'`)
  assert.equal(n, 5)
})
