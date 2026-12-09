import assert from 'node:assert/strict'
import test from 'node:test'
import { customerReviewExportSpec, fetchCustomerReviewExport, fetchCustomerReviews } from '../src/utils/customerReviewHistory.js'

test('screen requests one bounded page and the export requests subsequent pages without summaries', async () => {
  const filters = { market: 'North', sort: 'lowest', stars: 'negative', search: 'Morgan' }
  const rows = Array.from({ length: 253 }, (_, id) => ({ id: id + 1, review_date: '2026-12-01', rating: 2 }))
  const requests = []
  const client = { async rpc(name, args) {
    assert.equal(name, 'customer_review_history')
    assert.deepEqual(args.p_filters, filters)
    requests.push(args)
    const offset = args.p_cursor?.id || 0
    return { data: { rows: rows.slice(offset, offset + args.p_limit + 1) } }
  } }

  assert.equal((await fetchCustomerReviews(client, filters)).rows.length, 50)
  assert.deepEqual(await fetchCustomerReviewExport(client, filters), rows)
  assert.deepEqual(requests.map(args => [args.p_limit, args.p_include_summary, args.p_cursor?.id]), [
    [50, true, undefined], [200, false, undefined], [200, false, 200],
  ])
  assert.equal(requests.at(-1).p_cursor.rating, 2)
})

test('exports include review details and keep CSV formula-like comments inert', () => {
  const row = { review_date: '2026-12-01', site_name: 'Fixture Site', source: 'Google',
    reviewer: 'Example', rating: 3, message: ' =1+1', public_response: 'Thank you' }
  const csv = customerReviewExportSpec([row], true)
  assert.deepEqual(csv.rows[0], ['2026-12-01', 'Fixture Site', 'Google', 'Example', 3, "' =1+1", 'Thank you'])
  assert.equal(customerReviewExportSpec([row]).rows[0][5], row.message)
})
