import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'

const db = new PGlite()
const path = new URL('./', import.meta.url)
await db.exec(await readFile(new URL('workspace_postgres.sql', path), 'utf8'))
await db.exec(await readFile(new URL('../../supabase/migrations/20261203232239_leadership_workspace.sql', path), 'utf8'))

await db.exec(await readFile(new URL('../../supabase/migrations/20261208010236_leadership_live_meeting_drafts.sql', path), 'utf8'))

await db.exec(await readFile(new URL('../../supabase/migrations/20261208133749_leadership_delete_drafts.sql', path), 'utf8'))

await db.exec(await readFile(new URL('../../supabase/migrations/20261230100000_meeting_accountability.sql', path), 'utf8'))
const inbox = async () => (await db.query('select public.meeting_actions() items')).rows[0].items
const user = n => `00000000-0000-4000-8000-00000000000${n}`
const location = n => `10000000-0000-4000-8000-00000000000${n}`
const week = '2026-11-30'
const snapshot = { periods: [{ label: 'WTD', rows: [] }, { label: 'MTD', rows: [] }] }
const call = async (name, value) => (await db.query(`select public.${name}($1) as result`, [value])).rows[0].result
const actor = async id => {
  await db.exec('reset role; set role authenticated;')
  await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user(id)])
}
const save = value => call('leadership_save_entry', JSON.stringify(value))
const read = () => call('leadership_workspace', week)
const open = id => call('leadership_open_entry', id)
await actor(2)
assert.deepEqual((await read()).sites.map(site => site.id), [location(1)])
assert.deepEqual((await read()).markets, [])
await assert.rejects(() => save({kind:'monday',meeting_date:week,market:'North',status:'complete',snapshot}), /scope/)
await assert.rejects(() => db.query('select * from leadership_private.coaching'), /permission denied/)
const initial = {kind:'one_on_one',meeting_date:'2026-12-03',scheduled_time:'09:00',
  location_id:location(1),gm_id:user(4), status:'draft', coaching:{ interviews:'2',coaching:'Private coaching marker' },
  body:{summary:'Confirm training dates'},actions:[{action:'Schedule coaching'}],save_token:user(8)}
