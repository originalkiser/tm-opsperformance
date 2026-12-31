import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { locationHelpHarness } from './helpers/locationHelpHarness.js'
import { managementAuditScore, managementAuditScoreText } from '../src/utils/managementAudits.js'

const text = n => !n ? '' : typeof n === 'string' ? n : Array.isArray(n) ? n.map(text).join(' ') : text(n.props?.children)

test('AuditAnswerRevisionControl requires reason and required follow-up, supports optional photo, and submits RPC', async t => {
  const prevWin = globalThis.window
  t.after(() => { globalThis.window = prevWin })
  globalThis.window = { confirm: () => true }

  const rpcCalls = [], storageUploads = []
  let revisedPayload = null
  const row = {
    id: 'sub-1', revision: 3, template_key: 'monthly_site_assessment', status: 'submitted',
    audit_approval: { status: 'approved', name: 'Area Mgr', approved_at: '2026-12-20T15:00:00Z' },
    template_snapshot: { timezone: 'UTC', definition: [] },
    answers: { q1: { value: 'Passed' } },
  }
  const item = { id: 'q1', text: 'Signage clean', options: ['Passed', 'Failed'] }
  const followups = [{ id: 'q1-f', text: 'Describe corrective action needed', required: true }]

  const supabase = {
    storage: {
      from: bucket => ({
        upload: async (path, file, opts) => {
          storageUploads.push({ bucket, path, type: file.type, opts })
          return { error: null }
        },
      }),
    },
    rpc: async (name, args) => {
      rpcCalls.push({ name, args })
      return {
        data: {
          row: {
            ...row,
            revision: 4,
            answers: { q1: { value: 'Failed' }, 'q1-f': { value: args.p_followup_answers['q1-f'].value } },
          },
          revision_record: {
            id: 'rev-1', item_id: 'q1', original_value: 'Passed', revised_value: 'Failed',
            reason: args.p_reason, reviewer_name: 'Area Mgr', created_at: '2026-12-31T16:00:00Z',
          },
        },
        error: null,
      }
    },
  }

  const h = locationHelpHarness('components/AuditAnswerRevision', {
    supabase,
    withViewWrite: fn => fn(),
    ChecklistCamera: () => null,
  }, { row, item, followups, onRevised: data => { revisedPayload = data }, disabled: false }, 'AuditAnswerRevisionControl')

  await h.flush()
  const btn = label => h.find(n => n.type === 'button' && n.props.children === label)
  await btn('Change to Failed').props.onClick()
  await h.flush()

  // Disabled until both reason and required follow-up are entered.
  assert.equal(btn('Confirm change to Failed').props.disabled, true)
  h.find(n => n.type === 'textarea' && n.props['aria-label'] === 'Revision reason q1').props.onChange({ target: { value: ' Photo shows damaged sign ' } })
  await h.flush()
  assert.equal(btn('Confirm change to Failed').props.disabled, true)

  h.find(n => n.type === 'textarea' && n.props['aria-label'] === 'Follow-up q1-f').props.onChange({ target: { value: 'Replace damaged entrance sign by Friday' } })
  await h.flush()
  assert.equal(btn('Confirm change to Failed').props.disabled, false)

  // Attach optional supporting photo via file input.
  const photoInput = h.find(n => n.type === 'input' && n.props['aria-label'] === 'Supporting photo q1')
  photoInput.props.onChange({ target: { files: [new Blob(['img'], { type: 'image/jpeg' })], value: 'x' } })
  await h.flush()

  await btn('Confirm change to Failed').props.onClick()
  await h.flush()

  assert.equal(storageUploads.length, 1)
  assert.equal(storageUploads[0].bucket, 'manager-checklist-evidence')
  assert.equal(rpcCalls.length, 1)
  assert.equal(rpcCalls[0].name, 'revise_monthly_audit_answer')
  assert.equal(rpcCalls[0].args.p_id, 'sub-1')
  assert.equal(rpcCalls[0].args.p_revision, 3)
  assert.equal(rpcCalls[0].args.p_item_id, 'q1')
  assert.equal(rpcCalls[0].args.p_reason, 'Photo shows damaged sign')
  assert.deepEqual(rpcCalls[0].args.p_followup_answers, { 'q1-f': { value: 'Replace damaged entrance sign by Friday' } })
  assert.ok(rpcCalls[0].args.p_photo_object_path.startsWith('reviewer-revisions/sub-1/q1/'))
  assert.equal(revisedPayload.row.audit_approval.status, 'approved')
  assert.equal(revisedPayload.row.answers.q1.value, 'Failed')
  h.unmount()
})

test('AuditAnswerRevisionBadge displays reviewer metadata and GM override lock', async () => {
  const revision = {
    original_value: 'Passed',
    revised_value: 'Failed',
    reason: 'Trash overflowing in bay 2',
    reviewer_name: 'Jordan AM',
    created_at: '2026-12-31T16:00:00Z',
  }
  const h = locationHelpHarness('components/AuditAnswerRevision', {
    supabase: {}, withViewWrite: fn => fn(), ChecklistCamera: () => null,
  }, { revision, timezone: 'UTC' }, 'AuditAnswerRevisionBadge')
  await h.flush()
  const out = text(h.find(n => n.props?.role === 'note'))
  assert.match(out, /Passed\s+→\s+Failed/)
  assert.match(out, /Trash overflowing in bay 2/)
  assert.match(out, /Jordan AM/)
  assert.match(out, /Locked against GM override/)
  h.unmount()
})

test('Revising a Passed response to Failed recalculates audit score cleanly and preserves approval status', () => {
  const base = {
    status: 'submitted',
    template_key: 'monthly_site_assessment',
    audit_approval: { status: 'approved', name: 'Jordan AM', approved_at: '2026-12-20T12:00:00Z' },
    template_snapshot: {
      timezone: 'UTC',
      definition: [
        { id: 'q1', type: 'passfail', options: ['Passed', 'Failed'] },
        { id: 'q2', type: 'passfail', options: ['Passed', 'Failed'] },
      ],
    },
    answers: { q1: { value: 'Passed' }, q2: { value: 'Passed' } },
  }
  assert.deepEqual(managementAuditScore(base), { passed: 2, failed: 0, na: 0, percentage: '100.0' })
  const revised = { ...base, answers: { ...base.answers, q1: { value: 'Failed' } } }
  assert.deepEqual(managementAuditScore(revised), { passed: 1, failed: 1, na: 0, percentage: '50.0' })
  assert.match(managementAuditScoreText(revised), /^Approved by Jordan AM .*Audit score: 50\.0% · Passed: 1 · Failed: 1 · N\/A: 0$/)
})

test('Migration enforces reviewer scope, GM override lock, approval preservation, and GM notification', () => {
  const sql = readFileSync(new URL('../supabase/migrations/20261231120000_monthly_audit_reviewer_revisions.sql', import.meta.url), 'utf8')
  assert.match(sql, /create table if not exists checklist_private\.answer_revisions/)
  assert.match(sql, /can_revise_monthly_audit/)
  assert.match(sql, /configuration_private\.is_super_admin/)
  assert.match(sql, /public\.manager_locations/)
  assert.match(sql, /protect_reviewer_revisions_submissions/)
  assert.match(sql, /protect_reviewer_revisions_working_copies/)
  assert.match(sql, /if old_approval is distinct from s\.audit_approval/)
  assert.match(sql, /insert into checklist_private\.review_comments/)
  assert.match(sql, /insert into checklist_private\.review_recipients/)
})
