import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'

const engine = process.env.PGLITE_MODULE
test('reviewed Sold Report changes preserve sale and attribution records', { skip: !engine }, async () => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  const actor = '00000000-0000-4000-8000-000000000111'
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create schema auth; create schema membership_private; create schema reconciliation_private;
      create function auth.uid() returns uuid language sql stable
        as 'select nullif(current_setting(''request.jwt.claim.sub'',true), '''')::uuid';
      create table public.user_profiles(id uuid primary key, role text, is_active boolean, deleted_at timestamptz);
      create table reconciliation_private.reviewers(user_id uuid primary key);
      create function reconciliation_private.allowed() returns boolean language sql as
        'select exists(select 1 from reconciliation_private.reviewers r join public.user_profiles p on p.id=r.user_id
          where p.id=auth.uid() and p.role=''admin'' and p.is_active and p.deleted_at is null)';
      create table membership_private.events(id bigint primary key, system text, ticket text, location_id uuid);
      create function membership_private.site(text,text) returns uuid language sql as
        'select case when $2=''1501'' then ''00000000-0000-4000-8000-000000000001''::uuid end';
      create table membership_private.revisions(event_id bigint, revision int, business_date date, attribution text);
      insert into membership_private.events values (1,'DRB','1','00000000-0000-4000-8000-000000000001');
      insert into membership_private.revisions values (1,1,'2026-12-03','preserve me');
      insert into user_profiles values ('${actor}','admin',true,null);
      insert into reconciliation_private.reviewers values ('${actor}');
    `)
    await db.exec(await readFile(new URL('../supabase/migrations/20261210135803_drb_sold_eligibility.sql',import.meta.url),'utf8'))
    const row = { site:'1501', ticket:'1', date:'2026-12-03', status:'eligible' }
    const review = async (sha, rows, revision = null, confirm = false, reason = null) =>
      (await db.query('select public.drb_sold_eligibility_review($1,$2,$3,$4,$5) result',
        [sha.repeat(64), JSON.stringify(rows), revision, confirm, reason])).rows[0].result
    await db.exec('set role anon')
    await assert.rejects(review('a',[row]), { code:'42501' })
    await db.exec('reset role; set role authenticated')
    await assert.rejects(review('a',[row]), { code:'42501' })
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [actor])
    assert.equal((await review('a',[row])).new_observations,1)
    assert.equal((await review('a',[row],0,true)).saved,1)
    assert.equal((await review('a',[row],1,true)).saved,0)
    const edited = { ...row, status:'ineligible' }
    assert.equal((await review('b',[edited])).changes,1)
    await assert.rejects(review('b',[edited],0,true), { code:'40001' })
    await assert.rejects(review('b',[edited],1,true), { code:'22023' })
    assert.equal((await review('b',[edited],1,true,'Verified correction')).saved,1)
    assert.equal((await review('a',[row],2,true)).saved,0)
    await assert.rejects(review('c',[{ ...row, ticket:'999' }],2,true), { code:'22023' })
    await db.exec('reset role')
    assert.deepEqual((await db.query('select attribution from membership_private.revisions')).rows,[{attribution:'preserve me'}])
  } finally { await db.close() }
})
