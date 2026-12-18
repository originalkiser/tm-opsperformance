import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'
import { briefingBlocks } from '../../src/leadership/fridayBriefing.js'
import { siteNotes, writeNote } from '../../src/leadership/meetingAgendaTools.js'

const engine = process.env.PGLITE_MODULE
test('published Friday notes are scoped, revision checked and shared without republishing', { skip: !engine }, async () => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  const user = n => '00000000-0000-4000-8000-00000000000' + n
  const site = n => '10000000-0000-4000-8000-00000000000' + n
  const actor = async n => {
    await db.exec('reset role; set role authenticated')
    await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user(n)])
  }
  const call = async (sql, ...params) => (await db.query('select public.' + sql + ' as result', params)).rows[0].result
  const save = entry => call('leadership_save_entry($1)', JSON.stringify(entry))
  const open = entry => call('leadership_open_entry($1)', entry.id)
  const edit = (entry, patch) => call('leadership_save_friday_site_notes($1,$2,$3)', entry.id, entry.revision, JSON.stringify(patch))
  const inbox = () => call('leadership_inbox()')
  const briefings = async () => (await call('leadership_workspace($1)', '2026-12-14')).briefings
  const snapshot = { layout: 'friday-v3', periods: [{ label: 'WTD' }, { label: 'MTD' }], marketOrder: ['briefing','notes'] }
  const friday = { kind: 'friday', meeting_date: '2026-12-18', market: 'North', status: 'published',
    snapshot, body: { expectations: 'Prepare the lane' } }
  const denied = { code: '42501' }
  const invalid = { code: '22023' }
  try {
    await db.exec(await readFile(new URL('./workspace_postgres.sql', import.meta.url), 'utf8'))
    await db.exec(`
      create table configuration_private.super_admins(user_id uuid primary key);
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create schema storage;
      grant usage on schema storage to anon, authenticated;
      create table storage.buckets (id text primary key, name text, public boolean, file_size_limit int, allowed_mime_types text[]);
      create table storage.objects (bucket_id text, name text, primary key(bucket_id,name));
      alter table storage.objects enable row level security;
      grant select, insert, update, delete on storage.objects to anon, authenticated;
      insert into public.user_profiles values ('${user(8)}','admin','Other market leader',true,null,null);
      insert into public.manager_locations select p.id, l.id from public.user_profiles p cross join public.locations l
        where p.id in ('${user(7)}','${user(8)}') and l.market='North';
    `)
    const migrations = new URL('../../supabase/migrations/', import.meta.url)
    const names = await readdir(migrations)
    const install = async suffix => db.exec(await readFile(new URL(names.find(name => name.endsWith(suffix)), migrations), 'utf8'))
    for (const suffix of ['_leadership_workspace.sql', '_leadership_live_meeting_drafts.sql',
      '_leadership_delete_drafts.sql', '_friday_briefing_content.sql', '_leadership_super_scope.sql',
      '_store_meeting_views.sql', '_monday_recap.sql', '_briefing_alerts.sql', '_gm_action_images.sql',
      '_market_templates.sql', '_gm_performance_snapshot_periods.sql']) await install(suffix)

    // A meeting published before the change may have neither marketOrder nor a notes block.
    await actor(3)
    const legacy = await save({ ...friday, meeting_date: '2026-12-11', snapshot: { periods: snapshot.periods } })
    await db.exec('reset role')
    await install('_friday_site_notes.sql')
    await actor(3)
    assert.equal((await open(legacy)).can_edit_site_notes, true)
    const first = await edit(legacy, { [site(1)]: 'After the call' })
    assert.equal(siteNotes(first.body)[0].text, 'After the call')
    assert.equal(first.body.expectations, legacy.body.expectations)

    const draft = await save({ ...friday, status: 'draft', reviewer_id: user(7) })
    const patch = { [site(1)]: 'Check stock', [site(3)]: 'Repair sign' }
    await assert.rejects(() => edit(draft, patch), denied)
    const text = { id: user(1), kind: 'text', section: 'briefing', text: 'Weekend priorities' }
    const image = { id: user(2), kind: 'image', section: 'forecast', caption: 'Forecast' }
    await db.query("insert into storage.objects values ('leadership-briefing-images',$1)", [draft.id + '/' + image.id])
    const body = writeNote({ ...friday.body, briefing_content: JSON.stringify([text, image]) },
      { id: site(1), name: 'North Site' }, 'First note')
    const published = await save({ ...draft, status: 'published', body,
      actions: [{ action: 'Coach sales', target: 'One session', owner_id: user(4), due_date: '2026-12-21' }] })
    assert.equal(published.can_edit_site_notes, true)
    await actor(4)
    await call('leadership_acknowledge($1)', published.id)
    const receipts = await inbox()
    assert.ok(receipts.find(item => item.id === published.id)?.acknowledged_at)
    for (const n of [2, 4, 5, 8]) { // partial scope, recipient GM, other GM, scoped non-facilitator
      await actor(n)
      if (n === 8) assert.equal((await open(published)).can_edit_site_notes, false)
      await assert.rejects(() => edit(published, patch), denied)
    }
    await db.exec('reset role; set role anon')
    await assert.rejects(() => edit(published, patch), denied)
    await actor(3)
    await assert.rejects(() => edit(published, { ...patch, [site(2)]: 'Wrong market' }), denied)
    for (const bad of [{}, [], { [site(1)]: null }, { [site(1)]: { text: 'nested' } }, { [site(1)]: 'x'.repeat(1501) }]) {
      await assert.rejects(() => edit(published, bad), invalid)
    }
    assert.deepEqual(await open(published), published)
    const saved = await edit(published, patch)
    assert.equal(saved.revision, published.revision + 1)
    for (const key of ['id','created_by','reviewer_id','site_ids','market','meeting_date','status','finished_at','snapshot','actions']) {
      assert.deepEqual(saved[key], published[key], key)
    }
    assert.equal(saved.body.expectations, published.body.expectations)
    assert.deepEqual(briefingBlocks(saved.body).filter(b => b.section !== 'site_notes'), [text, image])
    assert.deepEqual(Object.fromEntries(siteNotes(saved.body).map(n => [n.siteId, n.text])), patch)
    assert.equal(siteNotes(saved.body).find(n => n.siteId === site(3)).name, 'North Site 2')
    await assert.rejects(() => save({ ...saved, body: { expectations: 'Rewrite' } }), { code: '40001' })

    await actor(7)
    assert.equal((await open(saved)).can_edit_site_notes, true)
    await assert.rejects(() => edit(published, { [site(1)]: 'Overwritten' }), { code: '40001' })
    const revised = await edit(saved, { [site(1)]: 'Check uniform stock' })
    assert.equal(siteNotes(revised.body).find(n => n.siteId === site(3)).text, 'Repair sign')
    await actor(1)
    const cleared = await edit(revised, { [site(3)]: '   ' })
    assert.deepEqual(siteNotes(cleared.body).map(n => n.text), ['Check uniform stock'])
    await actor(4)
    assert.deepEqual(await inbox(), receipts)
    assert.deepEqual((await briefings())[0].body, cleared.body)
    await actor(6)
    assert.deepEqual((await briefings())[0].body, cleared.body)
    await actor(5)
    assert.deepEqual(await briefings(), [])

    await actor(3)
    const hidden = await save({ ...friday, meeting_date: '2026-12-04', snapshot: { ...snapshot, marketOrder: ['briefing'] } })
    const monday = await save({ ...friday, meeting_date: '2026-12-14', kind: 'monday', status: 'complete', body: { priorities: 'Review' } })
    for (const locked of [hidden, monday]) {
      assert.notEqual((await open(locked)).can_edit_site_notes, true)
      await assert.rejects(() => edit(locked, patch), denied)
    }
    const soleNote = await save({ ...friday, meeting_date: '2026-11-27', body: writeNote({}, { id: site(1), name: 'North Site' }, 'Only text') })
    await assert.rejects(() => edit(soleNote, { [site(1)]: '' }), invalid)
    const full = await save({ ...friday, meeting_date: '2026-11-20',
      body: { briefing_content: JSON.stringify(Array.from({ length: 32 }, () => ({ ...text, id: crypto.randomUUID() }))) } })
    await assert.rejects(() => edit(full, patch), invalid)
    const large = await save({ ...friday, meeting_date: '2026-11-13', body: { expectations: 'x'.repeat(47000) } })
    await assert.rejects(() => edit(large, { [site(1)]: 'a'.repeat(1500) }), invalid)

    // Scope must hold at publication and again at each save.
    await db.exec(`reset role; update public.locations set market='North' where id='${site(2)}'`)
    await actor(1)
    await assert.rejects(() => edit(cleared, { [site(2)]: 'Joined later' }), denied)
    await db.exec(`reset role; update public.user_profiles set is_active=false where id='${user(1)}'`)
    await actor(1)
    await assert.rejects(() => edit(cleared, patch), denied)
    await db.exec(`reset role; update public.locations set market='South' where id='${site(3)}'`)
    await actor(3)
    await assert.rejects(() => edit(cleared, patch), denied)
    await db.exec(`reset role; delete from public.manager_locations where manager_id='${user(3)}' and location_id='${site(3)}'`)
    await actor(3)
    await assert.rejects(() => edit(cleared, { [site(1)]: 'Lost scope' }), denied)
  } finally { await db.close() }
})
