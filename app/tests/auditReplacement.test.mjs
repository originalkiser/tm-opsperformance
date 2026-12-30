import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Runs the real checklist functions in a throwaway database: PGLITE_MODULE=@electric-sql/pglite
const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')
const between = (sql, start, end) => sql.slice(sql.indexOf(start), sql.indexOf(end, sql.indexOf(start)) + end.length)

test('a rejected audit can be replaced by one new audit from an account or the store QR', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage; create schema am_compliance_private;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text, owner uuid, metadata jsonb, created_at timestamptz default now(), user_metadata jsonb, owner_id text);
    create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1,'/') $$;
    create table user_profiles(id uuid primary key, name text, email text, role text, location_id uuid, is_active boolean default true, deleted_at timestamptz);
    create table locations(id uuid primary key, site_code text, name text, market text, timezone text, is_active boolean default true, exclude_from_reporting boolean default false);
    create table manager_locations(manager_id uuid, location_id uuid);
    create table edit_audit_log(id uuid default gen_random_uuid(), table_name text, location_id uuid, period date, changed_by uuid, changed_by_name text, summary text, old_values jsonb, new_values jsonb, created_at timestamptz default now());
    create table am_compliance_private.assignments(account_id uuid, market text, timezone text default 'UTC', starts_on date default '2020-01-01', ends_before date);
  `)
  for (const name of ['20261105173034_manager_checklists_pilot', '20261105212313_checklist_discard_draft', '20261109172331_checklist_companywide_access',
    '20261109193454_weekly_pm_checklist', '20261112022829_checklist_qr_same_day', '20261112143325_checklist_conflict_http_409',
    '20261112184148_checklist_occurrence_deadlines', '20261112222936_management_audits', '20261116023332_checklist_photo_integrity',
    '20261118145030_super_admin_checklist_editor', '20261111200615_checklist_compliance_report', '20261118182305_weekly_submission_deadlines',
    '20261130180421_checklist_occurrence_status', '20261217174300_gm_management_audit_status']) await db.exec(await migration(name))
  const access = await migration('20261208211500_store_manager_report_access')
  await db.exec(between(access, 'create function checklist_private.store_submission_review', '$$;'))
  await db.exec(between(access, 'create or replace function checklist_private.access_action', 'end;\n$$;'))
  for (const name of ['20261223220000_market_audit_approval', '20261229190000_store_qr_management_audits',
    '20261230200000_reject_market_audit', '20261230220000_replace_rejected_audit', '20261231090000_completion_timestamps']) await db.exec(await migration(name))
  await db.exec(`
    insert into auth.users select md5(n)::uuid from unnest(array['admin','gm','am']) n;
    insert into user_profiles(id,name,role,location_id) values(md5('admin')::uuid,'Sample Admin','admin',null),
      (md5('gm')::uuid,'Sample GM','store',md5('site')::uuid),(md5('am')::uuid,'Sample AM','admin',null);
    insert into locations(id,site_code,name,market,timezone) values(md5('site')::uuid,'9001','Sample','North','UTC');
    insert into am_compliance_private.assignments(account_id,market) values(md5('admin')::uuid,'North');
    insert into checklist_private.qr_grants(location_id,token_hash,created_by) values(md5('site')::uuid,'${'a'.repeat(64)}',md5('admin')::uuid);
    -- The rules under test are about occurrences, not the audit questions.
    create or replace function checklist_private.validate_answers(s public.checklist_submissions,p_answers jsonb,p_name text,p_submit boolean,p_work uuid default null) returns void language sql as $$ select $$;
  `)

  const key = 'monthly_site_assessment'
  const value = async sql => (await db.query(sql)).rows[0].result
  const site = await value(`select md5('site')::uuid result`)
  const month = offset => value(`select to_char(date_trunc('month',now() at time zone 'UTC')+interval '${offset} months','YYYY-MM-DD') result`)
  const [current, previous, older] = [await month(0), await month(-1), await month(-2)]
  const ids = {}
  for (const n of ['gm', 'am', 'admin']) ids[n] = await value(`select md5('${n}')::uuid result`)
  const act = async (who, action, body) => (await db.query('select checklist_private.access_action($1,$2,$3,$4) result',
    [ids[who] ?? null, who === 'qr' ? 'a'.repeat(64) : null, action, body])).rows[0].result
  const start = async (who, period) => (await act(who, 'start', { location_id: site, template_key: key, period_date: period })).submission
  const submit = async (who, row, extra = {}) => (await act(who, 'save', { id: row.id, revision: row.revision, answers: {}, manager_name: 'Sample', submit: true, ...extra })).submission
  const reject = async row => {
    await db.exec(`select set_config('test.uid','${ids.admin}',false)`)
    return value(`select public.reject_market_audit('${row.id}',${row.revision},'Wrong site photos') result`)
  }
  const status = async period => {
    await db.exec(`select set_config('test.uid','${ids.gm}',false)`)
    return (await value(`select public.checklist_occurrence_status('${site}','${period}') result`)).occurrences.filter(o => o.template_key === key)
  }
  const duplicate = { code: '23505' }

  // Pending or draft audits still block a second one.
  const first = await submit('gm', await start('gm', current))
  assert.equal(first.audit_approval.status, 'pending')
  const [occurrence] = await status(current)
  assert.equal(occurrence.submitted_at, first.submitted_at)
  assert.equal(occurrence.timezone, 'UTC')
  assert.deepEqual(Object.keys(occurrence).sort(), ['approval_status', 'period_date', 'rejection_reason', 'status', 'submitted_at', 'template_key', 'timezone'])
  await assert.rejects(value("select public.checklist_occurrence_status(md5('another-site')::uuid,current_date) result"), { code: '42501' })
  await db.exec(`select set_config('test.uid','${ids.admin}',false)`)
  const [pending] = await value('select public.pending_market_audits() result')
  assert.equal(pending.submitted_at, first.submitted_at)
  assert.equal(pending.timezone, 'UTC')
  await assert.rejects(start('am', current), duplicate)
  await reject(first)
  assert.deepEqual((await status(current)).map(o => [o.status, o.approval_status, o.rejection_reason]), [['submitted', 'rejected', 'Wrong site photos']])

  // Anyone who could start an audit can now start one replacement, and only one.
  assert.equal((await act('gm', 'read', { id: first.id })).capabilities.can_begin_edit, true)
  const second = await start('am', current)
  assert.notEqual(second.id, first.id)
  assert.deepEqual([second.status, second.audit_approval, second.answers], ['draft', null, {}])
  await assert.rejects(start('gm', current), duplicate)
  const [draft] = await status(current)
  assert.equal(draft.status, 'draft')
  assert.equal(draft.approval_status, undefined)
  assert.equal('submitted_at' in draft, false)

  // The replaced audit is kept, readable and closed to correction.
  const old = await act('gm', 'read', { id: first.id })
  assert.deepEqual([old.capabilities.can_begin_edit, old.capabilities.replaced, old.submission.audit_approval.status], [false, true, 'rejected'])
  await assert.rejects(act('gm', 'begin_edit', { id: first.id, revision: first.revision }), /correction window is closed/)

  // A replacement goes through approval, can itself be rejected, and can be replaced again.
  const resubmitted = await submit('am', second)
  assert.equal(resubmitted.audit_approval.status, 'pending')
  await assert.rejects(start('gm', current), duplicate)
  await reject(resubmitted)
  const third = await submit('gm', await start('gm', current))
  await db.exec(`select set_config('test.uid','${ids.admin}',false)`)
  assert.equal((await value(`select public.approve_market_audit('${third.id}',${third.revision}) result`)).status, 'approved')
  assert.deepEqual((await status(current)).map(o => o.approval_status), ['approved'])
  assert.equal((await status(current))[0].submitted_at, third.submitted_at)
  await assert.rejects(start('am', current), duplicate)

  // The store QR can redo a rejected audit from an earlier month, but not start any other earlier month.
  const late = await submit('gm', await start('gm', previous))
  await assert.rejects(start('qr', previous), /Start the current checklist period/)
  await reject(late)
  assert.deepEqual((await act('qr', 'context', {})).redo_audits, [{ template_key: key, period_date: previous, reason: 'Wrong site photos' }])
  await assert.rejects(start('qr', older), /Start the current checklist period/)
  const guest = await start('qr', previous)
  assert.deepEqual((await act('qr', 'context', {})).redo_audits, [])
  assert.ok((await act('qr', 'context', {})).submissions.some(s => s.id === guest.id && s.status === 'draft'))
  assert.equal((await submit('qr', guest)).audit_approval.status, 'pending')

  // A correction already under way still works, and then blocks a replacement.
  const fix = await submit('gm', await start('gm', older))
  await reject(fix)
  const copy = (await act('gm', 'begin_edit', { id: fix.id, revision: fix.revision })).submission
  const corrected = await submit('gm', copy, { working_copy_id: copy.working_copy_id })
  assert.equal(corrected.audit_approval.status, 'pending')
  await assert.rejects(start('am', older), duplicate)

  // Other checklists keep one record per site and day.
  const day = await value(`select to_char(now() at time zone 'UTC','YYYY-MM-DD') result`)
  const daily = { location_id: site, template_key: 'opening', period_date: day }
  await act('gm', 'start', daily)
  await assert.rejects(act('am', 'start', daily), duplicate)
})
