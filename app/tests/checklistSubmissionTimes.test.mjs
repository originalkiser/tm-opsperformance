import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('scoped checklist summary returns submission times without draft, identity or response fields', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create schema auth;
    create schema checklist_private;
    create schema configuration_private;
    create function auth.uid() returns uuid language sql as $$ select md5('account')::uuid $$;
    create table user_profiles(id uuid, is_active boolean, deleted_at timestamptz, role text, location_id uuid);
    create table locations(id uuid, site_code text, name text, market text, timezone text, exclude_from_reporting boolean);
    create table manager_locations(manager_id uuid, location_id uuid);
    create table configuration_private.operating_closures(location_id uuid, business_date date);
    create table checklist_submissions(location_id uuid, template_key text, period_date date, status text,
      is_pilot boolean, template_snapshot jsonb, submitted_at timestamptz, answers jsonb, manager_name text);
    create function checklist_private.period_start(text,date) returns date language sql as $$select $2$$;
    create function checklist_private.weekly_due(text,date,text) returns timestamptz language sql as $$select null::timestamptz$$;
    create function checklist_private.weekly_timing(text,date,text,text,timestamptz,timestamptz) returns jsonb language sql as $$select null::jsonb$$;
    insert into user_profiles values(auth.uid(),true,null,'store',md5('A')::uuid);
    insert into locations select md5(s)::uuid,s,s,'Sample','America/Chicago',false from unnest(array['A','B']) s;
    insert into checklist_submissions select id,k,date '2025-01-01',case when k='closing' then 'draft' else 'submitted' end,
      false,'{}','2025-01-01 16:00:00Z','{"private":true}','private' from locations cross join unnest(array['opening','weekly','closing']) k;
  `)
  const cycle = await migration('20261130160000_weekly_checklist_tuesday_cycle')
  const start = cycle.indexOf('create or replace function checklist_private.compliance_summary')
  await db.exec(cycle.slice(start, cycle.indexOf('$$;', start) + 3))
  await db.exec(await migration('20261214140000_checklist_operating_closures'))
  await db.exec(await migration('20261221003000_checklist_submission_times'))
  const { rows: [{ result }] } = await db.query("select checklist_private.compliance_summary('2025-01-01','2025-01-01') result")
  assert.equal(result.locations.length, 1)
  assert.equal(result.submissions.length, 3)
  for (const row of result.submissions) {
    assert.equal(row.location_id, result.locations[0].id)
    if (row.status === 'draft') assert.equal(row.submitted_at, null)
    else assert.equal(Date.parse(row.submitted_at), Date.parse('2025-01-01T16:00:00Z'))
  }
  assert.doesNotMatch(JSON.stringify(result), /private|manager_name|answers/)
  assert.deepEqual(result.closures, [])
})
