export const actionStatusLabels = { open: 'Open', overdue: 'Overdue', resolved: 'Resolved' }
export const timingLabels = { on_time: 'On time', late: 'Late', overdue: 'Overdue', pending: 'Pending', upcoming: 'Upcoming', na: 'N/A' }

// The server sets timeOff for a PTO day, or a week with PTO every weekday.
export function isRequiredPeriod(cadence, date, timeOff = false) {
  if (timeOff === true) return false
  if (cadence !== 'daily') return true
  // Use the market calendar date regardless of the viewer's time zone.
  const day = new Date(date + 'T00:00:00Z').getUTCDay()
  return day !== 0 && day !== 6
}

export function responsibilityTiming(row, question) {
  const answer = row.answers?.[question.id]
  const timing = row.timing?.[question.id]
  if (row.submitted_at && answer?.status === 'na') return 'na'
  if (row.submitted_at && answer?.timing_status) return answer.timing_status
  if (timing?.opens_at && Date.parse(row.as_of) < Date.parse(timing.opens_at)) return 'upcoming'
  return timing?.due_at && Date.parse(row.as_of) >= Date.parse(timing.due_at) || !row.pending ? 'overdue' : 'pending'
}

export function score(row) {
  const scores = { onTime: 0, late: 0, credited: 0, expected: 0 }
  if (!isRequiredPeriod(row.cadence, row.first_day, row.time_off)) return scores
  for (const question of row.questions) {
    const status = responsibilityTiming(row, question)
    if (['na', 'pending', 'upcoming'].includes(status)) continue
    scores.expected++
    if (status === 'on_time') scores.onTime++
    if (status === 'late') scores.late++
  }
  scores.credited = scores.onTime + scores.late
  return scores
}

export const percent = ({ credited, expected }) => expected ? (100 * credited / expected).toFixed(1) + '%' : '—'
export const onTimePercent = ({ onTime, expected }) => percent({ credited: onTime, expected })

export function addScores(rows) {
  return rows.reduce((total, row) => {
    const value = score(row)
    return { expected: total.expected + value.expected, credited: total.credited + value.credited,
      onTime: total.onTime + value.onTime, late: total.late + value.late }
  }, { expected: 0, credited: 0, onTime: 0, late: 0 })
}

// Most days have no damage claims. am_compliance_private.write applies the same rule.
export const naNeedsExplanation = question => !/damage claim/i.test(question.text ?? '')

export function canSubmit(questions, answers) {
  return questions.every(question => {
    const answer = answers[question.id]
    return answer?.status === 'complete' ||
      (answer?.status === 'na' && (!naNeedsExplanation(question) || !!answer.details?.trim())) ||
      (answer?.status === 'action_required' && !!answer.actions?.length &&
        answer.actions.every(action => !!action.details?.trim() && !!action.location_id && !!action.follow_up_on))
  })
}
