import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import test from 'node:test'

const engine = process.env.PGLITE_MODULE
test('Maintenance permissions, PM work orders and full leadership scope', { skip: !engine }, async () => {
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
    await db.exec(`
      create table configuration_private.super_admins(user_id uuid primary key);
      insert into configuration_private.super_admins values ('${user(1)}');
      create table public.checklist_submissions(id uuid primary key default gen_random_uuid(),location_id uuid,
        template_key text,template_snapshot jsonb,answers jsonb,status text,period_date date,submitted_at timestamptz,manager_name text);
      create table public.downtime_logs(id uuid,location_id uuid,started_at timestamptz,ended_at timestamptz,reason text,details text,resolution_notes text);
    `)
    for (const file of names.filter(n => n.startsWith('2026121302')).sort()) {
      await db.exec(await readFile(new URL(file, migrations),'utf8'))
    }
    const site='10000000-0000-4000-8000-000000000001'
    const board = async () => (await db.query("select public.maintenance_board('2026-12-08') b")).rows[0].b
    await actor(2)
    const meeting=await save({ kind:'one_on_one',location_id:site,gm_id:user(4),status:'draft',
      meeting_date:'2026-12-10',scheduled_time:'09:00', coaching:{private:'sample'} })
    const open = () => db.query('select public.leadership_open_entry($1)',[meeting.id])
    await actor(1)
    await assert.rejects(open,/unavailable/)
    await db.exec(`reset role;
      alter table public.user_profiles add column email text;
      update public.user_profiles set email=right(id::text,1)||'@example.test';
      create table auth.users as select id,email,deleted_at,now() as email_confirmed_at,null::timestamptz as banned_until from public.user_profiles;
      create or replace function configuration_private.is_super_admin(p_actor uuid) returns boolean
      language sql stable security definer set search_path='' as $$
        select exists(select from configuration_private.super_admins s join public.user_profiles p on p.id=s.user_id
          where p.id=p_actor and p.is_active and p.deleted_at is null and p.role='admin')
      $$;
    `)
    const provision = await readFile(new URL('../../../scripts/sql/activate_facilities_roster.sql',import.meta.url),'utf8')
    const roster = last => {
      const ids=[1,2,4,6,7,last]
      return provision.replace(/[a-f0-9]{64}/g,()=>createHash('sha256').update(ids.shift()+'@example.test').digest('hex'))
    }
    await assert.rejects(db.exec(roster(9)),/Six distinct/)
    await db.exec(roster(5))
    await db.exec(roster(5))
    await db.exec(`
      insert into public.checklist_submissions(location_id,template_key,period_date,status,template_snapshot,answers)
      values ('${site}','weekly_pm','2026-12-08','draft',
        '{"definition":[{"id":"a","text":"Pump"},{"id":"b","condition":{"item_id":"a","value":"No"}}]}',
        '{"a":{"value":"Yes","service":true},"b":{"service":true}}');`)
    await actor(1)
    await open()
    assert.equal((await board()).jobs,null)
    await actor(3)
    await assert.rejects(open,/unavailable/)
    await assert.rejects(board,/insufficient_privilege|permission denied/)
    await actor(4)
    await open()
    await db.exec("reset role; update public.checklist_submissions set status='submitted'; update public.checklist_submissions set answers=answers")
    await actor(5)
    await assert.rejects(open,/unavailable/)
    const data=await board()
    assert.equal(data.jobs.length,1)
    assert.equal(data.pm[0].items.length,1)
    const update=()=>db.query("select public.maintenance_save($1,1,null,null,'Waiting for parts','Seal','Ordered')",[data.jobs[0].id])
    await update()
    await assert.rejects(update,/changed/)
    await db.exec("reset role; update public.checklist_submissions set answers='{}'")
    await actor(5)
    const [job]=(await board()).jobs
    assert.equal(job.withdrawn,true)
    assert.equal(job.parts,'Seal')
    await db.exec(`reset role; update public.user_profiles set is_active=false where id='${user(5)}'`)
    await actor(5)
    await assert.rejects(board,/insufficient_privilege|permission denied/)
    await db.exec('reset role;set role anon')
    await assert.rejects(board,/permission denied/)
  } finally { await db.close() }
})
