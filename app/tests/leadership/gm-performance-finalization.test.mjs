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
    // Load the recap projection without unrelated payroll and photo flag dependencies.
    const hours = await readFile(new URL('20261216010000_meeting_hours.sql', migrations), 'utf8')
    await db.exec('begin;'+hours.slice(hours.indexOf('-- Project only')))
    await install('_gm_periods_and_pdfs.sql')
    await install('_meeting_accountability.sql')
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
      const shared=await save({...meeting,snapshot:legacy,actions:[{...initial.actions[0],priority:'High'}]})
      assert.equal(shared.status,meeting.status)
      const inbox=async()=> (await db.query('select public.meeting_actions() tasks')).rows[0].tasks.find(t=>t.entry_id===shared.id)
      const task=await inbox()
      assert.equal(task.priority,'High')
      assert.equal(task.assigned_site,location(1))
      await actor(4)
      assert.equal((await inbox()).id,task.id)
      const update=op=>db.query("select public.update_meeting_action($1,$2,'Activity note')",[task.id,op])
      await update('progress')
      await update('complete')
      await assert.rejects(update('reopen'))
      await actor(3)
      assert.ok((await inbox()).completed_at)
      await update('feedback')
      await update('reopen')
      await actor(4)
      assert.equal((await inbox()).completed_at,null)
      assert.deepEqual((await inbox()).history.map(h=>h.operation),['progress','complete','feedback','reopen'])
      const commitments=async()=> (await db.query("select public.leadership_workspace('2026-12-14') w")).rows[0].w.actions
      assert.ok((await commitments()).some(a=>a.id===task.id))
      const transfer=async site=>{
        await db.exec('reset role')
        await db.query('update public.user_profiles set location_id=$1 where id=$2',[location(site),user(4)])
        await actor(4)
      }
      await transfer(3)
      assert.equal(await inbox(),undefined)
      assert.ok(!(await commitments()).some(a=>a.id===task.id))
      await assert.rejects(update('complete'))
      await assert.rejects(db.query('select public.leadership_complete_action($1)',[task.id]))
      await transfer(1)
      await actor(6)
      assert.equal(await inbox(),undefined)
      await assert.rejects(update('progress'))
      await actor(2)
      assert.equal(await inbox(),undefined)
      await assert.rejects(update('feedback'))
      await actor(3)
    }
    const pdfDraft = await save({...initial,meeting_date:'2026-12-23'})
    const block = {kind:'pdf',id:user(9),section:'content',caption:'Sample.pdf'}
    const file = pdfDraft.id+'/'+block.id
    const upload = path => db.query("insert into storage.objects values ('leadership-gm-pdfs',$1)",[path])
    const files = async () => (await db.query("select name from storage.objects where bucket_id='leadership-gm-pdfs'")).rows
    const body = b => ({...initial.body,briefing_content:JSON.stringify([b])})
    const focus = {layout:'gm-focus-v1',periods:[{label:'WTD',rows:[]}],labor:{hourlyHours:168.25,hourlyBudget:185,hours:213.25,privatePay:100}}
    const complete = {...pdfDraft,body:body(block),status:'complete',snapshot:focus}
    await assert.rejects(save(complete),/PDF reference/)
    await actor(4)
    await assert.rejects(upload(file),{code:'42501'})
    await actor(3)
    await upload(file)
    await upload(pdfDraft.id+'/'+user(8))
    await assert.rejects(save({...complete,body:body({...block,section:'new_actions'})}),/PDF reference/)
    await assert.rejects(save({...complete,snapshot:{...focus,periods:[{label:'Bad'}]}}),/Capture the performance/)
    await actor(4)
    assert.deepEqual(await files(),[])
    await actor(3)
    assert.equal((await save(complete)).snapshot.periods[0].label,'WTD')
    await assert.rejects(upload(pdfDraft.id+'/'+user(7)),{code:'42501'})
    await actor(4)
    assert.deepEqual(await files(),[{name:file}])
    const recap=(await db.query("select public.leadership_workspace('2026-12-21') as w")).rows[0].w.recaps[0]
    assert.equal(recap.snapshot.labor.hourlyHours,168.25)
    assert.equal(recap.snapshot.labor.hourlyBudget,185)
    assert.equal(recap.snapshot.labor.privatePay,undefined)
    assert.equal(recap.body.briefing_content,complete.body.briefing_content)
    await actor(5)
    assert.deepEqual(await files(),[])
    await db.exec('reset role; set role anon')
    assert.deepEqual(await files(),[])
  } finally { await db.close() }
})
