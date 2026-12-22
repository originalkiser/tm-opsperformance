import { addDays, applyLeadership, leaders } from './laborPlanner.js'
import { suggestedPosition } from './adpSchedule.js'

export function fullName(raw) {
  return (raw || '').split(',').reverse().map(x => x.trim()).join(' ').replace(/\s+/g, ' ')
}
const key = raw => fullName(raw).normalize('NFKC').toLowerCase()
export function rosterWithNames(roster, names, changes) {
  return roster.map(person => {
    const link = { ...names.links[person.id], ...changes?.[person.id] }
    return { ...person, link, original: person.name, name: fullName(link.payroll || link.alias || person.name) }
  })
}
export function scheduleMatch(name, roster) {
  const matches = roster.filter(e => [e.name, e.link?.alias, e.original].some(n => n && key(n) === key(name)))
  return matches.length === 1 ? matches[0].id : ''
}
export function positionFor(id, policy, shifts, roster) {
  const role = roster.find(e => e.id === id)?.link?.role
  return suggestedPosition(id, policy, role ? [...shifts, { employeeId: id, role }] : shifts)
}
export function importedNames(rows, roster, names, changes) {
  const result = { ...changes }
  for (const { employeeId, name, role } of rows) {
    const { link } = roster.find(e => e.id === employeeId)
    const exact = names.payroll.filter(n => key(n) === key(name))
    result[employeeId] = {
      revision: link.revision || 0, ...result[employeeId], alias: name,
      ...(role && { role }),
      ...(!link.payroll && exact.length === 1 && { payroll: exact[0] }),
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
    throw Error('Use the shift editor to change GM status and review break and admin time.')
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
    if (day === 1 && (next.start + 210 > next.end || (next.interim && next.breakStart < next.start + 210))) {
      throw Error('Use the shift editor to fit Monday admin time around this shift and break.')
    }
  }
  return { ...plan, shifts: plan.shifts.map((shift, i) => i === index ? next : shift) }
}
