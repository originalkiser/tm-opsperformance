import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseOnlineCancellationCsv } from '../src/utils/onlineCancellationCsv.js'

const header = 'ticket_id,location_name,membership_start_date,cancellation_request_date,days_as_member,cancellation_reason,member_comments'
const row = '0001,1520 Example,12/1/2026,12/2/2026,1,Service Experience,"quote ""here"",\nnext line"'

test('preserves quoted comments and ticket identity, and normalizes known aliases', () => {
  const [record] = parseOnlineCancellationCsv('\uFEFF' + header + '\r\n' + row)
  assert.equal(record.ticket_id, '0001')
  assert.equal(record.site_code, '1520')
  assert.equal(record.normalized_reason, 'Service')
  assert.equal(record.cancellation_reason, 'Service Experience')
  assert.equal(record.member_comments, 'quote "here",\nnext line')
})

test('reports every service reason as Service and keeps the original text', () => {
  for (const reason of ['Service', 'Service Quality', 'Service Staff', 'Service Experience']) {
    const [record] = parseOnlineCancellationCsv([header, row.replace('Service Experience', reason)].join('\n'))
    assert.equal(record.normalized_reason, 'Service')
    assert.equal(record.cancellation_reason, reason)
  }
})

test('reads YYYY-MM-DD dates the same as M/D/YYYY', () => {
  const iso = row.replace('12/1/2026', '2026-12-01').replace('12/2/2026', '2026-12-02')
  assert.deepEqual(parseOnlineCancellationCsv([header, iso].join('\n')), parseOnlineCancellationCsv([header, row].join('\n')))
  assert.throws(() => parseOnlineCancellationCsv([header, iso.replace('2026-12-02', '2026-02-30')].join('\n')), /invalid date/)
})

test('reads the two-digit years Excel saves as 20YY', () => {
  const short = row.replace('12/1/2026', '12/1/26').replace('12/2/2026', '12/2/26')
  assert.deepEqual(parseOnlineCancellationCsv([header, short].join('\n')), parseOnlineCancellationCsv([header, row].join('\n')))
  for (const date of ['2/30/26', '12/2/6', '12/2/026'])
    assert.throws(() => parseOnlineCancellationCsv([header, short.replace('12/2/26', date)].join('\n')), /invalid date/)
})

test('keeps unknown reasons and missing tenure distinguishable from zero', () => {
  const [record] = parseOnlineCancellationCsv(header + '\n2,1520 Example,,12/2/2026,,New reason,')
  assert.equal(record.normalized_reason, null)
  assert.equal(record.cancellation_reason, 'New reason')
  assert.equal(record.days_as_member, null)
})

test('rejects duplicates and inconsistent dates without echoing source fields', () => {
  assert.throws(() => parseOnlineCancellationCsv([header, row, row].join('\n')), /record 3: invalid or duplicate/)
  assert.throws(() => parseOnlineCancellationCsv([header, row.replace(',1,Service', ',3,Service')].join('\n')), /disagree/)
  assert.throws(() => parseOnlineCancellationCsv([header, row.replace('12\/2\/2026', '2/30/2026')].join('\n')), /invalid date/)
})

test('summaries distinguish coverage, known zero, unknown reasons and missing tenure', async () => {
  const { summarizeOnlineCancellations } = await import('../src/utils/onlineCancellationSummary.js')
  assert.equal(summarizeOnlineCancellations([], 0, 2).total, null)
  assert.equal(summarizeOnlineCancellations([], 2, 2).total, 0)
  const result = summarizeOnlineCancellations([
    { normalized_reason: 'Service', days_as_member: 0 },
    { normalized_reason: null, days_as_member: null },
    { normalized_reason: 'Cost', days_as_member: 8 },
  ], 1, 2)
  assert.equal(result.coverage, 'partial')
  assert.equal(result.medianTenure, 4)
  assert.equal(result.averageTenure, 4)
  assert.equal(result.tenureCount, 2)
  assert.equal(result.servicePercentage, 100 / 3)
  assert.ok(result.reasons.some(row => row.reason === 'Needs review'))
})
