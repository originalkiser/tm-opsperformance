// Coverage must come from an explicitly verified export scope.
export function summarizeOnlineCancellations(requests, verifiedDays, expectedDays) {
  const reasons = new Map()
  const tenure = []
  for (const request of requests) {
    const reason = request.normalized_reason ?? 'Needs review'
    reasons.set(reason, (reasons.get(reason) ?? 0) + 1)
    if (Number.isInteger(request.days_as_member) && request.days_as_member >= 0) tenure.push(request.days_as_member)
  }
  tenure.sort((a, b) => a - b)
  const total = requests.length
  const mid = Math.floor(tenure.length / 2)
  const complete = expectedDays > 0 && verifiedDays === expectedDays
  const percent = count => total ? 100 * count / total : null
  return {
    total: total || complete ? total : null,
    coverage: complete ? 'complete' : verifiedDays || total ? 'partial' : 'missing',
    reasons: [...reasons].map(([reason, count]) => ({ reason, count, percentage: percent(count) })),
    serviceCount: total || complete ? reasons.get('Service') ?? 0 : null,
    servicePercentage: percent(reasons.get('Service') ?? 0),
    averageTenure: tenure.length ? tenure.reduce((sum, days) => sum + days, 0) / tenure.length : null,
    medianTenure: tenure.length ? (tenure[mid] + tenure[Math.floor((tenure.length - 1) / 2)]) / 2 : null,
    tenureCount: tenure.length,
  }
}
