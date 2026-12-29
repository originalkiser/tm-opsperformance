import { CATEGORIES } from './scorecard.js'

// Version 1 is also the renderer for sealed evidence. Introduce a new version
// for future formula changes so old evaluations never change retroactively.
const labor = [
  [100, 15], [102, 13], [105, 10], [110, 5], [Infinity, 0],
]
const outages = [
  [0, 5], [0.5, 4.5], [1, 4], [2, 3], [3, 2], [5, 1], [Infinity, 0],
]
const measures = [
  ['revenue', 'Revenue vs budget', 5, 'Official DVT revenue and Budget Tracker daily goals.'],
  ['conversion', 'Membership conversion', 10, 'Official DVT conversion. Target 10%.'],
  ['mix', 'Membership sold P-Mix', 5, 'Official DVT Better and Best share of memberships sold. Target 60%.'],
  ['growth', 'Net membership growth', 10, 'Official DVT change in active members. Target 2 net new members per operating day.'],
  ['labor', 'Hourly labor', 15, 'ADP regular plus overtime hours by worked location for payroll weeks ending this month. Salary excluded. Budget includes Admin-approved extra hours. Adjusted budget tiers through 100%, 102%, 105% and 110% earn 15, 13, 10 and 5 points. Above 110% earns 0.'],
  ['daily', 'Daily checklists', 10, 'Days with all required checklists submitted, including late submissions. Pending days do not count. Closed days and excused Mid-Day checks are excluded.'],
  ['weekly', 'Weekly checklists', 5, 'Checklist Compliance. On-time PM and Administrative checklists by the local Monday deadline, excluding excused deadlines.'],
  ['audit', 'Site appearance and operations', 10, 'Passed items on the latest approved Monthly Site Assessment. N/A items excluded.'],
  ['entries', 'Administrative reporting', 5, 'Completed Budget Tracker and submitted Ownership Log entries on open days.'],
  ['rating', 'Google rating', 5, 'Site Performance · Official DVT average rating on Google reviews received during this period. Target 4.8 stars.'],
  ['reviews', 'Google reviews', 5, 'Site Performance · Official DVT. Target 2 new reviews per operating day.'],
  ['actions', 'Leadership follow-through', 5, 'Action Center · on-time completions divided by actions due through the cutoff. Late or overdue items miss credit. Future, excused and canceled items carry no weight.'],
  ['uptime', 'Operational uptime', 5, 'Whole-site downtime during operating hours. Weather, utility and planned outages excluded. Uptime of 100%, 99.5%, 99%, 98%, 97% and 95% earns 5, 4.5, 4, 3, 2 and 1 points. Below 95% earns 0.'],
  ['reporting', 'Downtime reporting', 5, 'Outages logged within 60 minutes of starting and zero-wash alerts answered within 60 minutes of detection. Down and partial responses require an overlapping log.'],
]
const round = n => Math.round(n * 100) / 100
const number = n => round(n).toLocaleString('en-US')
function detail(key, a, b) {
  if (key === 'uptime') return number(100 - 100*a/b)+'% up · '+number(a)+' of '+number(b)+' min down'
  if (key === 'labor') return number(a)+' / '+number(b)+' h · '+number(100*a/b)+'% used'
  if (key === 'conversion' || key === 'mix') return number(a*100)+'% / '+number(b*100)+'%'
  if (key === 'revenue') return '$'+number(a)+' / $'+number(b)
  return number(a)+' / '+number(b)
}

export const MEASURES = measures.map(([key,label,max]) => ({key,label,max}))

export function score(evidence, version = 1) {
  const legacy = version === 0
  const definitions = legacy ? CATEGORIES.map(({key,lines}, i) => [i, lines.join(' '), 10, 'Original manual rating · '+key.replaceAll('_',' ')]) : measures
  const rows = definitions.map(([key,label,max,rule]) => {
    const [a,b] = legacy ? [evidence[key],10] : evidence[key] ?? []
    const row = {key,label,max,rule}
    if (![a,b].every(Number.isFinite) || b < 0) return {...row, pending:true, detail:key==='labor' ? 'Pending payroll or adjusted budget' : 'Pending data'}
    if (!b) return {...row, detail:'Not applicable'}
    const tiers = key === 'labor' ? labor : key === 'uptime' ? outages : null
    const points = tiers ? tiers.find(([limit]) => a*100 <= b*limit)[1] : max*Math.min(1,Math.max(0,a/b))
    return {...row, detail:detail(key,a,b), points, lost:round(max-points)}
  })
  const counted = rows.filter(r => r.points != null)
  const available = counted.reduce((n,r) => n+r.max,0)
  const total = available ? round(100*counted.reduce((n,r) => n+r.points,0)/available) : null
  const pending = !!evidence.partialReviews || rows.some(r => r.pending)
  const band = legacy ? 'Legacy ratings' : pending || total == null ? 'Provisional'
    : total >= 95 ? 'Exceptional' : total >= 90 ? 'Exceeds expectations' : total >= 80 ? 'Meets expectations'
    : total >= 70 ? 'Needs improvement' : 'Unsatisfactory'
  return {rows,total,available,pending,band}
}
