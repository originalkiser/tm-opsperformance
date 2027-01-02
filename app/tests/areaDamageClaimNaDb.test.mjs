import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('a signed review accepts N/A without notes only on damage claim questions', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema configuration_private; create schema checklist_private;
    grant usage on schema public, auth to authenticated;
    create function auth.uid() returns uuid language sql stable as $$ select md5('am')::uuid $$;
    create table user_profiles(id uuid primary key, name text, email text, is_active boolean, deleted_at timestamptz);
    create function configuration_private.is_super_admin(p uuid) returns boolean language sql stable as $$ select false $$;
    create function checklist_private.can_read_submission(uuid) returns boolean language sql as $$ select true $$;
    create function checklist_private.period_start(text,date) returns date language sql as $$ select $2 $$;
    create table checklist_submissions(id uuid,location_id uuid,template_key text,period_date date,submitted_at timestamptz,status text);
    create table locations(id uuid primary key,name text,site_code text,market text,timezone text,exclude_from_reporting boolean,show_budget_tracking boolean,show_ownership_tools boolean);
    insert into user_profiles values(md5('am')::uuid,'am','am',true,null);
    insert into locations values(md5('s')::uuid,'Site','1','East','America/New_York',false,true,true);
  `)
  await db.exec(await migration('20261207010100_area_manager_compliance'))
  await db.exec(await migration('20261222020000_daily_market_review_deadline'))
  const { rows: [{ id: assignment }] } = await db.query(`insert into am_compliance_private.assignments(account_id,market,timezone,starts_on)
    values(md5('am')::uuid,'East','America/New_York',date '2026-01-01') returning id`)
  const { rows: [{ today }] } = await db.query(`select (now() at time zone 'America/New_York')::date::text today`)
  const signature = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d494844520000038400000104', 'hex'),
    Buffer.alloc(60), Buffer.from('0000000049454e44ae426082', 'hex')]).toString('base64')
  const submit = answers => db.query('select write_area_manager_compliance($1) r', [JSON.stringify({
    mode: 'submit', assignment, cadence: 'daily', date: today, revision: 0, signature, answers })]).then(({ rows }) => rows[0].r)
  const complete = Object.fromEntries([1, 2, 3, 4, 5].map(id => [id, { status: 'complete' }]))
  const na = { 6: { status: 'na' }, 7: { status: 'na', details: ' ' } }

  await assert.rejects(submit({ ...complete, ...na }), /Complete all required fields/)
  const change = await migration('20270102160000_damage_claim_na_without_notes')
  await db.exec(change)
  await db.exec(change)
  await assert.rejects(submit({ ...complete, ...na, 5: { status: 'na' } }), /Complete all required fields/)
  await assert.rejects(submit({ ...complete, 6: { status: 'na' } }), /Complete all required fields/)
  const signed = await submit({ ...complete, ...na })
  assert.ok(signed.submitted_at)
  assert.ok(signed.answers[6].completed_at && signed.answers[7].completed_at)
})
