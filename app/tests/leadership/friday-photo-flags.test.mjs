import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const engine = process.env.PGLITE_MODULE
test('Friday photo flags inherit scope, retain the original evidence, and include unresolved older periods', { skip: !engine }, async () => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  try {
    await db.exec(await readFile(new URL('workspace_postgres.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../../supabase/migrations/20261203232239_leadership_workspace.sql', import.meta.url), 'utf8'))
    await db.exec(`
      create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
      create schema checklist_private;
      create function checklist_private.can_read_submission(uuid) returns boolean language sql stable as $$
        select exists (select 1 from public.user_profiles where id=auth.uid() and role='admin' and is_active and deleted_at is null)
      $$;
      create table public.checklist_submissions(id uuid primary key, location_id uuid, period_date date,
        status text, submitted_at timestamptz, template_key text, template_snapshot jsonb);
      create table public.checklist_attachments(id uuid primary key, submission_id uuid, kind text, object_path text, item_id text);
      insert into public.checklist_submissions values ('20000000-0000-4000-8000-000000000001',
        '10000000-0000-4000-8000-000000000003','2026-11-28','submitted',now(),'opening',
        '{"definition":[{"id":"x","text":"Inspect entry"}]}');
      insert into public.checklist_attachments values ('30000000-0000-4000-8000-000000000001',
        '20000000-0000-4000-8000-000000000001','photo','synthetic/original','x');
    `)
    await db.exec(await readFile(new URL('../../supabase/migrations/20261211144318_friday_checklist_photo_flags.sql', import.meta.url), 'utf8'))
    const attachment = '30000000-0000-4000-8000-000000000001'
    async function actor(index) {
      await db.exec('reset role; set role authenticated')
      await db.query("select set_config('request.jwt.claim.sub',$1,false)", ['00000000-0000-4000-8000-00000000000' + index])
    }
    const flag = addressed => db.query("select public.set_friday_photo_flag($1,'quality','Use a clearer photo',$2)",[attachment,addressed])
    const list = async (market, selected = []) => (await db.query(
      "select public.friday_photo_flags($1,'2026-12-06','2026-12-10',$2) as flags",[market,selected])).rows[0].flags
    await actor(2)
    await assert.rejects(() => flag(null), /unavailable/)
    await actor(3)
    await flag(null)
    assert.equal((await list('North'))[0].question, 'Inspect entry')
    assert.deepEqual(await list('South', [attachment]), [])
    await actor(4)
    assert.deepEqual(await list('North', [attachment]), [])
    await actor(3)
    await flag(true)
    assert.deepEqual(await list('North'), [])
    assert.equal((await list('North',[attachment]))[0].object_path,'synthetic/original')
    await db.exec('reset role')
    const state = (await db.query('select status from public.checklist_submissions')).rows[0]
    assert.equal(state.status,'submitted')
  } finally { await db.close() }
})
