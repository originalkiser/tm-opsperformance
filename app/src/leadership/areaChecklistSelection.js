import { localChecklistDate, mondayOf } from '../utils/checklistRules.js'

// Navigation state can select an existing assignment, never grant one.
export function areaChecklistSelection(directory, access, choice = {}, openedAt = new Date()) {
  const reviewer = access.reviewer === true
  const active = directory.assignments.filter(row => !row.ends_before &&
    (reviewer || row.account_id === access.id))
  const mine = active.filter(row => row.account_id === access.id)
  const preferred = reviewer && mine.find(row => /^MS\s*\/\s*MO$/i.test(row.market.trim()))
  const requested = active.find(row => row.id === choice.assignment)
  const markets = [...new Set([...(reviewer ? directory.markets : []), ...active.map(row => row.market)])].sort()
  const market = requested?.market ?? (markets.includes(choice.market) ? choice.market
    : preferred?.market ?? mine[0]?.market ?? active[0]?.market ?? markets[0])
  const assignments = active.filter(row => row.market === market)
  const assignment = requested ?? assignments.find(row => row.account_id === access.id) ?? assignments[0]
  const options = { markets, market, assignments, assignment }
  if (!assignment) return options
  const localDay = localChecklistDate(assignment.timezone, openedAt)
  let date = localDay
  if (requested && typeof choice.date === 'string' && choice.date >= assignment.starts_on && choice.date <= localDay) {
    try {
      mondayOf(choice.date) // Reject malformed and non-calendar dates.
      date = choice.date
    } catch { /* Fall back to this market's business day. */ }
  }
  return { ...options, date, localDay, readOnly: assignment.account_id !== access.id }
}