const draft = await save(initial)
assert.equal(draft.status,'draft')
assert.deepEqual((await open(draft.id)).actions, initial.actions)
assert.equal((await save(initial)).id, draft.id)
assert.equal((await read()).actions.length,0)
await assert.rejects(() => save({...draft,snapshot,status:'complete'}), /outside the meeting scope|null value/)
const updated = await save({...draft, save_token:user(9), actions:[{action:'Schedule coaching',target:'One session',owner_id:user(4),due_date:'2026-12-07'}]})
assert.equal(updated.revision,draft.revision + 1)
await assert.rejects(() => save({...draft,save_token:null}), /draft changed/)
await assert.rejects(() => save({...updated,snapshot,status:'complete',actions:[...updated.actions,...updated.actions]}),/Duplicate/)
const approved = await save({...updated,snapshot,status:'complete'})
assert.equal(approved.status,'complete')
await assert.rejects(() => save({...approved,status:'draft'}), /finalized/)
const recap = await call('leadership_record_recap_sent',approved.id)
assert.equal(recap.coaching.recap_sent,true)
assert.ok(recap.coaching.recap_sent_at)
await actor(3)
assert.equal((await read()).entries[0].can_open,false)
await assert.rejects(() => open(draft.id), /unavailable/)
const monday = await save({kind:'monday',meeting_date:week,market:'North',status:'complete',snapshot,body:{priorities:'Review weekend follow-up'}})
assert.equal(monday.status,'complete')
const friday = await save({kind:'friday',meeting_date:'2026-12-04',market:'North',status:'published',snapshot,body:{expectations:'Prepare the lane'}})
assert.equal(friday.status,'published')
await actor(5)
assert.equal((await read()).briefings.length,0)
await assert.rejects(() => call('leadership_acknowledge',friday.id), /unavailable/)
await actor(4)
const gm = await read()
assert.equal(gm.actions.length,1)
assert.equal(gm.briefings.length,1)
assert.doesNotMatch(JSON.stringify(gm),/Private coaching marker/)
assert.equal(gm.recaps[0].body.summary,'Confirm training dates')
await assert.rejects(() => open(approved.id), /unavailable/)
await assert.rejects(() => save({kind:'friday',meeting_date:'2026-12-04',market:'North',status:'published',snapshot}), /scope/)
await call('leadership_acknowledge',friday.id)
await call('leadership_acknowledge',friday.id)
const task=gm.actions[0].id
const update=op=>db.query("select public.update_meeting_action($1,$2,'test','https://example.com/photo')",[task,op])
assert.equal((await inbox())[0].id,task)
await update('progress')
await assert.rejects(update('excused'))
await actor(5)
assert.deepEqual(await inbox(),[])
await assert.rejects(update('complete'))
await actor(2)
assert.equal((await inbox())[0].started,true)
await update('feedback')
for(const op of ['excused','canceled']){
  await update(op)
  await actor(4)
  assert.equal((await inbox())[0].disposition,op)
  await assert.rejects(update('complete'))
  await actor(2)
  await update('reopen')
}
await actor(4)
await update('complete')
await actor(2)
assert.ok((await inbox())[0].completed_at)
await update('reopen')
await actor(4)
assert.equal((await inbox())[0].history.length,8)
await call('leadership_complete_action',task)
assert.ok((await read()).actions[0].completed_at)
await actor(3)
assert.equal((await read()).entries.find(row=>row.id===friday.id).recipients.filter(row=>row.acknowledged_at).length,1)
await actor(7)
assert.equal((await read()).sites.length,0)
await actor(1)
assert.equal((await read()).sites.length,3)
const deleteDraft = id => call('leadership_delete_draft', id)
await assert.rejects(() => deleteDraft(approved.id), /already been finalized/)
await assert.rejects(() => deleteDraft(monday.id), /already been finalized/)
await assert.rejects(() => deleteDraft(friday.id), /already been finalized/)
const nextWeek = '2026-12-07'
const readNext = () => call('leadership_workspace', nextWeek)
await actor(2)
const first = {
  kind:'one_on_one', meeting_date:nextWeek, scheduled_time:'09:00', location_id:location(1), gm_id:user(4),
  reviewer_id:user(3), status:'draft', coaching:{challenges:'Private draft'}, actions:[{action:'Partial action'}],
  draft_opened_at:(await readNext()).draft_opened_at, save_token:crypto.randomUUID(),
}
const firstDraft = await save(first)
assert.equal(firstDraft.can_delete,true)
assert.equal((await readNext()).entries[0].can_delete,true)
await actor(4)
await assert.rejects(() => deleteDraft(firstDraft.id), /permission/)
await actor(7)
await assert.rejects(() => deleteDraft(firstDraft.id), /unavailable/)
await actor(3)
assert.equal((await open(firstDraft.id)).can_delete,true)
await deleteDraft(firstDraft.id)
await assert.rejects(() => open(firstDraft.id), /unavailable/)
await actor(2)
await assert.rejects(() => save(first), /no longer available/)
await assert.rejects(() => save({...first, save_token:crypto.randomUUID()}), /workspace changed/)
await assert.rejects(() => save({...first, id:firstDraft.id, revision:firstDraft.revision}), /unavailable/)
const replacement = await save({...first, draft_opened_at:(await readNext()).draft_opened_at, save_token:crypto.randomUUID()})
assert.notEqual(replacement.id,firstDraft.id)
await actor(1)
await deleteDraft(replacement.id)

await actor(3)
for (const [kind, date] of [['monday',nextWeek],['friday','2026-12-11']]) {
  const draft = await save({kind,meeting_date:date,market:'North',status:'draft',actions:[{action:'Partial'}],
    draft_opened_at:(await readNext()).draft_opened_at,save_token:crypto.randomUUID()})
  await actor(1)
  await deleteDraft(draft.id)
  await actor(3)
  assert.equal((await readNext()).entries.some(row=>row.id===draft.id), false)
  assert.equal((await save({kind,meeting_date:date,market:'North',status:'draft',
    draft_opened_at:(await readNext()).draft_opened_at})).status,'draft')
}
await actor(4)
assert.equal((await read()).actions[0].id,gm.actions[0].id)
await db.exec('reset role')
const audit = await db.query('select kind,deleted_by from leadership_private.draft_deletions')
assert.equal(audit.rows.length,4)
assert.equal(audit.rows.filter(r=>r.kind==='one_on_one').length,2)
assert.equal(audit.rows.filter(r=>r.deleted_by===user(3)).length,1)
assert.equal((await db.query('select count(*)::int as count from leadership_private.coaching where entry_id=$1',[firstDraft.id])).rows[0].count,0)
assert.equal((await db.query('select count(*)::int as count from leadership_private.draft_actions where entry_id=$1',[firstDraft.id])).rows[0].count,0)
await db.close()
console.log('Leadership PostgreSQL permissions, history, scope, publishing, action completion and acknowledge checks passed.')
