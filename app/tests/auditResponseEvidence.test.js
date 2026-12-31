import test from 'node:test'
import assert from 'node:assert/strict'
import { RESPONSE_EVIDENCE_OPTIONS, responseEvidenceRule, requiredChecklistPhotos, checklistExplanationRequired, validateChecklist } from '../src/utils/checklistRules.js'

const sig = [{ kind: 'signature', item_id: null, id: 'sig-1' }]
const photo = (id, item = 'q1') => ({ kind: 'photo', item_id: item, id })

test('RESPONSE_EVIDENCE_OPTIONS exposes all six required dropdown choices', () => {
  assert.deepEqual(RESPONSE_EVIDENCE_OPTIONS.map(([v]) => v), ['', 'none', 'photo', 'note', 'photo_or_note', 'photo_and_note'])
})

test('unset rule preserves legacy behavior while explicit none requires neither photo nor note', () => {
  const legacyItem = { id: 'q1', type: 'passfail', options: ['Passed', 'Failed'], failure_values: ['Failed'], photo_required: true, photo_min_count: 1, na_allowed: true }
  // Unset: Failed requires both explanation (legacy failure_values) and photo (legacy photo_required).
  assert.equal(responseEvidenceRule(legacyItem, 'Failed', true), null)
  assert.equal(requiredChecklistPhotos(legacyItem, { value: 'Failed' }, true), 1)
  assert.equal(checklistExplanationRequired(legacyItem, 'Failed', [legacyItem], true), true)

  // Explicit none: overrides legacy requirements for that response.
  const noneItem = { ...legacyItem, response_evidence: { Failed: 'none' } }
  assert.equal(responseEvidenceRule(noneItem, 'Failed', true), 'none')
  assert.equal(requiredChecklistPhotos(noneItem, { value: 'Failed' }, true), 0)
  assert.equal(checklistExplanationRequired(noneItem, 'Failed', [noneItem], true), false)
  assert.deepEqual(validateChecklist([noneItem], { q1: { value: 'Failed' } }, sig, 'Pat Auditor', true, 'monthly_site_assessment'), {})
})

test('photo, note, photo_or_note, and photo_and_note rules validate accurately and preserve photo_min_count', () => {
  const item = {
    id: 'q1', type: 'passfail', options: ['Passed', 'Failed'], failure_values: ['Failed'], na_allowed: true,
    photo_min_count: 2, photo_required: true,
    response_evidence: { Passed: 'photo_or_note', Failed: 'photo_and_note', 'N/A': 'note' },
  }
  // Passed (photo_or_note): fails with neither, passes with note alone, passes with 2 photos alone.
  assert.ok(validateChecklist([item], { q1: { value: 'Passed' } }, sig, 'Pat', true, 'monthly_site_assessment').q1)
  assert.deepEqual(validateChecklist([item], { q1: { value: 'Passed', explanation: 'Looks good' } }, sig, 'Pat', true, 'monthly_site_assessment'), {})
  assert.deepEqual(validateChecklist([item], { q1: { value: 'Passed' } }, [...sig, photo('p1'), photo('p2')], 'Pat', true, 'monthly_site_assessment'), {})

  // Failed (photo_and_note): requires BOTH note and 2 photos (preserving photo_min_count).
  assert.ok(validateChecklist([item], { q1: { value: 'Failed', explanation: 'Damaged' } }, [...sig, photo('p1')], 'Pat', true, 'monthly_site_assessment').q1)
  assert.deepEqual(validateChecklist([item], { q1: { value: 'Failed', explanation: 'Damaged' } }, [...sig, photo('p1'), photo('p2')], 'Pat', true, 'monthly_site_assessment'), {})

  // N/A (note): requires note, no photo.
  assert.ok(validateChecklist([item], { q1: { value: 'N/A' } }, sig, 'Pat', true, 'monthly_site_assessment').q1)
  assert.deepEqual(validateChecklist([item], { q1: { value: 'N/A', explanation: 'Equipment not installed' } }, sig, 'Pat', true, 'monthly_site_assessment'), {})
})

test('daily and weekly operational checklists ignore response_evidence rules', () => {
  const item = { id: 'q1', type: 'passfail', options: ['Passed', 'Failed'], failure_values: ['Failed'], response_evidence: { Failed: 'none' } }
  assert.equal(responseEvidenceRule(item, 'Failed', false), null)
  assert.equal(checklistExplanationRequired(item, 'Failed', [item], false), true)
})
