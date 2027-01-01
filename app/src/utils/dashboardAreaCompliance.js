import { isRequiredPeriod, responsibilityTiming } from '../leadership/areaManagerComplianceScoring.js'
import { localChecklistDate, checklistTimestamp } from './checklistRules.js'

const unavailable = 'Area Manager Daily Market Review could not be verified.'

function submissionStatus(row, tasks) {
  if (row.submitted_at) {
    return row.submission_timing === 'late' || tasks.some(task => task.status === 'late') ? 'late' : 'complete'
  }
  if (!row.pending || tasks.some(task => task.status === 'overdue')) return 'overdue'
  return row.review_id ? 'draft' : 'pending'
}

// Progress for one checklist period of any frequency. Home and Accountability
// share this so a saved, signed, late or N/A response counts the same in both.
export function reviewProgress(row) {
  const required = isRequiredPeriod(row.cadence, row.first_day, row.time_off)
  const optional = row.cadence === 'daily' && row.time_off === true ? 'pto' : 'weekend'
  if (!required && !row.submitted_at && !row.review_id) {
    return { required, status: optional, completed: 0, expected: 0, tasks: [] }
  }
  if (!Array.isArray(row.questions) || !row.questions.length || typeof row.pending !== 'boolean') throw new Error(unavailable)
  const tasks = row.questions.map(question => {
    // The server only timestamps valid answers, including fully documented issues.
    const answer = row.answers?.[question.id]
    const saved = !row.submitted_at && row.review_id && answer?.completed_at
    const status = saved && answer.status === 'na' ? 'na'
      : saved && ['complete', 'action_required'].includes(answer.status) ? 'saved'
      : responsibilityTiming(row, question)
    if (!question.id || !question.text || (row.submitted_at && !['on_time', 'late', 'na'].includes(status))) {
      throw new Error(unavailable)
    }
    return { id: question.id, label: question.text, status,
      ...(answer?.completed_at && status !== 'na' && { completed: checklistTimestamp(answer.completed_at, row.timezone) }) }
  })
  // Cards show progress out of the whole period's checklist, including pending
  // items. The formal report's denominator counts only items already due.
  const expected = tasks.filter(task => task.status !== 'na').length
  const completed = tasks.filter(task => ['saved', 'on_time', 'late'].includes(task.status)).length
  return { required, ...(row.submitted_at && { submitted: checklistTimestamp(row.submitted_at, row.timezone) }),
    status: required ? submissionStatus(row, tasks) : row.submitted_at ? 'complete' : optional, completed, expected, tasks }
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
    rows.push({
      assignmentId: row.id, accountId: row.account_id, name: row.name, market: row.market, date: row.first_day,
      ...reviewProgress(row),
    })
  }
  return rows
}

export async function loadAreaRows(client, { id, reviewer, now = new Date() }) {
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
  if (error || !Array.isArray(data)) throw new Error(unavailable)
  // The reviewer report retains saved work after reassignment, without an
  // end date on the row. Home links only to current assignments. The server
  // already scopes ordinary assignees to their active assignments.
  let activeAssignmentIds
  if (reviewer === true && data.some(row => row?.review_id)) {
    const directory = await client.rpc('read_area_manager_compliance', { payload: { mode: 'directory' } })
    const assignments = directory.data?.assignments
    if (directory.error || !Array.isArray(assignments) || assignments.some(a => !a?.id || !Object.hasOwn(a, 'ends_before'))) {
      throw new Error(unavailable)
    }
    activeAssignmentIds = new Set(assignments.filter(a => a.ends_before === null).map(a => a.id))
  }
  return areaRows(data, { id, reviewer, activeAssignmentIds })
}
