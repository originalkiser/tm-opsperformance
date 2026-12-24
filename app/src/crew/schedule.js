export const time = n => n == null ? '—' : ((Math.floor(n/60)%12)||12)+':'+String(n%60).padStart(2,'0')+(n%1440<720?' AM':' PM')
export const span = ([a,b]) => time(a)+' – '+time(b)
export const describe = r => r.original?.map(list=>list.map(span).join(', ')||'Off').slice(0,r.partner?2:1).join(' / ')
export function prepareExchange(plan,r) {
  if(!r.partner||r.status!=='Pending') throw Error('Coworker acceptance required.')
  const ids=[r.employee,r.partner]
  for(const [k,id] of ids.entries()){
    const matches=plan.shifts.filter(s=>s.day===r.day&&s.employeeId===id).sort((a,b)=>a.start-b.start)
    if(matches.some(s=>!s.role.startsWith('CWA ')||s.interim||s.trainee)||plan.pto?.some(p=>p.employeeId===id&&p.day===r.day))
      throw Error('Review leadership, training or leave manually in the shift editor.')
    if(JSON.stringify(matches.map(s=>[s.start,s.end]))!==JSON.stringify(r.original[k]))throw Error('These shifts have changed. Review the draft.')
  }
  return {...plan,shifts:plan.shifts.map(s=>s.day===r.day&&ids.includes(s.employeeId)?
    {...s,employeeId:s.employeeId===ids[0]?ids[1]:ids[0]}:s)}
}

export function partnerConflict(shift, busy = []) {
  return shift.employeeId && busy.find(other => other.employeeId === shift.employeeId &&
    other.day === shift.day && shift.start < other.end && other.start < shift.end)
}
