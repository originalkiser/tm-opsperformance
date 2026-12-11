import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'

const engine = process.env.PGLITE_MODULE
test('Friday briefing objects remain private, scoped and fixed after publishing', { skip: !engine }, async () => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  try {
    await db.exec(await readFile(new URL('workspace_postgres.sql', import.meta.url), 'utf8'))
    await db.exec(`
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
    for (const suffix of ['_leadership_workspace.sql', '_leadership_live_meeting_drafts.sql',
      '_leadership_delete_drafts.sql', '_friday_briefing_content.sql']) {
      const name = names.find(value => value.endsWith(suffix))
      await db.exec(await readFile(new URL(name, migrations), 'utf8'))
    }
    const user = index => '00000000-0000-4000-8000-00000000000' + index
    const actor = async index => {
      await db.exec('reset role; set role authenticated')
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user(index)])
    }
    const save = async value => (await db.query('select public.leadership_save_entry($1) as result', [JSON.stringify(value)])).rows[0].result
    const image = { kind: 'image', id: user(9), caption: 'Coaching illustration' }
    const imageBody = blocks => ({ expectations: 'Previously saved text', briefing_content: JSON.stringify(blocks) })
    const text = { kind: 'text', id: user(8), text: '## Weekend priorities\n- Check supplies' }
    const upload = name => db.query("insert into storage.objects values ('leadership-briefing-images',$1)", [name])
    const readImage = async () => (await db.query('select name from storage.objects')).rows.length
    await actor(3)
    const draft = await save({ kind: 'friday', meeting_date: '2026-12-04', market: 'North', status: 'draft',
      body: imageBody([text]) })
    const name = draft.id + '/' + image.id
    await actor(2)
    await assert.rejects(() => upload(name), /row-level security/i)
    await actor(3)
    await assert.rejects(() => save({ ...draft, body: imageBody([text,image]) }), /Invalid briefing image reference/)
    await upload(name)
    assert.equal(await readImage(),1)
    await actor(4)
    assert.equal(await readImage(),0)
    await actor(3)
    await upload(draft.id + '/' + user(7))
    const snapshot = { periods: [{ label: 'WTD' }, { label: 'MTD' }] }
    const published = await save({ ...draft, status: 'published', body: imageBody([text,image]), snapshot })
    assert.equal(published.body.expectations, 'Previously saved text')
    assert.deepEqual(JSON.parse(published.body.briefing_content), [text,image])
    await assert.rejects(() => upload(draft.id + '/' + user(1)), /row-level security/i)
    assert.equal((await db.query('delete from storage.objects')).affectedRows,0)
    await actor(4)
    assert.equal(await readImage(),1)
    await actor(5)
    assert.equal(await readImage(),0)
    await db.exec('reset role')
    await db.query('update public.user_profiles set is_active = false where id = $1', [user(4)])
    await actor(4)
    assert.equal(await readImage(),0)
    await db.exec('reset role; set role anon')
    assert.equal(await readImage(),0)
  } finally { await db.close() }
})
