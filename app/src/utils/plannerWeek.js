import { addDays, applyLeadership, leaders } from './laborPlanner.js'
import { suggestedPosition } from './adpSchedule.js'

export function fullName(raw) {
  return (raw || '').split(',').reverse().map(x => x.trim()).join(' ').replace(/\s+/g, ' ')
}
// Match complete names only. ADP PDFs sometimes vary spacing, case or
// periods after initials and suffixes. Never guess from a first/last name fragment.
export const scheduleNameKey = raw => fullName(raw).normalize('NFKC').toLowerCase().replace(/\./g, '').replace(/\s+/g, ' ').trim()
const aliasesFor = link => [...new Set([...(link?.aliases || []), link?.alias].filter(Boolean))]
export function rosterWithNames(roster, names, changes) {
  return roster.map(person => {
    const link = { ...names.links[person.id], ...changes?.[person.id] }
    return { ...person, link, original: person.name, name: fullName(link.payroll || link.alias || person.name) }
  })
}
// Payroll reconciliation is separate from roster assignment. Only home-site
// employees are editable here; visiting employees are managed at home.
export function scheduledPayrollReview(roster, plan) {
  const used = new Set([...plan.shifts, ...(plan.pto || [])].map(s => s.employeeId))
  const scheduled = roster.filter(p => !p.home && used.has(p.id))
  return { scheduled, missing: scheduled.filter(p => !p.link?.payroll) }
}
export function savedAliasOwners(name, names) {
  const k = scheduleNameKey(name)
  if (!k) return []
  return Object.entries(names?.links || {}).filter(([, link]) => aliasesFor(link).some(alias => scheduleNameKey(alias) === k)).map(([id]) => id)
}
export function scheduleMatch(name, roster, names) {
  const k = scheduleNameKey(name)
  if (!k) return ''
  // A reviewed PDF alias is stronger than a coincidental roster spelling.
  // If its owner is inactive or ambiguous, insist on explicit review.
  const confirmed = names ? savedAliasOwners(name, names) : roster.filter(e => aliasesFor(e.link).some(n => scheduleNameKey(n) === k)).map(e => e.id)
  if (confirmed.length) return confirmed.length === 1 && roster.some(e => e.id === confirmed[0]) ? confirmed[0] : ''
  const matches = roster.filter(e => [e.name, e.link?.payroll, e.original].some(n => n && scheduleNameKey(n) === k))
  return matches.length === 1 ? matches[0].id : ''
}
export function positionFor(id, policy, shifts, roster) {
  const role = roster.find(e => e.id === id)?.link?.role
  // Current leadership and explicit shifts take priority over a remembered default.
  return suggestedPosition(id, policy, role ? [...shifts, { employeeId: id, role }] : shifts)
}
export function prefillSchedule(rows, roster, names, policy, shifts) {
  const matched = rows.map(row => ({ ...row, employeeId: scheduleMatch(row.name, roster, names) }))
  const count = new Map()
  for (const row of matched) if (row.employeeId) count.set(row.employeeId, (count.get(row.employeeId) || 0) + 1)
  return matched.map(row => {
    const employeeId = count.get(row.employeeId) > 1 ? '' : row.employeeId
    const role = positionFor(employeeId, policy, shifts, roster)
    const saved = names.links[employeeId]
    const confirmedName = savedAliasOwners(row.name, names).includes(employeeId) ||
      (saved?.payroll && scheduleNameKey(saved.payroll) === scheduleNameKey(row.name))
    const confirmedRole = row.slots.every(s => s.pto) || Boolean(employeeId && (
      employeeId === policy.interim || policy.trainees.includes(employeeId) ||
      Object.values(policy.assigned || {}).includes(employeeId) || (role && saved?.role === role)))
    return { ...row, employeeId, role, remembered: Boolean(employeeId && confirmedName && confirmedRole) }
  })
}
export function importedNames(rows, roster, names, changes) {
  const result = { ...changes }
  const counts = new Map()
  for (const row of rows) {
    const k = scheduleNameKey(row.name)
    counts.set(k, (counts.get(k) || 0) + 1)
  }
  for (const { employeeId, name, role } of rows) {
    const { link } = roster.find(e => e.id === employeeId)
    const exact = names.payroll.filter(n => scheduleNameKey(n) === scheduleNameKey(name))
    const owners = savedAliasOwners(name, names)
    result[employeeId] = {
      revision: link.revision || 0, ...result[employeeId],
      // Two indistinguishable ADP rows cannot be given a persistent identity.
      // Bind a unique alias correction to the previously observed owner.
      ...(counts.get(scheduleNameKey(name)) === 1 && owners.length <= 1 &&
        { alias: name, aliasOwner: owners[0] || null }),
      ...(role && { role }),
      ...(!link.payroll && counts.get(scheduleNameKey(name)) === 1 && owners.length <= 1 && exact.length === 1 && !roster.some(e => e.id !== employeeId && e.link?.payroll === exact[0]) && { payroll: exact[0] }),
    }
    if (counts.get(scheduleNameKey(name)) > 1 || owners.length > 1) {
      delete result[employeeId].alias
      delete result[employeeId].aliasOwner
    }
  }
  return result
}
export function copyWeek(plan, employeeId, site, week, account) {
  const selected = item => !employeeId || item.employeeId === employeeId
  return { employeeId, site, week: addDays(week, 7), account,
    shifts: plan.shifts.filter(selected), pto: (plan.pto || []).filter(selected) }
}
export function pasteWeek(plan, clip, site, week, account, roster, policy) {
  if (!account || clip.account !== account || site !== clip.site || week !== clip.week)
    throw Error('Copy a schedule from the previous week at this site.')
  if ([...clip.shifts, ...clip.pto].some(s => s.employeeId && !roster.some(e => e.id === s.employeeId)))
    throw Error('An employee is no longer active. Review the source schedule before copying.')
  const keep = s => clip.employeeId && s.employeeId !== clip.employeeId
  return { ...plan, shifts: [...plan.shifts.filter(keep), ...clip.shifts.map(s => applyLeadership(s, policy))],
    pto: [...(plan.pto || []).filter(keep), ...clip.pto.map(s => ({ ...s }))] }
}

