import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

// Runs the real SQL migration in a disposable PGlite PostgreSQL database:
// PGLITE_MODULE=@electric-sql/pglite node --test tests/gmAuditAccessAndCommentsDb.test.mjs
const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('GM read-only audit access, consecutive comments, zero-recipient fallback, cross-location denial, and GM reassignment in PGlite', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage; create schema checklist_private; create schema leadership_private;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid',true),'')::uuid $$;
    create function auth.jwt() returns jsonb language sql stable as $$ select '{"is_anonymous":"false"}'::jsonb $$;
    create table public.locations(id uuid primary key, site_code text, name text, market text, timezone text default 'UTC');
    create table public.user_profiles(id uuid primary key, name text, role text, location_id uuid, is_active boolean default true, deleted_at timestamptz);
    create table public.checklist_submissions(
      id uuid primary key default gen_random_uuid(), location_id uuid, template_key text, period_date date,
      status text, revision integer default 1, answers jsonb default '{}'::jsonb,
      template_snapshot jsonb default '{}'::jsonb, created_by uuid
    );
    create table public.checklist_attachments(id uuid primary key default gen_random_uuid(), submission_id uuid, item_id text, kind text);
    create table checklist_private.qr_grants(id uuid primary key, location_id uuid, is_active boolean default true);
    create table leadership_private.entries(id uuid primary key, kind text, market text, meeting_date date, finished_at timestamptz);
    create table leadership_private.actions(
      id uuid primary key default gen_random_uuid(), entry_id uuid, owner_id uuid, assigned_by uuid, assigned_site uuid,
      action text, target text, due_date date, priority text default 'Normal', started boolean default false,
      disposition text, completed_at timestamptz, completed_by uuid,
      source_submission_id uuid, source_item_id text, created_at timestamptz default now()
    );
    create table leadership_private.action_events(id serial primary key, action_id uuid, actor uuid, operation text, note text, evidence text, occurred timestamptz default now());
    create function checklist_private.qr_template_allowed(text) returns boolean language sql immutable as $$ select true $$;
    create function checklist_private.assigned(p_loc uuid, p_actor uuid) returns boolean language sql stable as $$
      select exists(select 1 from public.user_profiles p where p.id = p_actor and p.is_active and p.deleted_at is null and (p.role = 'admin' or p.location_id = p_loc));
    $$;
    create function checklist_private.evidence_ids(s public.checklist_submissions) returns uuid[] language sql stable as $$ select '{}'::uuid[] $$;
    create function leadership_private.action_access(a leadership_private.actions, e leadership_private.entries) returns boolean language sql stable as $$ select false $$;
    create function checklist_private.store_submission_review(s public.checklist_submissions, p_actor uuid) returns boolean language sql stable as $$ select false $$;
    create function checklist_private.actor_allowed(s public.checklist_submissions, p_actor uuid, p_guest uuid, p_write boolean default false) returns boolean language sql stable as $$
      select p_actor is not null and checklist_private.assigned(s.location_id, p_actor)
        and (s.created_by is not distinct from p_actor or (not p_write and (exists(select 1 from public.user_profiles u where u.id = p_actor and u.role = 'admin') or checklist_private.store_submission_review(s, p_actor))));
    $$;
  `)

  // Load checklist_review_comments from 20261223170000, then apply our new migration.
  await db.exec(await migration('20261223170000_checklist_review_comments'))
  await db.exec(await migration('20261231160000_gm_audit_review_access_and_comments'))

  await db.exec(`
    insert into public.locations(id, site_code, name, market) values
      (md5('site1')::uuid, '1520', 'Cleveland', 'North'),
      (md5('site2')::uuid, '1599', 'Other', 'South');
    insert into public.user_profiles(id, name, role, location_id, is_active) values
      (md5('admin')::uuid, 'Admin Reviewer', 'admin', null, true),
      (md5('gm1')::uuid, 'Current GM', 'store', md5('site1')::uuid, true),
      (md5('gm_inactive')::uuid, 'Inactive GM', 'store', md5('site1')::uuid, false),
      (md5('gm2')::uuid, 'Other Site GM', 'store', md5('site2')::uuid, true);
  `)

  const snapshot = JSON.stringify({
    name: 'Monthly Site Assessment',
    definition: [
      { id: 'q1', text: 'Signage clean', type: 'passfail', options: ['Passed', 'Failed'] },
      { id: 'q2', text: 'Vacuum lot', type: 'passfail', options: ['Passed', 'Failed'] },
    ],
  })

  // 1. Test all submitter types (current GM, previous GM, AM, Super Admin, Store QR) on both audit types.
  for (const [label, createdBy, templateKey] of [
    ['current_gm', "md5('gm1')::uuid", 'monthly_site_assessment'],
    ['prev_gm', "md5('gm_old')::uuid", 'monthly_site_assessment'],
    ['am', "md5('admin')::uuid", 'monthly_site_assessment'],
    ['qr', 'null', 'quarterly_safety_audit'],
  ]) {
    await db.exec(`
      insert into public.checklist_submissions(id, location_id, template_key, period_date, status, revision, answers, template_snapshot, created_by)
      values (md5('${label}')::uuid, md5('site1')::uuid, '${templateKey}', '2026-12-01', 'submitted', 1, '{"q1":{"value":"Passed"},"q2":{"value":"Failed"}}'::jsonb, '${snapshot}'::jsonb, ${createdBy});
    `)
    // Active GM at site1 has read-only access (p_write = false); cannot write unless created_by = gm1.
    const readOk = (await db.query(`select checklist_private.actor_allowed(s, md5('gm1')::uuid, null, false) as ok from public.checklist_submissions s where id = md5($1)::uuid`, [label])).rows[0].ok
    const writeOk = (await db.query(`select checklist_private.actor_allowed(s, md5('gm1')::uuid, null, true) as ok from public.checklist_submissions s where id = md5($1)::uuid`, [label])).rows[0].ok
    assert.equal(readOk, true, `${label}: active GM should have read-only access`)
    assert.equal(writeOk, label === 'current_gm', `${label}: only original creator should have write access`)

    // Cross-location GM and inactive GM are denied.
    const otherOk = (await db.query(`select checklist_private.actor_allowed(s, md5('gm2')::uuid, null, false) as ok from public.checklist_submissions s where id = md5($1)::uuid`, [label])).rows[0].ok
    const inactiveOk = (await db.query(`select checklist_private.actor_allowed(s, md5('gm_inactive')::uuid, null, false) as ok from public.checklist_submissions s where id = md5($1)::uuid`, [label])).rows[0].ok
    assert.equal(otherOk, false, `${label}: other-location GM must be denied`)
    assert.equal(inactiveOk, false, `${label}: inactive GM must be denied`)
  }

  // 2. Consecutive comments on the same QR-submitted audit both succeed and notify active GM.
  await db.query(`select set_config('test.uid', md5('admin')::uuid::text, false)`)
  const c1 = (await db.query(`select public.checklist_review_comments('send', md5('qr')::uuid, null, 1, 'q1', null, md5('c1')::uuid, 'First comment') as res`)).rows[0].res
  const c2 = (await db.query(`select public.checklist_review_comments('send', md5('qr')::uuid, null, 1, 'q2', null, md5('c2')::uuid, 'Second comment') as res`)).rows[0].res
  assert.deepEqual(c1, { sent: true, recipients: 1 })
  assert.deepEqual(c2, { sent: true, recipients: 1 })

  // 3. When no active GM exists at site1, comment still saves with recipients: 0.
  await db.exec(`update public.user_profiles set is_active = false where id = md5('gm1')::uuid`)
  const c3 = (await db.query(`select public.checklist_review_comments('send', md5('qr')::uuid, null, 1, 'q1', null, md5('c3')::uuid, 'Saved without recipient') as res`)).rows[0].res
  assert.deepEqual(c3, { sent: true, recipients: 0 })

  // 4. Newly assigned GM sees unresolved audit-linked corrective action and can complete it.
  await db.exec(`
    insert into leadership_private.actions(id, entry_id, owner_id, assigned_by, assigned_site, action, target, due_date, source_submission_id, source_item_id)
    values (md5('act1')::uuid, null, md5('gm1')::uuid, md5('admin')::uuid, md5('site1')::uuid, 'Fix signage', 'Monthly Site Assessment', '2027-01-10', md5('am')::uuid, 'q1');
    insert into public.user_profiles(id, name, role, location_id, is_active) values (md5('gm_new')::uuid, 'New GM', 'store', md5('site1')::uuid, true);
  `)
  await db.query(`select set_config('test.uid', md5('gm_new')::uuid::text, false)`)
  const actions = (await db.query(`select public.meeting_actions() as items`)).rows[0].items
  assert.equal(actions.length, 1)
  assert.equal(actions[0].action, 'Fix signage')
  await db.query(`select public.update_meeting_action(md5('act1')::uuid, 'complete', 'Signage replaced')`)
  const done = (await db.query(`select completed_at is not null as done from leadership_private.actions where id = md5('act1')::uuid`)).rows[0].done
  assert.equal(done, true)
})
