// Only the public build ID is stored. Avoid overwriting preferences changed in another tab.
export async function mergeSettings(client, id, patch) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const read = await client.from('user_profiles').select('settings').eq('id', id).single()
    if (read.error) throw read.error
    const current = read.data.settings
    if (Object.entries(patch).every(([key, value]) => current[key] === value)) return current
    const settings = { ...current, ...patch }
    const write = await client.from('user_profiles').update({ settings })
      .eq('id', id).eq('settings', JSON.stringify(current)).select('id').maybeSingle()
    if (write.error) throw write.error
    if (write.data) return settings
  }
  throw new Error('Account preferences changed. Try again.')
}

export function buildStatus(build, latest) {
  if (typeof build !== 'string' || !/^\d{13}$/.test(build)) return 'Not reported'
  if (!latest) return 'Unverified'
  if (build === latest) return 'Current'
  return Number(build) < Number(latest) ? 'Outdated' : 'Newer than manifest'
}
