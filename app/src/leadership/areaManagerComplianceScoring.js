export function score(row) {
  if (!row.submitted_at) return { credited: 0, expected: row.pending ? 0 : row.questions.length }
  const relevant = row.questions.filter(question => row.answers?.[question.id]?.status !== 'na')
  return {
    expected: relevant.length,
    credited: relevant.filter(question => ['complete', 'action_required'].includes(row.answers?.[question.id]?.status)).length,
  }
}

export const percent = ({ credited, expected }) => expected ? (100 * credited / expected).toFixed(1) + '%' : '—'

export function addScores(rows) {
  return rows.reduce((total, row) => {
    const value = score(row)
    return { expected: total.expected + value.expected, credited: total.credited + value.credited }
  }, { expected: 0, credited: 0 })
}

export function canSubmit(questions, answers) {
  return questions.every(({ id }) => {
    const answer = answers[id]
    return answer?.status === 'complete' ||
      (answer?.status === 'na' && !!answer.details?.trim()) ||
      (answer?.status === 'action_required' && !!answer.actions?.length &&
        answer.actions.every(action => !!action.details?.trim() && !!action.location_id && !!action.follow_up_on))
  })
}
