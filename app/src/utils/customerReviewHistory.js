export async function fetchCustomerReviews(client, filters, { cursor = null, summary = true, limit = 50 } = {}) {
  const { data, error } = await client.rpc('customer_review_history', {
    p_filters: filters,
    p_cursor: cursor && { id: cursor.id, review_date: cursor.review_date, rating: cursor.rating },
    p_include_summary: summary,
    p_limit: limit,
  })
  if (error) throw error
  return { ...data, rows: data.rows.slice(0, limit), more: data.rows.length > limit }
}

export async function fetchCustomerReviewExport(client, filters) {
  const rows = []
  let cursor = null
  for (;;) {
    const page = await fetchCustomerReviews(client, filters, { cursor, summary: false, limit: 200 })
    rows.push(...page.rows)
    if (!page.more) return rows
    cursor = page.rows.at(-1)
  }
}

function csvText(value) {
  return typeof value === 'string' && /^\s*[=+@-]/.test(value) ? "'" + value : value
}

export function customerReviewExportSpec(rows, csv = false) {
  const entries = rows.map(row => [row.review_date, row.site_name, row.source, row.reviewer,
    row.rating, row.message, row.public_response])
  return {
    filename: 'customer-reviews', title: 'Customer Reviews', subtitle: 'Filtered review history',
    columns: ['Date', 'Site', 'Source', 'Reviewer', 'Rating', 'Comment', 'Public response']
      .map(label => ({ label, type: label === 'Rating' ? 'num' : 'text' })),
    rows: csv ? entries.map(row => row.map(csvText)) : entries,
  }
}
