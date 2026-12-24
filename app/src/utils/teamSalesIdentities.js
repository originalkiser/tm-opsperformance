import { employeeNameKey } from './employeeIdentity.js'

const add = (index, key, value) => {
  if (!index.has(key)) index.set(key, new Set())
  index.get(key).add(value)
}

export function indexTeamSalesIdentities(sites) {
  return new Map(sites.map(({ id, roster, audits, adp }) => {
    const redirects = new Map()
    const rosterIds = new Set(roster.map(row => row.id))
    for (const run of audits) {
      if (run.location_id !== id || run.reversed_at) continue
      for (const row of run.roster_before) {
        if (row.id !== run.retained_id) add(redirects, row.id, run.retained_id)
      }
    }
    const canonical = employee => {
      const seen = new Set()
      while (redirects.has(employee)) {
        const targets = redirects.get(employee)
        if (seen.has(employee) || targets.size !== 1) return null
        seen.add(employee)
        employee = targets.values().next().value
      }
      return rosterIds.has(employee) ? employee : null
    }
    const byName = new Map(), activeByName = new Map()
    for (const row of roster) {
      const key = employeeNameKey(row.name)
      const retained = canonical(row.id)
      if (!key) continue
      add(byName, key, retained)
      if (row.is_active === true) add(activeByName, key, retained)
    }
    const names = new Map(roster.map(row => [row.id, row.name]))
    if (!adp) return [id, { canonical, byName, activeByName, names }]
    const verified = new Map(), first = new Map(), aliases = new Map()
    for (const entry of adp) {
      const target = canonical(entry.id)
      if (!target || !entry.name) continue
      // The retained account's ADP name wins after a roster consolidation.
      if (entry.id === target || !verified.has(target)) verified.set(target,entry.name)
      for (const label of [entry.name,...entry.aliases]) {
        const key = employeeNameKey(label)
        if (key) add(aliases,key,target)
      }
      const given = employeeNameKey(entry.name).split(' ')[0]
      if (entry.name.includes(' ')) add(first,given,entry.unique_first ? target : null)
    }
    for (const [key,targets] of byName) {
      for (const target of targets) if (verified.has(target)) add(aliases,key,target)
    }
    // A roster record with the same full first name is contrary evidence.
    for (const row of roster) {
      const key = employeeNameKey(row.name)
      const given = key.split(' ')[0]
      if (key.includes(' ') && first.has(given) && !verified.has(canonical(row.id))) add(first,given,null)
    }
    return [id,{canonical,byName,activeByName,names:verified,aliases,first}]
  }))
}

export function resolveTeamSalesIdentity(row, site, credited) {
  const explicit = [...row.employeeIds].filter(Boolean).map(id => site ? site.canonical(id) : id)
  const ids = new Set(explicit)
  if (ids.has(null) || ids.size > 1) return null
  const [employee] = ids
  if (site?.aliases) {
    if (employee) return site.names.has(employee) ? employee : null
    const key = employeeNameKey(row.name)
    const clean = key.replace(/\x60+$/, '').trim()
    // Older schedule exports append an ADP number. Require a complete
    // first and last name, never strip a number from a first name alone.
    const full = clean.replace(/\s+\d{8,9}$/, '')
    const exact = site.aliases.get(key) ?? (full.includes(' ') ? site.aliases.get(full) : null)
    const candidates = exact ?? site.first.get(clean)
    if (candidates?.size !== 1) return null
    const [match] = candidates
    if (site.first.has(clean) && (site.first.get(clean).size !== 1 || !site.first.get(clean).has(match))) return null
    if (full !== clean && site.names.has(match) && employeeNameKey(site.names.get(match)) !== full) return null
    return match || null
  }
  if (employee && !row.employeeIds.has(null)) return employee
  if (!site) return null
  const key = employeeNameKey(row.name)
  const names = site.byName.get(key)
  const active = site.activeByName.get(key)
  // Older inactive copies cannot justify a match by themselves. For a shared
  // name, require a single active roster entry with verified credit in scope.
  const [candidate] = names?.size === 1 ? names : active?.size === 1 ? active : []
  const creditedNames = [...(names ?? [])].filter(id => credited.has(id))
  const unique = names?.size === 1 || (!names?.has(null) && creditedNames.length === 1 && creditedNames[0] === candidate)
  if (!candidate || !unique || (employee && employee !== candidate)) return null
  return candidate
}


export function teamSalesEmployeeLogs(mapped, identitySites, people, mappings = []) {
  const priorOwners = new Map()
  for (const mapping of mappings) {
    if (['approved','locked'].includes(mapping.status))
      add(priorOwners,JSON.stringify([mapping.location_id,employeeNameKey(mapping.original_name)]),mapping.employee_id)
  }
  const sites = indexTeamSalesIdentities(identitySites)
  const credit = new Map()
  for (const person of people) {
    if (!(person.credited > 0)) continue
    const site = sites.get(person.location_id)
    const employee = site ? site.canonical(person.employee_id) : person.employee_id
    if (employee) add(credit, person.location_id, employee)
  }
  const labels = new Map(mapped.labels)
  const data = mapped.data.map(row => {
    const raw = row.employee_name?.trim()
    const explicit = row._mappingEmployeeId ?? row.employee_id ?? null
    if (!raw && !explicit) return row
    const site = sites.get(row.location_id)
    const name = mapped.labels.get(`${row.location_id}::${raw?.toLowerCase()}`) || raw
    let employee = resolveTeamSalesIdentity(
      { name, employeeIds: new Set([explicit]) }, site, credit.get(row.location_id) ?? new Set())
    if (site?.aliases && !explicit && employee) {
      const owners = priorOwners.get(JSON.stringify([row.location_id,employeeNameKey(name)]))
      if (owners && [...owners].some(id => site.canonical(id)!==employee)) employee=null
    }
    if (!raw && !employee) return row
    // Use an internal namespace for both kinds of row so user-entered names
    // cannot collide with UUID keys or merge distinct verified employees.
    const token = employee ? `employee:${employee}` : `recorded:${(raw || explicit).toLowerCase()}`
    const key = `${row.location_id}::${token}`
    if (!labels.has(key)) labels.set(key, site?.names.get(employee) || name || 'Employee')
    return {
      ...row, employee_name: token, _needsAdp:!!site?.aliases && !employee, _mappingOriginalName: row._mappingOriginalName ?? row.employee_name,
      _mappingEmployeeId: employee ?? row._mappingEmployeeId,
    }
  })
  return { data, labels }
}
