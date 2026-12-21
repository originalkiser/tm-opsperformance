import { addDays, applyLeadership } from './laborPlanner.js'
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