export function clearSchedule(plan) {
  return { ...plan, shifts: [], pto: [] }
}

export function moveShift(plan, index, row, day, roster, policy) {
  const original = plan.shifts[index]
  if (!original || !Number.isInteger(day) || day < 0 || day > 6) throw Error('Select a shift and a day in this week.')
  const source = applyLeadership(original, policy)
  const employeeId = row.employeeId
  if (employeeId && !roster.some(e => e.id === employeeId)) throw Error('Choose an active employee.')
  const role = row.positions.has(source.role) ? source.role : row.positions.size === 1 ? [...row.positions][0] : null
  if (!role) throw Error('This employee has several positions. Use the shift editor to select one.')
  if (employeeId === source.employeeId && day === source.day && role === source.role) return plan
  const next = applyLeadership({ ...original, employeeId, day, role }, policy)
  if (policy.vacant?.includes(next.role) || (next.trainee && leaders.includes(next.role)) ||
      (next.role === 'GM' && policy.interim && !next.interim)) {
    throw Error('This move conflicts with the leadership assignments.')
  }
  if ((source.role === 'GM') !== (next.role === 'GM') || source.interim !== next.interim) {
    throw Error('Use the shift editor to change GM status and review admin time.')
  }
  if (employeeId && plan.pto?.some(p => p.employeeId === employeeId && p.day === day)) {
    throw Error('This employee has leave that day. Review the leave before assigning a shift.')
  }
  if (plan.shifts.some((other, i) => i !== index && other.day === day &&
    (applyLeadership(other, policy).role === next.role || (employeeId && other.employeeId === employeeId)) &&
    next.start < other.end && other.start < next.end)) {
    throw Error('That employee or position already has an overlapping shift.')
  }
  if (next.day !== source.day && next.role === 'GM') {
    next.adminStart = day === 1 ? next.start : null
    if (day === 1 && next.start + 210 > next.end) {
      throw Error('Use the shift editor to fit Monday admin time around this shift.')
    }
  }
  return { ...plan, shifts: plan.shifts.map((shift, i) => i === index ? next : shift) }
}
