import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Runs the real migration and RPCs in a disposable PostgreSQL (PGlite) database:
// PGLITE_MODULE=@electric-sql/pglite node --test tests/auditAnswerRevisionDb.test.mjs
const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('monthly audit reviewer revision migration enforces auth, history, GM lock, approval preservation, notifications and Action Center assignments', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())

  // Minimal isolated schema matching production dependencies without touching production.
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage; create schema checklist_private;
    create schema configuration_private; create schema am_compliance_private; create schema leadership_private;

    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{}'::jsonb $$;

    create table storage.objects(id uuid default gen_random_uuid(), bucket_id text, name text);
    create table public.user_profiles(id uuid primary key, name text, email text, role text, location_id uuid, is_active boolean default true, deleted_at timestamptz);
    create table public.locations(id uuid primary key, site_code text, name text, market text, timezone text default 'UTC', is_active boolean default true);
    create table public.manager_locations(manager_id uuid, location_id uuid);
    create table public.edit_audit_log(id uuid default gen_random_uuid(), table_name text, location_id uuid, period date, changed_by uuid, changed_by_name text, summary text, old_values jsonb, new_values jsonb, created_at timestamptz default now());

    create table public.checklist_submissions(
      id uuid primary key default gen_random_uuid(),
      location_id uuid not null references public.locations(id),
      template_key text not null,
      period_date date not null,
      status text not null,
      revision integer not null default 1,
      answers jsonb not null default '{}'::jsonb,
      manager_name text not null default '',
      template_snapshot jsonb not null default '{}'::jsonb,
      audit_approval jsonb,
      created_by uuid,
      created_by_guest uuid,
      submitted_at timestamptz,
      updated_at timestamptz default now()
    );
    create table public.checklist_attachments(
      id uuid primary key default gen_random_uuid(),
      submission_id uuid not null references public.checklist_submissions(id),
      item_id text,
      kind text not null,
      object_path text not null,
      created_by uuid,
      created_by_guest uuid,
      working_copy_id uuid,
      created_at timestamptz default now()
    );
    create table checklist_private.working_copies(
      id uuid primary key default gen_random_uuid(),
      submission_id uuid not null references public.checklist_submissions(id),
      base_revision integer not null,
      answers jsonb not null default '{}'::jsonb,
      status text not null default 'editing'
    );
    create table checklist_private.versions(
      id uuid primary key default gen_random_uuid(),
      submission_id uuid not null references public.checklist_submissions(id),
      revision integer not null,
      answers jsonb not null,
      actor_user uuid,
      actor_guest uuid,
      evidence_ids uuid[] not null default '{}'
    );
    create table checklist_private.review_comments(
      id uuid primary key,
      submission_id uuid not null references public.checklist_submissions(id),
      revision integer not null,
      item_id text not null,
      photo_id uuid,
      question text not null,
      author_id uuid not null,
      author_name text not null,
      body text not null,
      sent_at timestamptz not null default now()
    );
    create table checklist_private.review_recipients(
      comment_id uuid references checklist_private.review_comments(id),
      recipient uuid not null,
      read_at timestamptz,
      primary key (comment_id, recipient)
    );
    create table leadership_private.entries(
      id uuid primary key default gen_random_uuid(),
      kind text,
      market text,
      meeting_date date,
      finished_at timestamptz,
      status text
    );
    create table leadership_private.actions(
      id uuid primary key default gen_random_uuid(),
      entry_id uuid not null references leadership_private.entries(id),
      owner_id uuid not null references public.user_profiles(id),
      assigned_by uuid references public.user_profiles(id),
      assigned_site uuid references public.locations(id),
      action text not null,
      target text not null,
      due_date date not null,
      priority text not null default 'Normal',
      started boolean not null default false,
      disposition text,
      completed_at timestamptz,
      completed_by uuid references public.user_profiles(id)
    );
    create table leadership_private.action_events(
      id serial primary key,
      action_id uuid references leadership_private.actions(id),
      actor uuid,
      operation text,
      note text,
      evidence text,
      occurred timestamptz default now()
    );

    create function configuration_private.is_super_admin(p_id uuid) returns boolean language sql stable as $$
      select p_id = md5('super')::uuid;
    $$;
    create function checklist_private.market_approver(p_market text) returns boolean language sql stable as $$
      select false;
    $$;
    create function checklist_private.actor_allowed(s public.checklist_submissions, p_actor uuid, p_guest uuid, p_write boolean) returns boolean language sql stable as $$
      select true;
    $$;
    create function checklist_private.evidence_ids(s public.checklist_submissions) returns uuid[] language sql stable as $$
      select coalesce(array_agg(id), '{}'::uuid[]) from public.checklist_attachments where submission_id = s.id;
    $$;
    create function checklist_private.record_version(s public.checklist_submissions, p_user uuid, p_guest uuid, p_ids uuid[]) returns void language sql as $$
      insert into checklist_private.versions(submission_id, revision, answers, actor_user, actor_guest, evidence_ids)
      values (s.id, s.revision, s.answers, p_user, p_guest, p_ids);
    $$;
    create function leadership_private.action_access(a leadership_private.actions, e leadership_private.entries) returns boolean language sql stable as $$
      select auth.uid() in (a.owner_id, a.assigned_by);
    $$;
    -- Replicate production trigger that resets audit_approval on revision bump so we prove our RPC preserves it.
    create function checklist_private.require_market_approval() returns trigger language plpgsql as $$
    begin
      if new.status = 'submitted' and new.template_key = 'monthly_site_assessment' and old.revision is distinct from new.revision then
        new.audit_approval := jsonb_build_object('status','pending');
      end if;
      return new;
    end;
    $$;
    create trigger require_market_approval before update of status, revision on public.checklist_submissions
      for each row execute function checklist_private.require_market_approval();
  `)

  // Apply the actual migration under test.
  await db.exec(await migration('20261231120000_monthly_audit_reviewer_revisions'))

  // Seed users, locations, and an existing approved Monthly Site Assessment.
  await db.exec(`
    insert into public.locations(id, site_code, name, market) values
      (md5('site1')::uuid, '1520', 'Cleveland', 'North'),
      (md5('site2')::uuid, '1599', 'Other Site', 'South');
    insert into public.user_profiles(id, name, role, location_id) values
      (md5('super')::uuid, 'Super Admin', 'admin', null),
      (md5('am1')::uuid, 'Assigned AM', 'area_manager', null),
      (md5('am2')::uuid, 'Other AM', 'area_manager', null),
      (md5('gm1')::uuid, 'Site GM', 'store', md5('site1')::uuid);
    insert into public.manager_locations(manager_id, location_id) values
      (md5('am1')::uuid, md5('site1')::uuid),
      (md5('am2')::uuid, md5('site2')::uuid);
    insert into public.checklist_submissions(id, location_id, template_key, period_date, status, revision, answers, manager_name, template_snapshot, audit_approval, created_by, submitted_at)
    values (
      md5('sub1')::uuid, md5('site1')::uuid, 'monthly_site_assessment', '2026-12-01', 'submitted', 2,
      '{"q1":{"value":"Passed"},"q2":{"value":"Passed"}}'::jsonb,
      'Site GM',
      '{"name":"Monthly Site Assessment","timezone":"UTC","definition":[
        {"id":"q1","text":"Signage clean","type":"passfail","options":["Passed","Failed"]},
        {"id":"q1-f","text":"Describe issue","type":"text","required":true,"condition":{"item_id":"q1","value":"Failed"}},
        {"id":"q2","text":"Vacuum lot clean","type":"passfail","options":["Passed","Failed"]}
      ]}'::jsonb,
      '{"status":"approved","name":"Assigned AM","approved_at":"2026-12-20T12:00:00Z","revision":2}'::jsonb,
      md5('gm1')::uuid, '2026-12-19T15:00:00Z'
    );
  `)

  const asUser = async key => { await db.query(`select set_config('test.uid', md5($1)::uuid::text, false)`, [key]) }

  // 1. Unassigned AM and GM are blocked.
  await asUser('am2')
  await assert.rejects(() => db.query(`select public.revise_monthly_audit_answer(md5('sub1')::uuid, 2, 'q1', 'Bad sign', '{"q1-f":{"value":"Fix"}}'::jsonb)`), /permission|privilege/i)
  await asUser('gm1')
  await assert.rejects(() => db.query(`select public.revise_monthly_audit_answer(md5('sub1')::uuid, 2, 'q1', 'Bad sign', '{"q1-f":{"value":"Fix"}}'::jsonb)`), /permission|privilege/i)

  // 2. Assigned AM succeeds, preserves approved status, records history, notifies GM, and creates open Action Center assignment.
  await asUser('am1')
  const { rows } = await db.query(`
    select public.revise_monthly_audit_answer(
      md5('sub1')::uuid, 2, 'q1', 'Entrance sign is cracked',
      '{"q1-f":{"value":"Replace cracked entrance sign"}}'::jsonb,
      null, 'Replace cracked entrance sign', '2027-01-05'::date
    ) as res
  `)
  const res = rows[0].res
  assert.equal(res.row.answers.q1.value, 'Failed')
  assert.equal(res.row.answers['q1-f'].value, 'Replace cracked entrance sign')
  assert.equal(res.row.audit_approval.status, 'approved')
  assert.equal(res.row.audit_approval.name, 'Assigned AM')
  assert.ok(res.action_id)

  // 3. Original version + revised version are both in checklist_private.versions.
  const versions = (await db.query(`select revision, answers->'q1'->>'value' as q1 from checklist_private.versions where submission_id = md5('sub1')::uuid order by revision`)).rows
  assert.deepEqual(versions, [{ revision: 2, q1: 'Passed' }, { revision: 3, q1: 'Failed' }])

  // 4. GM notification exists and is unread.
  const notif = (await db.query(`select c.body, r.recipient, r.read_at from checklist_private.review_comments c join checklist_private.review_recipients r on r.comment_id = c.id where c.submission_id = md5('sub1')::uuid`)).rows
  assert.equal(notif.length, 1)
  assert.match(notif[0].body, /Passed to Failed.*Entrance sign is cracked/)
  assert.equal(notif[0].read_at, null)

  // 5. Action Center assignment is open (not completed) and visible to BOTH GM and assigning AM.
  for (const user of ['gm1', 'am1']) {
    await asUser(user)
    const actions = (await db.query(`select public.meeting_actions() as items`)).rows[0].items
    assert.equal(actions.length, 1)
    assert.equal(actions[0].action, 'Replace cracked entrance sign')
    assert.equal(actions[0].due_date, '2027-01-05')
    assert.equal(actions[0].completed_at, null)
    assert.equal(actions[0].source_submission_id, res.row.id)
    assert.equal(actions[0].source_item_id, 'q1')
  }

  // 6. GM override protection blocks changing q1 back to Passed on submissions or working_copies.
  await assert.rejects(
    () => db.query(`update public.checklist_submissions set answers = jsonb_set(answers, '{q1,value}', '"Passed"') where id = md5('sub1')::uuid`),
    /Reviewer-revised audit item \(q1\) cannot be changed back from Failed/
  )

  // 7. Super Admin can also revise q2 on any site.
  await asUser('super')
  const res2 = (await db.query(`select public.revise_monthly_audit_answer(md5('sub1')::uuid, 3, 'q2', 'Debris in vacuum bay') as res`)).rows[0].res
  assert.equal(res2.row.answers.q2.value, 'Failed')
  assert.equal(res2.row.audit_approval.status, 'approved')
})
