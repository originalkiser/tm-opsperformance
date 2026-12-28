import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const engine = process.env.PGLITE_MODULE
test('Daily photo flags go to one Market meeting while other flags retain GM and market review', { skip: !engine }, async () => {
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
    // Load the original GM function without its unrelated payroll dependencies.
    const hours = await readFile(new URL('../../supabase/migrations/20261216010000_meeting_hours.sql', import.meta.url), 'utf8')
    await db.exec(hours.slice(hours.indexOf('create function public.gm_meeting_photos'), hours.indexOf('-- Project only')))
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
    await db.exec(await readFile(new URL('../../supabase/migrations/20261223010000_daily_photo_market_only.sql', import.meta.url), 'utf8'))
    await db.exec(await readFile(new URL('../../supabase/migrations/20261228150100_flagged_photo_review.sql', import.meta.url), 'utf8'))
    const queue = async () => (await db.query('select public.outstanding_photos() as flags')).rows[0].flags
    const remove = stamp => db.query('select public.remove_photo_flag($1,$2)', [attachment,stamp])
    const gm = async () => (await db.query(
      "select public.gm_meeting_photos('10000000-0000-4000-8000-000000000003','2026-12-06','2026-12-14') as flags")).rows[0].flags
    const monday = async () => (await db.query(
      "select public.friday_photo_flags('North','2026-12-06','2026-12-12','{}') as flags")).rows[0].flags
    for (const key of ['opening','midday','closing','weekly','weekly_pm','monthly_site_assessment']) {
      await db.exec('reset role')
      await db.query('update public.checklist_submissions set template_key=$1',[key])
      await actor(3)
      await flag(null)
      await db.exec("reset role; update leadership_private.checklist_photo_flags set flagged_at='2026-12-09 18:00Z'")
      await actor(3)
      const daily = ['opening','midday','closing'].includes(key)
      assert.equal((await gm()).length,daily ? 0 : 1,key)
      assert.equal((await list('North')).length,1,key)
      assert.equal((await monday()).length,daily ? 0 : 1,key)
      assert.deepEqual(await list('South',[attachment]),[])
    }
    // Sunday flags reach Monday despite Saturday's reporting cutoff.
    await db.exec("reset role; update public.checklist_submissions set template_key='opening'; update leadership_private.checklist_photo_flags set flagged_at='2026-12-13 18:00Z'")
    await actor(3)
    assert.deepEqual(await list('North'),[])
    assert.equal((await monday()).length,1)
    await flag(true)
    assert.deepEqual(await monday(),[])
    assert.equal((await list('North',[attachment])).length,1)
    // It is still Friday in Chicago. A Friday flag after publication moves to Monday.
    await db.exec(`reset role;
      update leadership_private.checklist_photo_flags set flagged_at='2026-12-12 01:00Z',addressed_at=null;`)
    await actor(3)
    assert.equal((await list('North')).length,1)
    await db.exec(`reset role;
      insert into leadership_private.entries(kind,market,meeting_date,status,finished_at,reviewer_id,created_by,site_ids)
      values('friday','North','2026-12-11','published','2026-12-11 19:00Z',
        '00000000-0000-4000-8000-000000000003','00000000-0000-4000-8000-000000000003','{}')`)
    await actor(3)
    assert.deepEqual(await list('North'),[])
    assert.equal((await monday()).length,1)
    const [pending] = await queue()
    assert.equal(pending.evidence_id,attachment)
    await actor(4)
    assert.deepEqual(await queue(),[])
    await assert.rejects(remove(pending.flagged_at), /unavailable/)
    assert.deepEqual(await monday(),[])
    await actor(3)
    await assert.rejects(remove('2020-01-01T00:00Z'), /changed/)
    await remove(pending.flagged_at)
    assert.deepEqual(await queue(),[])
    assert.deepEqual(await monday(),[])
    assert.equal((await list('North',[attachment]))[0].object_path,'synthetic/original')
    await db.exec('reset role')
    const state = (await db.query('select status from public.checklist_submissions')).rows[0]
    assert.equal(state.status,'submitted')
  } finally { await db.close() }
})
