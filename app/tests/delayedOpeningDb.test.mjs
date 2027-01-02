import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('a saved delayed opening moves the Opening deadline everywhere it is read', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    set check_function_bodies=off;
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema checklist_private; create schema configuration_private; create schema pos_import_private;
    create function auth.uid() returns uuid language sql as $$ select md5('account')::uuid $$;
    create function pos_import_private.require_admin() returns void language sql as $$ select $$;
    create table user_profiles(id uuid, is_active boolean, deleted_at timestamptz, role text, location_id uuid);
    create table locations(id uuid primary key, site_code text, name text, market text, timezone text, exclude_from_reporting boolean, operating_hours_override jsonb);
    create table manager_locations(manager_id uuid, location_id uuid);
    create table app_settings(key text primary key, value jsonb, updated_at timestamptz);
    create table configuration_private.operating_closures(location_id uuid, business_date date, reason text, recorded_at timestamptz);
    create table checklist_submissions(id uuid, location_id uuid, template_key text, period_date date, status text, is_pilot boolean, template_snapshot jsonb, submitted_at timestamptz);
    create function checklist_private.period_start(text,date) returns date language sql as $$select $2$$;
    create function checklist_private.weekly_due(text,date,text) returns timestamptz language sql as $$select null::timestamptz$$;
    create function checklist_private.weekly_timing(text,date,text,text,timestamptz,timestamptz) returns jsonb language sql as $$select null::jsonb$$;
    create table checklist_private.qr_grants(id uuid); create table checklist_private.working_copies(id uuid);
    create table checklist_private.upload_intents(id uuid); create table checklist_templates(id uuid); create table checklist_attachments(id uuid);
    insert into user_profiles values(auth.uid(),true,null,'admin',null);
    insert into locations values(md5('A')::uuid,'A','A','M','America/Chicago',false,null),
      (md5('B')::uuid,'B','B','M','America/Chicago',false,'{"winter":{"monSat":{"open":"07:30","close":"19:00"},"sun":{"open":"09:00","close":"18:00"}}}');
    insert into app_settings values('operating_hours','{"active":"winter"}',now());
  `)
  const body = (source, name) => { const start = source.lastIndexOf('function checklist_private.' + name); const from = source.lastIndexOf('create', start); return source.slice(from, source.indexOf('$$;', from) + 3) }
  const weekly = await migration('20261118182305_weekly_submission_deadlines')
  const cycle = await migration('20261130160000_weekly_checklist_tuesday_cycle')
  await db.exec(body(weekly, 'reply(') + body(cycle, 'access_action(') + body(cycle, 'compliance_summary('))
  await db.exec(await migration('20261214140000_checklist_operating_closures'))
  await db.exec(await migration('20261221003000_checklist_submission_times'))
  const holiday = await migration('20261224150000_holiday_hours')
  await db.exec(holiday.slice(0, holiday.indexOf('-- Each calendar day owns')) + 'commit;')

  const save = (day, sites, open, close) => db.query(`select save_holiday_hours($1,(select array_agg(md5(s)::uuid) from unnest($2::text[]) s),false,false,$3,$4,'Weather')`, [day, sites, open, close])
  await save('2026-12-31', ['A','B'], '10:00', null)
  await save('2026-12-30', ['A'], null, '14:00')
  // An older exception whose regular day no longer matches keeps the 9:00 AM deadline.
  await save('2026-12-29', ['A'], '10:00', null)
  await db.exec(`update configuration_private.short_days set regular_minutes=1 where business_date='2026-12-29'`)

  await db.exec(await migration('20270101170000_delayed_opening_checklist_due'))
  await save('2027-01-01', ['A','B'], '10:00', null)
  await save('2027-01-03', ['B'], '10:30', '14:00')

  const { rows: [{ result }] } = await db.query(`select checklist_private.compliance_summary('2026-12-28','2027-01-04') result`)
  const name = id => id === result.locations[0].id ? 'A' : 'B'
  assert.deepEqual(result.opening_due.map(row => [row.day, name(row.location_id), row.due]).sort(), [
    ['2026-12-31','A','11:00'], ['2026-12-31','B','11:30'], ['2027-01-01','A','11:00'], ['2027-01-01','B','11:30'], ['2027-01-03','B','10:30'],
  ])
  assert.equal(result.midday_excused.length, 2)
  const { rows: [{ value }] } = await db.query(`select value->'specialHours'->(md5('A')::uuid::text) as value from app_settings`)
  assert.deepEqual(value['2027-01-01'], { open: '10:00', close: '19:00', openingDue: '11:00' })
  assert.deepEqual(value['2026-12-30'], { open: '08:00', close: '14:00' })
  assert.equal(value['2026-12-29'].openingDue, undefined)
  const { rows: [due] } = await db.query(`select checklist_private.opening_due(md5('A')::uuid,'2027-01-01') late, checklist_private.opening_due(md5('A')::uuid,'2027-01-02') regular,
    pg_get_functiondef('checklist_private.reply(checklist_submissions,uuid,uuid)'::regprocedure) reply,
    pg_get_functiondef('checklist_private.access_action(uuid,text,text,jsonb)'::regprocedure) context,
    has_function_privilege('anon','checklist_private.opening_due(uuid,date)','execute') anon`)
  assert.deepEqual([due.late, due.regular, due.anon], ['11:00', null, false])
  assert.match(due.reply, /'opening_due',case when s\.template_key='opening'/)
  assert.match(due.context, /'opening_due',checklist_private\.opening_due\(loc,day\)/)
})
