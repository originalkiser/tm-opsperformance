import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Runs the real SQL migration in a disposable PGlite PostgreSQL instance:
// PGLITE_MODULE=@electric-sql/pglite node --test tests/auditResponseEvidenceDb.test.mjs
const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('database migration enforces per-response evidence rules on submit and reviewer revision without blocking drafts', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage; create schema checklist_private;
    create schema configuration_private; create schema leadership_private;

    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;
    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
    create table public.user_profiles(id uuid primary key, name text, role text, location_id uuid, is_active boolean default true, deleted_at timestamptz);
    create table public.locations(id uuid primary key, site_code text, name text, market text, timezone text default 'UTC');
    create table public.manager_locations(manager_id uuid, location_id uuid);
    create table public.edit_audit_log(id uuid default gen_random_uuid(), table_name text, location_id uuid, period date, changed_by uuid, changed_by_name text, summary text, old_values jsonb, new_values jsonb);
    create table public.checklist_submissions(
      id uuid primary key default gen_random_uuid(), location_id uuid, template_key text, period_date date,
      status text, revision integer default 1, answers jsonb default '{}'::jsonb, manager_name text default '',
      template_snapshot jsonb default '{}'::jsonb, audit_approval jsonb, created_by uuid, created_by_guest uuid,
      submitted_at timestamptz, updated_at timestamptz default now()
    );
    create table public.checklist_attachments(
      id uuid primary key default gen_random_uuid(), submission_id uuid, item_id text, kind text,
      object_path text, created_by uuid, created_by_guest uuid, working_copy_id uuid, created_at timestamptz default now()
    );
    create table checklist_private.working_copies(id uuid primary key default gen_random_uuid(), submission_id uuid, answers jsonb);
    create table checklist_private.versions(id uuid primary key default gen_random_uuid(), submission_id uuid, revision integer, answers jsonb, actor_user uuid, actor_guest uuid, evidence_ids uuid[]);
    create table checklist_private.review_comments(id uuid primary key, submission_id uuid, revision integer, item_id text, photo_id uuid, question text, author_id uuid, author_name text, body text, sent_at timestamptz default now());
    create table checklist_private.review_recipients(comment_id uuid, recipient uuid, read_at timestamptz, primary key(comment_id, recipient));
    create table checklist_private.photo_rollout(singleton boolean primary key default true, enforced boolean default false);
    insert into checklist_private.photo_rollout(singleton, enforced) values (true, false);
    create table checklist_private.photo_fingerprints(attachment_id uuid, legacy boolean, state text);
    create table checklist_private.answer_revisions(
      id uuid primary key default gen_random_uuid(), submission_id uuid, item_id text,
      original_value text, revised_value text, reason text, photo_attachment_id uuid
    );
    create function checklist_private.qr_template_allowed(text) returns boolean language sql immutable as $$ select false $$;
    create function checklist_private.evidence_ids(s public.checklist_submissions, p_work uuid default null) returns uuid[] language sql stable as $$
      select coalesce(array_agg(id), '{}'::uuid[]) from public.checklist_attachments where submission_id = s.id;
    $$;
  `)

  await db.exec(await migration('20261231140000_audit_response_evidence_rules'))

  await db.exec(`
    insert into public.checklist_submissions(id, template_key, status, template_snapshot)
    values (
      md5('s1')::uuid, 'monthly_site_assessment', 'draft',
      '{"definition":[
        {"id":"q1","text":"Signage","type":"passfail","options":["Passed","Failed"],"failure_values":["Failed"],"na_allowed":true,
         "response_evidence":{"Passed":"photo_or_note","Failed":"photo_and_note","N/A":"none"}}
      ]}'::jsonb
    );
    insert into storage.objects(bucket_id, name) values ('manager-checklist-evidence', 'sig.png'), ('manager-checklist-evidence', 'p1.jpg');
    insert into public.checklist_attachments(id, submission_id, item_id, kind, object_path) values
      (md5('sig')::uuid, md5('s1')::uuid, null, 'signature', 'sig.png');
  `)

  // Draft save succeeds with incomplete evidence.
  await db.query(`select checklist_private.validate_answers_before_photo_counts(s, '{"q1":{"value":"Passed"}}'::jsonb, 'Pat', false, null) from public.checklist_submissions s where id = md5('s1')::uuid`)

  // Submit with Passed (photo_or_note): blocked with neither, passes with note.
  await assert.rejects(() => db.query(`select checklist_private.validate_answers_before_photo_counts(s, '{"q1":{"value":"Passed"}}'::jsonb, 'Pat', true, null) from public.checklist_submissions s where id = md5('s1')::uuid`), /Photo or note required/)
  await db.query(`select checklist_private.validate_answers_before_photo_counts(s, '{"q1":{"value":"Passed","explanation":"Clean"}}'::jsonb, 'Pat', true, null) from public.checklist_submissions s where id = md5('s1')::uuid`)

  // Submit with N/A (explicit none): passes with neither photo nor note.
  await db.query(`select checklist_private.validate_answers_before_photo_counts(s, '{"q1":{"value":"N/A"}}'::jsonb, 'Pat', true, null) from public.checklist_submissions s where id = md5('s1')::uuid`)

  // Submit with Failed (photo_and_note): blocked without photo, passes once photo is attached.
  await assert.rejects(() => db.query(`select checklist_private.validate_answers_before_photo_counts(s, '{"q1":{"value":"Failed","explanation":"Broken"}}'::jsonb, 'Pat', true, null) from public.checklist_submissions s where id = md5('s1')::uuid`), /Photo required/)
  await db.exec(`insert into public.checklist_attachments(id, submission_id, item_id, kind, object_path) values (md5('p1')::uuid, md5('s1')::uuid, 'q1', 'photo', 'p1.jpg')`)
  await db.query(`select checklist_private.validate_answers_before_photo_counts(s, '{"q1":{"value":"Failed","explanation":"Broken"}}'::jsonb, 'Pat', true, null) from public.checklist_submissions s where id = md5('s1')::uuid`)

  // Reviewer revision trigger requires photo when Failed rule is photo_and_note.
  await assert.rejects(
    () => db.query(`insert into checklist_private.answer_revisions(submission_id, item_id, original_value, revised_value, reason, photo_attachment_id) values (md5('s1')::uuid, 'q1', 'Passed', 'Failed', 'Broken sign', null)`),
    /supporting photo is required/i
  )
  await db.query(`insert into checklist_private.answer_revisions(submission_id, item_id, original_value, revised_value, reason, photo_attachment_id) values (md5('s1')::uuid, 'q1', 'Passed', 'Failed', 'Broken sign', md5('p1')::uuid)`)
})
