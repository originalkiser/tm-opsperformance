import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Runs the real migrations in a throwaway database: PGLITE_MODULE=@electric-sql/pglite
const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')
const slice = (sql, name) => { const start = sql.indexOf('create function ' + name); return sql.slice(start, sql.indexOf('$$;', start) + 3) }

test('only the assigned Market Admin can reject, and the audit reopens until it is corrected', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth; create schema checklist_private; create schema am_compliance_private;
    grant usage on schema auth to authenticated;
    create function auth.uid() returns uuid language sql as $$ select md5(current_setting('test.person'))::uuid $$;
    create table user_profiles(id uuid, name text, role text, is_active boolean default true, deleted_at timestamptz);
    create table locations(id uuid, site_code text, name text, market text);
    create table am_compliance_private.assignments(account_id uuid, market text, timezone text default 'UTC', starts_on date default '2020-01-01', ends_before date);
    create table checklist_submissions(id uuid, location_id uuid, template_key text, period_date date, status text, revision int, submitted_at timestamptz, answers jsonb, template_snapshot jsonb);
    create table edit_audit_log(table_name text, location_id uuid, period date, changed_by uuid, changed_by_name text, summary text, new_values jsonb);
    create function checklist_occurrence_status(uuid,date) returns jsonb language sql as $f$ select jsonb_agg(jsonb_build_object('id',s.id,'status',s.status)) from public.checklist_submissions s $f$;
    create function checklist_private.weekly_due(text,date,text) returns timestamptz language sql as $$select null::timestamptz$$;
    insert into user_profiles(id,name,role) select md5(n)::uuid,n,r from (values('mine','admin'),('other','admin'),('gm','store')) v(n,r);
    insert into am_compliance_private.assignments(account_id,market) values(md5('mine')::uuid,'North'),(md5('other')::uuid,'South'),(md5('gm')::uuid,'North');
    insert into locations values(md5('site')::uuid,'9001','Sample','North');
    insert into checklist_submissions select md5(k)::uuid,md5('site')::uuid,'monthly_site_assessment','2025-01-01','submitted',1,'2025-01-20','{"q":{"value":"Passed"}}',
      '{"cadence":"monthly","timezone":"UTC"}' from unnest(array['legacy','approved']) k;
  `)
  await db.exec(slice(await migration('20261112222936_management_audits'), 'checklist_private.period_end'))
  await db.exec(`create function checklist_private.deadline(s public.checklist_submissions) returns timestamptz language sql stable as $$ select null::timestamptz $$;`)
  await db.exec(await migration('20261223220000_market_audit_approval'))
  await db.exec(await migration('20261230200000_reject_market_audit'))
  await db.exec(`update checklist_submissions set audit_approval='{"status":"approved"}' where id=md5('approved')::uuid`)

  const as = async (user, sql) => {
    await db.exec(`set test.person='${user}'; set role authenticated`)
    try { return (await db.query(sql)).rows[0].result } finally { await db.exec('reset role') }
  }
  const row = async () => (await db.query(`select s.*, checklist_private.deadline(s) deadline from checklist_submissions s where id=md5('legacy')::uuid`)).rows[0]
  const find = (user, id) => as(user, `select public.pending_market_audits(${id ? `md5('${id}')::uuid` : ''}) result`)
  const reject = (user, { id = 'legacy', revision = 1, reason = 'Photos are from another site' } = {}) =>
    as(user, `select public.reject_market_audit(md5('${id}')::uuid,${revision},'${reason}') result`)

  assert.equal((await find('mine')).length, 0)
  assert.equal((await find('mine', 'legacy')).length, 1)
  assert.equal((await find('mine', 'approved')).length, 0)
  assert.equal((await find('other', 'legacy')).length, 0)
  assert.equal((await row()).deadline.toISOString(), '2025-02-01T00:00:00.000Z')

  for (const user of ['other', 'gm', 'nobody']) await assert.rejects(reject(user), /insufficient/)
  await assert.rejects(reject('mine', { revision: 2 }), /Reopen the audit/)
  await assert.rejects(reject('mine', { id: 'approved' }), /Reopen the audit/)
  await assert.rejects(reject('mine', { reason: '  ' }), /Enter a reason/)
  assert.equal((await row()).audit_approval, null)

  assert.equal((await reject('mine')).status, 'rejected')
  let saved = await row()
  assert.equal(saved.audit_approval.reason, 'Photos are from another site')
  assert.deepEqual([saved.status, saved.revision, saved.answers], ['submitted', 1, { q: { value: 'Passed' } }])
  assert.ok(Math.abs(saved.deadline - Date.now() - 7 * 864e5) < 60000)
  const { rows: [log] } = await db.query('select * from edit_audit_log')
  assert.equal(log.summary, 'Management audit rejected')
  await assert.rejects(reject('mine'), /Reopen the audit/)

  // Submitting the correction returns the audit to the approval queue and its normal deadline.
  await db.exec(`update checklist_submissions set revision=2 where id=md5('legacy')::uuid`)
  saved = await row()
  assert.deepEqual(saved.audit_approval, { status: 'pending' })
  assert.equal(saved.deadline.toISOString(), '2025-02-01T00:00:00.000Z')
  assert.equal((await find('mine')).length, 1)
  assert.equal((await as('mine', `select public.approve_market_audit(md5('legacy')::uuid,2) result`)).status, 'approved')
})
