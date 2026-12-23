// Only the server decides whether this site is paired and the requester is authorized.
export async function partnerRoster(client, site, hourly = false) {
  if (!client.rpc) return []
  const {data,error} = await client.rpc('crew_partner_roster', {p_site:site})
  if (error?.code === 'PGRST202') return [] // old schema during rollout
  if (error) throw error
  return data.filter(person => !hourly || person.show_hourly !== false)
    .map(person => ({ ...person, name: person.name + ' [' + person.home + ']' }))
}
