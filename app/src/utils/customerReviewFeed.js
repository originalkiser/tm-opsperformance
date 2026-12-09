// Use a multiset of the retained columns. Ordering and workbook-only edits
// are irrelevant, but repeated identical rows still contribute multiplicity.
export async function fingerprintReviewFeed(reviews) {
  const sorted = reviews.map(review => JSON.stringify([
    review.code, review.date, review.source, review.reviewer,
    review.rating, review.message, review.response,
  ])).sort()
  const bytes = new TextEncoder().encode(sorted.join('\n'))
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  const fingerprint = Array.from(new Uint8Array(digest), value => value.toString(16).padStart(2, '0')).join('')
  let previous, occurrence
  const rows = sorted.map(key => {
    occurrence = key === previous ? occurrence + 1 : 1
    previous = key
    const [code, date, source, reviewer, rating, message, response] = JSON.parse(key)
    return { code, date, source, reviewer, rating, message, response, occurrence }
  })
  return { fingerprint, rows }
}
