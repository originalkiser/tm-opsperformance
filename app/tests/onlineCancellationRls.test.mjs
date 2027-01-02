import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const engine = process.env.PGLITE_MODULE
test('online cancellation detail is scoped at the database and write access is denied', { skip: !engine }, async () => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create function auth.uid() returns uuid language sql stable
        as 'select nullif(current_setting(''request.jwt.claim.sub'',true), '''')::uuid';
      create table public.locations(id uuid primary key, site_code text, exclude_from_reporting boolean, market text, name text);
      create schema configuration_private;
      create function configuration_private.is_super_admin(actor uuid) returns boolean language sql
        as 'select actor = ''${id(19)}''::uuid';
      create schema am_compliance_private;
      create table am_compliance_private.assignments(account_id uuid, market text, timezone text, starts_on date, ends_before date);
      create table public.user_profiles(id uuid primary key, is_active boolean, deleted_at timestamptz, role text, location_id uuid);
      create table public.manager_locations(manager_id uuid, location_id uuid);
      insert into locations values ('${id(1)}','1501',false,'North','Example North'), ('${id(2)}','1502',false,'South','Example South');
      insert into user_profiles values
       ('${id(11)}',true,null,'store','${id(1)}'),
       ('${id(12)}',true,null,'area_manager',null),
       ('${id(13)}',true,null,'admin',null),
       ('${id(14)}',false,null,'admin',null),
       ('${id(15)}',true,now(),'admin',null),
       ('${id(16)}',true,null,'area_manager',null),
       ('${id(17)}',true,null,'admin',null),
       ('${id(18)}',true,null,'admin',null),
       ('${id(19)}',true,null,'admin',null);
      insert into am_compliance_private.assignments values
        ('${id(12)}','South','UTC',current_date-1,null),
        ('${id(17)}','North','UTC',current_date-1,null),
        ('${id(18)}','North','UTC',current_date-1,current_date),
        ('${id(19)}','North','UTC',current_date-1,null);
      insert into manager_locations values ('${id(12)}','${id(2)}');
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/20261210133523_online_cancellation_requests.sql', import.meta.url), 'utf8'))
    await db.exec(`
      insert into online_cancellation_private.imports(actor,source_sha,start_date,end_date,row_count)
        values ('${id(13)}',repeat('a',64),'2026-12-01','2026-12-01',2);
      insert into online_cancellation_requests(ticket_id,location_id,cancellation_request_date,cancellation_reason,member_comments,import_id)
        values ('1','${id(1)}','2026-12-01','Service Quality','Fictional A',1),
          ('2','${id(2)}','2026-12-01','A new reason','Fictional B',1);
    `)
    const reasons = () => db.query('select cancellation_reason, normalized_reason from online_cancellation_requests order by ticket_id')
      .then(({ rows }) => rows.map(row => [row.cancellation_reason, row.normalized_reason]))
    assert.deepEqual(await reasons(), [['Service Quality', null], ['A new reason', null]])
    const serviceReasons = await readFile(new URL('../supabase/migrations/20270102120000_online_cancellation_service_reasons.sql', import.meta.url), 'utf8')
    for (let run = 0; run < 2; run++) {
      await db.exec(serviceReasons)
      assert.deepEqual(await reasons(), [['Service Quality', 'Service'], ['A new reason', null]])
    }
    await db.exec('set role anon')
    await assert.rejects(db.query('select * from online_cancellation_requests'), { code: '42501' })
    await db.exec('reset role; set role authenticated')
    for (const [actor, expected] of [[11,['1']], [12,['2']], [13,['1','2']], [14,[]], [15,[]], [16,[]], [17,['1']], [18,[]], [19,['1','2']]]) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id(actor)])
      const { rows } = await db.query('select ticket_id from online_cancellation_requests order by ticket_id')
      assert.deepEqual(rows.map(row => row.ticket_id), expected)
    }
    const invoke = (rows, version, confirm, reason = null, code = '1501') => db.query(`
      select public.online_cancellation_import('2026-12-02','2026-12-03',array[$1],$2::jsonb,$3,$4,$5) as result
    `, [code, JSON.stringify(rows), version, reason, confirm]).then(result => result.rows[0].result)
    const example = { ticket_id: '3', site_code: '1501', cancellation_request_date: '2026-12-02',
      days_as_member: 0, cancellation_reason: 'Service Experience', member_comments: 'Fictional' }
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id(17)])
    const scoped = (await db.query('select online_cancellation_access() as access')).rows[0].access
    assert.deepEqual(scoped, { can_import: false, locations: [{ id: id(1), name: 'Example North', market: 'North' }] })
    await assert.rejects(invoke([example], 1, true), { code: '42501' })
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [id(13)])
    await assert.rejects(invoke([example], 1, true, null, '9999'), { code: '22023' })
    await assert.rejects(invoke([example, example], 1, true), { code: '22023' })
    assert.equal((await invoke([example], null, false)).rows, 1)
    const saved = await invoke([example], 1, true)
    assert.equal(saved.saved, true)
    assert.equal((await invoke([example], 1, true)).duplicate, true)
    const changed = { ...example, cancellation_reason: 'Other' }
    await assert.rejects(invoke([changed], 1, true), { code: '40001' })
    await assert.rejects(invoke([changed], saved.revision, true), { code: '22023' })
    assert.equal((await invoke([changed], saved.revision, true, 'Verified source correction')).corrections, 1)
    const report = await db.query('select ticket_id, normalized_reason from online_cancellation_requests where ticket_id=$1', ['3'])
    assert.deepEqual(report.rows, [{ ticket_id: '3', normalized_reason: 'Other' }])
    assert.equal((await db.query('select * from online_cancellation_coverage')).rows.length, 2)
    await assert.rejects(db.query('delete from online_cancellation_requests'), { code: '42501' })
    await assert.rejects(db.query('select * from online_cancellation_private.imports'), { code: '42501' })
  } finally {
    await db.close()
  }
})
