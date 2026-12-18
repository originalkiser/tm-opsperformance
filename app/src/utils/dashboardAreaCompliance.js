import { isRequiredPeriod, responsibilityTiming } from '../leadership/areaManagerComplianceScoring.js'
import { localChecklistDate } from './checklistRules.js'

const unavailable = 'Area Manager Compliance could not be verified.'

function submissionStatus(row, tasks) {
  if (row.submitted_at) {
    return row.submission_timing === 'late' || tasks.some(task => task.status === 'late') ? 'late' : 'complete'
  }
  if (!row.pending || tasks.some(task => task.status === 'overdue')) return 'overdue'
  return row.review_id ? 'draft' : 'pending'
}

// An AM attests on today's checklist to reviews that include yesterday's work.
// Never infer that attestation from site results or retain notes and actions.
export function areaRows(reportRows, { id, reviewer, activeAssignmentIds }) {
  if (!id || !Array.isArray(reportRows)) throw new Error(unavailable)
  const seen = new Set()
  const rows = []
  for (const row of reportRows) {
    if (!row?.id || !row.account_id || (reviewer !== true && row.account_id !== id)) throw new Error(unavailable)
    if (row.cadence !== 'daily' || row.ends_before || (activeAssignmentIds && !activeAssignmentIds.has(row.id))) continue
    if (!row.as_of || !row.timezone || !row.market || !row.first_day) throw new Error(unavailable)
    if (row.first_day !== localChecklistDate(row.timezone, new Date(row.as_of))) continue
    if (seen.has(row.id)) throw new Error(unavailable)
    seen.add(row.id)
    const required = isRequiredPeriod('daily', row.first_day)
    const identity = {
      assignmentId: row.id, accountId: row.account_id, name: row.name, market: row.market, date: row.first_day, required,
    }
    if (!required) {
      rows.push({ ...identity, status: 'weekend', completed: 0, expected: 0, tasks: [] })
      continue
    }
    if (!Array.isArray(row.questions) || !row.questions.length || typeof row.pending !== 'boolean') throw new Error(unavailable)
    const tasks = row.questions.map(question => {
      const status = responsibilityTiming(row, question)
      if (!question.id || !question.text || (row.submitted_at && !['on_time', 'late', 'na'].includes(status))) {
        throw new Error(unavailable)
      }
      return { id: question.id, label: question.text, status }
    })
    // Home shows progress out of the whole day's checklist, including pending
    // items. The formal report's denominator counts only items already due.
    const expected = tasks.filter(task => task.status !== 'na').length
    const completed = tasks.filter(task => task.status === 'on_time' || task.status === 'late').length
    rows.push({ ...identity, status: submissionStatus(row, tasks), completed, expected, tasks })
  }
  return rows
}

export async function loadAreaRows(client, { id, reviewer, now = new Date(), activeAssignmentIds }) {
  if (!id) throw new Error(unavailable)
  // One daily report for the US date range. The server authorizes assignments
  // and its as_of timestamp determines the actual date for each market.
  const payload = {
    mode: 'report', cadence: 'daily',
    from: localChecklistDate('Pacific/Honolulu', now),
    through: localChecklistDate('America/New_York', now),
    ...(reviewer === true ? {} : { account: id }),
  }
  const { data, error } = await client.rpc('read_area_manager_compliance', { payload })
  if (error) throw new Error(unavailable)
  return areaRows(data, { id, reviewer, activeAssignmentIds })
}
