import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { parseMembershipSheet } from '../src/utils/posMembership.js'

const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

// Exercise the actual import and receipt functions with local reviewer and catalog fixtures.
async function setup(db) {
  await db.exec(`
    create schema auth; create schema membership_private; create schema reconciliation_private; create schema pos_import_private;
    create function auth.uid() returns uuid language sql as $$select null::uuid$$;
    create function reconciliation_private.allowed() returns boolean language sql as $$select true$$;
    create function pos_import_private.require_admin() returns void language sql as $$select null::void$$;
    create table public.user_profiles(id uuid);
    create table reconciliation_private.reviewers(user_id uuid);
    create table membership_private.batches(id uuid default gen_random_uuid(),system text,sha text,starts date,ends date,actor uuid,reason text,externally_validated boolean,parser text);
    create table membership_private.events(id bigserial,system text,location_id uuid,ticket text,identity_date date);
    create table membership_private.revisions(event_id bigint,revision int,batch_id uuid,business_date date,source jsonb,employee_id uuid,employee_name text,alias_id bigint,attribution text,reason text);
    create table membership_private.observations(batch uuid,event_id bigint,revision int);
    create table pos_import_private.drb_report_receipts(location_id uuid,business_date date,batch_id uuid,source_rows integer);
    create table pos_import_private.center_attempts(kind text,file_name text,locations uuid[],starts date,ends date,state text,source_id uuid,results jsonb,actor uuid);
    create function membership_private.site(text,text) returns uuid language sql as $$select md5($2)::uuid$$;
    create function membership_private.catalog_tier(text,text) returns text language sql as $$select 'best'::text$$;
    create function membership_private.resolve(text,uuid,date,jsonb) returns table(employee uuid,employee_name text,alias bigint,status text)
      language sql as $$select case when $4->>'activity'='new' then md5('test')::uuid end,$4->>'legalName',null::bigint,
        case when $4->>'activity'='new' then 'matched' else 'no-credit' end$$;
  `)
  for (const [name, signature] of [
    ['20261126160000_pos_membership_v4', 'membership_private.drb_activity'],
    ['20261204120000_pos_report_receipts', 'public.pos_import_center_save_drb'],
  ]) {
    const sql = await migration(name)
    const start = sql.indexOf('create function ' + signature + '(')
    await db.exec(sql.slice(start, sql.indexOf('$$;', start) + 3))
  }
  await db.exec(await migration('20261220150000_drb_routine_reclassifications'))
}

test('DRB automatic audit is revision-safe and limited to the exact export change', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await setup(db)
  const scope = { system: 'DRB', start: '2026-12-17', end: '2026-12-19', snapshots: [] }
  const event = (identifier, name, revision) => ({
    ...parseMembershipSheet([
      ['SITENUMBER','LOGDATE','SALEID','ITEM_NAME','CUST_ALTPHONE','COMMISSION','Legal Name'],
      ['1508','2026-12-18','101','Unl. Best Sld',identifier,'5',name],
    ], scope.start, scope.end, { reviewDrbChanges: true }).events[0], tier: 'best', expectedRevision: revision,
  })
  const run = async (events, action = 'preview', reason = null, externallyValidated = action === 'commit') =>
    (await db.query('select public.pos_membership_import($1,$2) result',
      [action, { ...scope, sha: String(events[0].expectedRevision).repeat(64), events, externallyValidated, reason }])).rows[0].result
  const sold = event('5555550101','Example Seller',0)
  const regular = event('1111','',1)
  await assert.rejects(run([sold],'commit',null,false), /Invalid workbook scope/)
  await run([sold,{ ...sold, ticket: '102' },{ ...sold, ticket: '103', identifier: '123456789' }],'commit')
  assert.equal((await run([regular])).rows[0].routineDrb,true)
  for (const other of [event('1111','Example Seller',1),{ ...regular, commission: 600 },
    { ...regular, product: 'Other' },{ ...regular, date: scope.start },{ ...regular, ticket: '103' }]) {
    assert.equal((await run([other])).rows[0].routineDrb,false)
    await assert.rejects(run([other],'commit'), /explicit correction reason/)
  }
  const mixed = [regular,{ ...regular, ticket: '102', commission: 600 }]
  await assert.rejects(run(mixed,'commit'), /explicit correction reason/)
  await assert.rejects(run([{ ...regular, expectedRevision: 2 }],'commit'), /revision changed/)
  await run([regular],'commit')
  assert.equal((await run([regular],'commit')).repeat,true)
  assert.equal((await run([regular])).rows[0].action,'duplicate')
  const history = (await db.query('select * from membership_private.revisions where event_id=1 order by revision')).rows
  assert.equal(history.length,2)
  assert.equal(history[0].employee_name,'Example Seller')
  assert.equal(history[1].attribution,'no-credit')
  assert.match(history[1].reason,/DRB export/)
  assert.equal('blankDrbName' in history[1].source,false)
})
