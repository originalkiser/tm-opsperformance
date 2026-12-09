import assert from 'node:assert/strict'
import test from 'node:test'
import { fingerprintReviewFeed } from '../src/utils/customerReviewFeed.js'

const review = { code: '9001', date: '2026-12-08', source: 'Google', reviewer: 'Example', rating: 5, message: 'Thanks', response: '' }

test('fingerprint ignores ordering and excluded columns but includes content and row multiplicity', async () => {
  const other = { ...review, source: 'Facebook' }
  const baseline = await fingerprintReviewFeed([review, other, review])
  assert.deepEqual(baseline.rows.filter(row => row.source === 'Google').map(row => row.occurrence), [1, 2])
  assert.equal((await fingerprintReviewFeed([other, { ...review, privateResponse: 'ignored' }, review])).fingerprint, baseline.fingerprint)
  assert.notEqual((await fingerprintReviewFeed([review, other])).fingerprint, baseline.fingerprint)
  assert.notEqual((await fingerprintReviewFeed([review, other, { ...review, response: 'Updated' }])).fingerprint, baseline.fingerprint)
})
