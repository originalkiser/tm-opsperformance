import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const engine = process.env.PGLITE_MODULE
const sql = file => readFile(new URL('../supabase/migrations/' + file + '.sql', import.meta.url), 'utf8')

test('PM legacy validation accepts just a final signature and preserves other requirements', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())
  await db.exec(`
    create schema checklist_private;
    create schema storage;
    create table public.checklist_submissions(template_key text, template_snapshot jsonb);
    create table public.checklist_attachments(id uuid, kind text, item_id text, object_path text, working_copy_id uuid);
    create table storage.objects(bucket_id text, name text);
    create table checklist_private.photo_rollout(singleton boolean, enforced boolean);
    create table checklist_private.photo_fingerprints(attachment_id uuid, legacy boolean, state text);
    create function checklist_private.qr_template_allowed(text) returns boolean language sql as 'select true';
    create function checklist_private.evidence_ids(public.checklist_submissions,uuid) returns uuid[] language sql as
      'select array(select id from public.checklist_attachments)';
    insert into storage.objects values ('manager-checklist-evidence','final');
    insert into public.checklist_attachments values (gen_random_uuid(),'signature',null,'final',null);
  `)
  const baseline = await sql('20261130202452_operational_checklist_validation_followups')
  await db.exec(baseline.slice(baseline.indexOf('create or replace function'),baseline.indexOf('create or replace function configuration_private')))
  const run = (key='weekly_pm',name='Test Employee',answers={q:{value:'Yes'}},work=null) => db.query(`
    select checklist_private.validate_answers_before_photo_counts(
      row($1,'{"definition":[{"id":"q","text":"Check","options":["Yes"],"signature_required":true}]}')::public.checklist_submissions,
      $2::jsonb,$3,true,$4::uuid)`,[key,JSON.stringify(answers),name,work])
  await assert.rejects(run(),/Item signature required/)
  await db.exec(await sql('20261222210000_weekly_pm_single_signature'))
  await run()
  await assert.rejects(run('opening'),/Item signature required/)
  await assert.rejects(run('weekly_pm',' '),/Full name required/)
  await assert.rejects(run('weekly_pm','Test Employee',{}),/Required response/)
  await assert.rejects(run('weekly_pm','Test Employee',undefined,'00000000-0000-0000-0000-000000000001'),/new drawn final signature/)
  await db.exec("update public.checklist_attachments set item_id='q'")
  await assert.rejects(run(),/new drawn final signature/)
})
