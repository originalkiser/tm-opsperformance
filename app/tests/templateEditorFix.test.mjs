import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { questionRemovalReason, checklistRemovalIds } from '../src/utils/checklistTemplateEditor.js'

const engine = process.env.PGLITE_MODULE
const migration = name => readFile(new URL('../supabase/migrations/' + name + '.sql', import.meta.url), 'utf8')

test('ordinary conditional follow-ups and parents can be removed on management audits while required signatures stay protected', () => {
  const parent = { id: 'q1', section: 'Admin', text: 'Check', type: 'passfail', options: ['Passed', 'Failed'] }
  const child = { id: 'q1-f', section: 'Admin', text: 'Follow-up', type: 'text', condition: { item_id: 'q1', value: 'Failed' } }
  const sigItem = { id: 'q2', section: 'Admin', text: 'Signed', type: 'passfail', signature_required: true }
  const items = [parent, child, sigItem]

  for (const key of ['monthly_site_assessment', 'quarterly_safety_audit']) {
    assert.equal(questionRemovalReason(key, child, items), '')
    assert.deepEqual([...checklistRemovalIds(key, child, items)], ['q1-f'])
    assert.equal(questionRemovalReason(key, parent, items), '')
    assert.deepEqual([...checklistRemovalIds(key, parent, items)], ['q1', 'q1-f'])
    assert.match(questionRemovalReason(key, sigItem, items), /required signature/i)
  }
})

test('validate_template migration allows response_evidence edits and independent follow-up removal in PGlite', { skip: !engine }, async t => {
  const { PGlite } = await import(engine)
  const db = new PGlite()
  t.after(() => db.close())

  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage; create schema checklist_private; create schema configuration_private;
    create table public.checklist_templates(key text primary key, name text, cadence text, definition jsonb, version integer default 1);
    create table public.checklist_submissions(id uuid primary key default gen_random_uuid(), location_id uuid, template_key text, period_date date, status text, revision integer, answers jsonb, manager_name text, template_snapshot jsonb, audit_approval jsonb, created_by uuid, created_by_guest uuid, submitted_at timestamptz, updated_at timestamptz);
    create table public.checklist_attachments(id uuid primary key default gen_random_uuid(), submission_id uuid, item_id text, kind text, object_path text, created_by uuid, created_by_guest uuid, working_copy_id uuid, created_at timestamptz);
    create table checklist_private.answer_revisions(id uuid primary key default gen_random_uuid(), submission_id uuid, item_id text, original_value text, revised_value text, reason text, photo_attachment_id uuid);
    create table checklist_private.photo_rollout(singleton boolean primary key default true, enforced boolean default false);
    create table checklist_private.photo_fingerprints(attachment_id uuid, legacy boolean, state text);
    create table configuration_private.template_versions(template_key text, version integer, definition jsonb);
    create function checklist_private.qr_template_allowed(text) returns boolean language sql immutable as $$ select false $$;
    create function checklist_private.evidence_ids(s public.checklist_submissions, p_work uuid default null) returns uuid[] language sql stable as $$ select '{}'::uuid[] $$;
  `)

  // Load validate_template from 20261130202452, then apply PR #350 + this fix migration.
  const baseSql = await migration('20261130202452_operational_checklist_validation_followups')
  const start = baseSql.indexOf('create or replace function configuration_private.validate_template')
  const end = baseSql.indexOf('$$;', start) + 3
  await db.exec(baseSql.slice(start, end))
  await db.exec(await migration('20261231140000_audit_response_evidence_rules'))
  await db.exec(await migration('20261231150000_fix_template_editor_and_followups'))

  const baseline = [
    { id: 'msa-1', section: 'Admin', number: 1, text: 'Signage', instruction: '', type: 'passfail', options: ['Passed', 'Failed'], failure_values: ['Failed'], critical: false, photo_required: false, photo_min_count: 0, na_allowed: true, required: true },
    { id: 'msa-1-f', section: 'Admin', number: 2, text: 'Explain failure', instruction: '', type: 'text', options: [], failure_values: [], critical: false, photo_required: false, photo_min_count: 0, na_allowed: false, required: true, condition: { item_id: 'msa-1', value: 'Failed' } },
    { id: 'msa-2', section: 'Admin', number: 3, text: 'Other', instruction: '', type: 'passfail', options: ['Passed', 'Failed'], failure_values: ['Failed'], critical: false, photo_required: false, photo_min_count: 0, na_allowed: false, required: true, signature_required: true },
  ]
  await db.query(`insert into public.checklist_templates(key, name, cadence, definition, version) values ('monthly_site_assessment', 'Monthly Site Assessment', 'monthly', $1::jsonb, 5)`, [JSON.stringify(baseline)])
  await db.query(`insert into configuration_private.template_versions(template_key, version, definition) values ('monthly_site_assessment', 5, $1::jsonb)`, [JSON.stringify(baseline)])

  // 1. Edit response_evidence on msa-1 AND remove independent follow-up msa-1-f -> must succeed!
  const edited = [
    { ...baseline[0], response_evidence: { Passed: 'none', Failed: 'photo_and_note', 'N/A': 'note' } },
    baseline[2],
  ]
  const res = await db.query(`select configuration_private.validate_template('monthly_site_assessment', $1::jsonb, false, 5) as normalized`, [JSON.stringify(edited)])
  assert.equal(res.rows[0].normalized.length, 2)
  assert.deepEqual(res.rows[0].normalized[0].response_evidence, { Passed: 'none', Failed: 'photo_and_note', 'N/A': 'note' })

  // 2. Attempting to remove signature_required item msa-2 must still fail!
  await assert.rejects(
    () => db.query(`select configuration_private.validate_template('monthly_site_assessment', $1::jsonb, false, 5)`, [JSON.stringify([edited[0]])]),
    /required signature/i
  )
})
