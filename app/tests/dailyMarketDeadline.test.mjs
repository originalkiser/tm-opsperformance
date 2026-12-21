import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('market-local evening deadline updates drafts and preserves signed and historical records', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  const base = await migration('20261207010100_area_manager_compliance')
  await db.exec(`
    create table public.user_profiles(id uuid primary key);
    create table public.locations(market text,timezone text,exclude_from_reporting boolean,show_budget_tracking boolean,show_ownership_tools boolean);
    create schema am_compliance_private;
    set search_path=am_compliance_private,public;
    ${base.slice(base.indexOf('create table am_compliance_private.assignments'),base.indexOf('create table am_compliance_private.actions'))}
    insert into user_profiles values(gen_random_uuid());
    insert into assignments(account_id,market,timezone,starts_on)
      select id,z,z,date '2026-01-01' from user_profiles cross join unnest(array['America/Chicago','America/New_York']) z;
    insert into versions(cadence,effective_on,questions,deadline_day,deadline_time)
      values ('daily','2000-01-01','[{"id":1,"schedule":"morning"},{"id":2}]',1,'23:59:59'),
             ('weekly','2000-01-01','[{"id":1}]',7,'17:00');
    insert into reviews(assignment_id,version_id,period_start,due_at,timing,answers,submitted_at,signature)
      select a.id,v.id,d,'2026-12-22 05:59Z','{}',
        '{"1":{"completed_at":"2026-12-21T20:00:00Z","timing_status":"late"},"2":{"status":"action_required"}}',
        case when a.market='America/New_York' then now() end,
        case when a.market='America/New_York' then 'signed' end
      from assignments a cross join versions v cross join unnest(array[date '2026-12-20',date '2026-12-21']) d;
  `)
  await db.exec(await migration('20261222020000_daily_market_review_deadline'))
  const {rows} = await db.query(`select due_at,timing,answers from reviews where timing <> '{}'::jsonb`)
  assert.equal(rows.length,1)
  assert.equal(rows[0].due_at.toISOString(),'2026-12-22T00:00:00.000Z')
  for (const item of Object.values(rows[0].timing)) assert.equal(Date.parse(item.due_at),+rows[0].due_at)
  assert.equal(rows[0].answers[1].timing_status,'on_time')
  assert.equal(rows[0].answers[2].timing_status,undefined)
  const {rows: dates} = await db.query(`select deadline(v,date '2027-07-05',a.timezone) due,
    question_timing(v,a,date '2027-07-05')->'1'->>'due_at' item
    from assignments a cross join versions v where v.cadence='daily' order by due`)
  assert.deepEqual(dates.map(x=>x.due.toISOString()),['2027-07-05T22:00:00.000Z','2027-07-05T23:00:00.000Z'])
  for (const x of dates) assert.equal(Date.parse(x.item),+x.due)
})
