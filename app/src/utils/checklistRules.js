// Pure checklist rules shared by the form, completion review and focused tests.
export function localChecklistDate(timezone, now = new Date()) {
  if (!timezone) throw new Error('A site time zone is required.')
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now)
  const part = name => parts.find(p => p.type === name).value
  return `${part('year')}-${part('month')}-${part('day')}`
}
export function mondayOf(date) {
  const day = new Date(`${date}T12:00:00Z`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(+day) || day.toISOString().slice(0, 10) !== date) throw new Error('Invalid checklist date.')
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7)
  return day.toISOString().slice(0, 10)
}
export const weeklyCycleCutover = '2026-12-08'
export function weeklyPeriodStart(date, cutover = weeklyCycleCutover) {
  const monday = mondayOf(date)
  if (!cutover) return monday
  if (date === '2026-12-07') return '2026-11-30'
  if (date < cutover) return monday
  const day = new Date(`${date}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 5) % 7)
  return day.toISOString().slice(0, 10)
}
export function checklistPeriod(template, date) {
  if (template.cadence === 'weekly') return weeklyPeriodStart(date)
  if (['monthly', 'quarterly'].includes(template.cadence)) {
    mondayOf(date) // Validate before deriving a calendar period; do not use browser-local time.
    const month = template.cadence === 'monthly' ? date.slice(5, 7) : String(Math.floor((Number(date.slice(5, 7)) - 1) / 3) * 3 + 1).padStart(2, '0')
    return `${date.slice(0, 4)}-${month}-01`
  }
  return date
}
export function isChecklistItemActive(item, answers) {
  return !item.condition || answers[item.condition.item_id]?.value === item.condition.value
}
export const RESPONSE_EVIDENCE_OPTIONS = [
  ['', 'Use existing requirements'],
  ['none', 'No additional requirement'],
  ['photo', 'Photo required'],
  ['note', 'Note required'],
  ['photo_or_note', 'Photo OR note required'],
  ['photo_and_note', 'Photo AND note required'],
]
const validEvidenceRules = new Set(['none', 'photo', 'note', 'photo_or_note', 'photo_and_note'])

export function responseEvidenceRule(item, value, auditor = false) {
  if (!auditor || !value || !item?.response_evidence || typeof item.response_evidence !== 'object') return null
  const rule = item.response_evidence[value]
  return validEvidenceRules.has(rule) ? rule : null
}

export function requiredChecklistPhotos(item, answer = {}, auditor = false) {
  const minimum = item.photo_min_count ?? (item.photo_required ? 1 : 0)
  if (!Number.isInteger(minimum) || minimum < 0 || minimum > 10) throw new Error('Invalid required photo count in checklist snapshot.')
  const rule = responseEvidenceRule(item, answer?.value, auditor)
  if (rule) {
    if (rule === 'photo' || rule === 'photo_and_note') return Math.max(1, minimum)
    return 0
  }
  return Math.max(minimum, item.photo_on_failure && item.failure_values.includes(answer.value) ? 1 : 0)
}
export function checklistExplanationRequired(item, value, items, auditor = false) {
  const rule = responseEvidenceRule(item, value, auditor)
  if (rule) return rule === 'note' || rule === 'photo_and_note'
  if (value === 'N/A') return auditor && item.failure_values.includes(value)
  if (!auditor && value && items.some(child => child.type === 'text'
    && child.condition?.item_id === item.id && child.condition.value === value)) return false
  return item.failure_values.includes(value) || !!item.explanation_required
}
export function validateChecklist(items, answers, evidence = [], name = '', auditor = false, templateKey = '') {
  const errors = {}
  for (const item of items) {
    if (!isChecklistItemActive(item, answers)) continue
    const answer = answers[item.id] || {}
    const optionalBlank = item.type === 'text' && item.required === false && (auditor || !item.condition) && (answer.value === undefined || (typeof answer.value === 'string' && answer.value.length <= 4000 && !answer.value.trim()))
    const rule = responseEvidenceRule(item, answer.value, auditor)
    const validPhotos = new Set(evidence.filter(file => file.item_id === item.id && file.kind === 'photo').map(file => file.id || file.object_path || file)).size
    const minPhoto = Math.max(1, item.photo_min_count ?? (item.photo_required ? 1 : 0))
    const hasNote = !!answer.explanation?.trim()

    if (!optionalBlank && !(item.type === 'text' ? typeof answer.value === 'string' && !!answer.value.trim() && answer.value.length <= 4000 : item.options.includes(answer.value) || (item.na_allowed && answer.value === 'N/A'))) {
      errors[item.id] = 'Choose a response.'
    } else if (rule === 'photo_or_note') {
      if (validPhotos < minPhoto && !hasNote) errors[item.id] = 'Add a photo or a brief note.'
    } else {
      if (checklistExplanationRequired(item, answer.value, items, auditor) && !hasNote) errors[item.id] = 'A brief explanation is required.'
      const count = requiredChecklistPhotos(item, answer, auditor)
      if (validPhotos < count) errors[item.id] = `${errors[item.id] || ''} ${count === 1 ? 'Required photo missing.' : `Required photos missing: ${validPhotos}/${count}.`}`.trim()
    }
    if (templateKey !== 'weekly_pm' && item.signature_required && !evidence.some(file => file.kind === 'signature' && file.item_id === item.id)) errors[item.id] = `${errors[item.id] || ''} Required signature missing.`.trim()
  }
  if (!name.trim()) errors._name = auditor ? 'Enter your full auditor name.' : 'Enter your full name.'
  if (!evidence.some(file => file.kind === 'signature' && file.item_id == null)) errors._signature = 'Draw and save your signature.'
  return errors
}
export function completionStatus(template, date, submissions) {
  const period = checklistPeriod(template, date)
  const record = submissions.find(row => row.template_key === template.key && row.period_date === period)
  return record?.status === 'submitted' ? 'Submitted' : record?.status === 'discarding' ? 'Discarding draft' : record ? 'Draft' : 'Available'
}
export function validateEvidence(file) {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Use a JPEG, PNG or WebP image.')
  if (!file.size || file.size > 10 * 1024 * 1024) throw new Error('Images must be between 1 byte and 10 MB.')
}

export function checklistTimestamp(value, timezone) {
  if (!value || !Number.isFinite(Date.parse(value))) return 'Time unavailable'
  try {
    return new Intl.DateTimeFormat('en-US', { timeZone: timezone || 'UTC', dateStyle: 'medium', timeStyle: 'long' }).format(new Date(value))
  } catch (error) {
    if (error instanceof RangeError) return 'Time unavailable'
    throw error
  }
}
