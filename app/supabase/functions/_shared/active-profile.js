// Use a verified Auth identity and current profile state on privileged account routes.
export async function authorizeActiveProfile(userClient, adminClient, allowedRoles) {
  const { data, error } = await userClient.auth.getUser()
  const user = data?.user
  if (error || !user || user.role === 'crew_employee' || user.is_anonymous) return { status: 401 }
  if (user.banned_until && Date.parse(user.banned_until) > Date.now()) return { status: 403 }

  const result = await adminClient.from('user_profiles')
    .select('role, location_id, is_active, deleted_at')
    .eq('id', user.id)
    .maybeSingle()
  const profile = result.data
  if (result.error || profile?.is_active !== true || profile.deleted_at || !allowedRoles.includes(profile.role)) {
    return { status: 403 }
  }
  return { status: 200, profile, user }
}
