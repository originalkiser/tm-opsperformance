import { authorizeActiveProfile } from '../_shared/active-profile.js'

export async function authorizeDowntime(userClient, adminClient, logId, dryRun) {
  const caller = await authorizeActiveProfile(userClient, adminClient, ['admin', 'store'])
  if (caller.status !== 200) return { status: caller.status }

  const { profile } = caller
  const store = profile.role === 'store'
  if (store && (dryRun || !profile.location_id)) return { status: 403 }

  let query = adminClient.from('downtime_logs').select('*').eq('id', logId)
  if (store) query = query.eq('location_id', profile.location_id)
  const { data: log, error } = await query.maybeSingle()
  if (error) return { status: 503 }
  if (!log) return { status: 404 }
  return { status: 200, log }
}
