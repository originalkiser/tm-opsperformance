import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'

const engine = process.env.PGLITE_MODULE
test('GM comparison finalizes existing drafts without weakening legacy and market validation', { skip: !engine }, async () => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  try {
    await db.exec(await readFile(new URL('workspace_postgres.sql', import.meta.url), 'utf8'))
    await db.exec(`
      create table configuration_private.super_admins(user_id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create schema storage;
      grant usage on schema storage to anon, authenticated;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
      create table storage.objects (bucket_id text, name text, primary key(bucket_id,name));
      alter table storage.objects enable row level security;
      grant select, insert, update, delete on storage.objects to anon, authenticated;
      create policy synthetic_broad_storage on storage.objects using (true) with check (true);
    `)
    const migrations = new URL('../../supabase/migrations/', import.meta.url)
    const names = await readdir(migrations)
    const install = async suffix => db.exec(await readFile(new URL(names.find(name => name.endsWith(suffix)), migrations), 'utf8'))
    for (const suffix of ['_leadership_workspace.sql', '_leadership_live_meeting_drafts.sql',
      '_leadership_delete_drafts.sql', '_friday_briefing_content.sql', '_leadership_super_scope.sql',
      '_store_meeting_views.sql', '_monday_recap.sql', '_gm_action_images.sql']) await install(suffix)
    const user = index => '00000000-0000-4000-8000-00000000000' + index
    const location = index => '10000000-0000-4000-8000-00000000000' + index
    const actor = async index => {
      await db.exec('reset role; set role authenticated')
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user(index)])
    }
    const save = async value => (await db.query('select public.leadership_save_entry($1) as result', [JSON.stringify(value)])).rows[0].result
    const snapshot = { layout: 'gm-performance-v2', periods: ['Last Week', 'MTD', 'Prior Week'].map(label => ({ label, rows: [] })), labor: { hours: 160 } }
    const legacy = { layout: 'gm-performance-v1', periods: snapshot.periods.slice(0, 2) }
    const initial = { kind: 'one_on_one', meeting_date: '2026-12-17', scheduled_time: '10:00', location_id: location(1), gm_id: user(4),
      status: 'draft', body: {summary: 'Synthetic saved notes'}, coaching: {interviews:'1'}, snapshot,
      actions: [{action:'Coach sales',target:'One session',owner_id:user(4),due_date:'2026-12-21'}] }
    await actor(3)
    const draft = await save(initial)
    const finalize = { ...draft, status: 'complete' }
    await assert.rejects(() => save(finalize), /Capture the performance periods/)
    await db.exec('reset role')
    const functionProperties = async () => (await db.query(`select proacl::text as acl, prosecdef, proconfig, proowner from pg_proc
      where oid='leadership_private.save_entry(jsonb)'::regprocedure`)).rows[0]
    const before = await functionProperties()
    await install('_gm_performance_snapshot_periods.sql')
    assert.deepEqual(await functionProperties(), before)
    await actor(3)
    for (const invalid of [{ layout: snapshot.layout }, {...snapshot, periods: {}}, legacy.periods,
      {...snapshot, periods: snapshot.periods.slice(0, 2)}, {...snapshot, periods: [...snapshot.periods, {label:'Extra'}]},
      {...snapshot, periods: [snapshot.periods[0],snapshot.periods[1],snapshot.periods[1]]}]) {
      await assert.rejects(() => save({...finalize, snapshot: invalid}), /Capture the performance periods|Invalid leadership entry/)
    }
    await assert.rejects(() => save({...finalize, coaching: {interviews:'0'}}), /at least one interview/)
    await actor(2)
    await assert.rejects(() => save(finalize), /unavailable/)
    await actor(3)
    await assert.rejects(() => save({...finalize, revision: draft.revision-1}), /draft changed/)
    const completed = await save(finalize)
    assert.equal(completed.status, 'complete')
    assert.equal(completed.id, draft.id)
    assert.deepEqual(completed.body, initial.body)
    assert.deepEqual(completed.snapshot, snapshot)
    assert.deepEqual(completed.coaching, initial.coaching)
    assert.equal(completed.actions[0].action, 'Coach sales')
    await assert.rejects(() => save(finalize), /finalized/)
    const older = await save({...initial, meeting_date:'2026-12-10', snapshot:legacy, status:'complete'})
    assert.equal(older.status,'complete')
    const monday = {kind:'monday', meeting_date:'2026-12-14', market:'North', status:'complete', body:{priorities:'Follow up'}}
    const friday = {kind:'friday', meeting_date:'2026-12-18', market:'North', status:'published', body:{expectations:'Prepare'}}
    for (const meeting of [monday,friday]) {
      await assert.rejects(() => save({...meeting,snapshot}), /Capture the performance periods/)
      assert.equal((await save({...meeting,snapshot:legacy})).status,meeting.status)
    }
  } finally { await db.close() }
})
