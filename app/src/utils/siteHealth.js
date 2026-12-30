const STALE_HOURLY_MS = 2 * 60 * 60 * 1000

// One bounded read per location prevents a network-wide result cap or slow
// location from hiding another location's latest manual submission.
export async function readSiteHealthSubmissions(client, locations) {
  return Promise.all(locations.map(async ({ id }) => {
    try {
      const { data, error } = await client.from('daily_logs').select('updated_at')
        .eq('location_id', id).not('updated_at', 'is', null)
        .order('updated_at', { ascending: false }).limit(1).maybeSingle()
      return { locationId: id, updatedAt: data?.updated_at ?? null, unavailable: !!error }
    } catch {
      return { locationId: id, updatedAt: null, unavailable: true }
    }
  }))
}

export function latestSubmission(rows) {
  let latest, newest = -Infinity
  for (const row of rows) {
    const time = Date.parse(row.updated_at)
    if (time > newest) {
      latest = row.updated_at
      newest = time
    }
  }
  return latest
}

export function hourlySubmissionStatus(submission, openNow, now) {
  const timestamp = Date.parse(submission?.updatedAt)
  const age = Number.isFinite(timestamp) ? Math.max(0, now.getTime() - timestamp) : null
  if (submission?.unavailable) return { age: null, stale: false, unavailable: true }
  return { age, stale: openNow && (age === null || age > STALE_HOURLY_MS), unavailable: false }
}

export function formatSubmissionAge(age) {
  if (age === null) return null
  const minutes = Math.floor(age / 60000)
  if (!minutes) return '<1m'
  const hours = Math.floor(minutes / 60)
  return hours ? `${hours}h ${minutes % 60}m` : `${minutes}m`
}
