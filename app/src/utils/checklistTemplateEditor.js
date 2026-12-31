import { requiredChecklistPhotos } from './checklistRules.js'
import { withViewWrite } from './managerViewPolicy.js'
export const questionPresets = {
  completion: { options: ['Completed', 'Not Completed'], failure_values: ['Not Completed'] },
  yesno: { options: ['Yes', 'No'], failure_values: ['No'] },
  passfail: { options: ['Passed', 'Failed'], failure_values: ['Failed'] },
  text: { options: [], failure_values: [] },
}
export function newChecklistQuestion(type, section, makeId = () => crypto.randomUUID(), presets = questionPresets) {
  if (!presets[type]) throw new Error('Choose an approved question type.')
  return { id: `q-${makeId()}`, section, text: 'New question', instruction: '', type, ...structuredClone(presets[type]), critical: false, photo_required: false, photo_min_count: 0, na_allowed: false, required: true }
}
export function photoBudget(items) {
  try {
    return 1 + items.reduce((sum, item) => {
      const ruleNeedsPhoto = Object.values(item.response_evidence || {}).some(v => ['photo', 'photo_or_note', 'photo_and_note'].includes(v))
      return sum + Math.max(requiredChecklistPhotos(item), item.photo_on_failure || ruleNeedsPhoto ? 1 : 0) + (item.signature_required ? 1 : 0)
    }, 0)
  } catch { return Infinity }
}
export function moveChecklistSection(items, section, direction) {
  const groups = []
  for (const item of items) {
    if (groups.at(-1)?.[0].section !== item.section) groups.push([])
    groups.at(-1).push(item)
  }
  const index = groups.findIndex(g => g[0].section === section), target = index + direction
  if (index < 0 || target < 0 || target >= groups.length) return items
  ;[groups[index], groups[target]] = [groups[target], groups[index]]
  const next = groups.flat()
  return checklistOrderValid(next) ? next : items
}
const operationalKeys = new Set(['opening', 'midday', 'closing', 'weekly', 'weekly_pm'])
export const allowsOperationalFollowups = key => operationalKeys.has(key)

export function checklistRemovalIds(key, item, items) {
  const ids = new Set([item.id])
  if (allowsOperationalFollowups(key) || key === 'monthly_site_assessment') {
    for (const parent of ids) {
      for (const child of items) if (child.condition?.item_id === parent) ids.add(child.id)
    }
  }
  return ids
}

export function checklistOrderValid(items) {
  const seen = new Set()
  for (const item of items) {
    if (item.condition && !seen.has(item.condition.item_id)) return false
    seen.add(item.id)
  }
  return true
}

export function moveChecklistQuestion(items, index, direction) {
  const target = index + direction
  if (!items[target] || items[target].section !== items[index].section) return items
  const next = [...items]
  ;[next[index], next[target]] = [next[target], next[index]]
  return checklistOrderValid(next) ? next : items
}

// The server repeats these checks against trusted published/restored definitions.
export function questionRemovalReason(key, item, items, baseline = items) {
  const ids = checklistRemovalIds(key, item, items)
  if (items.length <= ids.size) return 'A checklist must contain at least one question.'
  const protectedItems = [...baseline, ...items]
  if (protectedItems.some(i => ids.has(i.id) && i.signature_required)) return 'This removal would delete a required signature question.'
  if (key === 'monthly_site_assessment') {
    if (protectedItems.some(i => i.id === item.id && i.condition)) return 'Remove the parent question to remove this follow-up.'
  } else if (!allowsOperationalFollowups(key) && protectedItems.some(i =>
    (i.id === item.id && i.condition) || i.condition?.item_id === item.id)) return 'Conditional follow-ups and their parent questions cannot be removed.'
  if (key === 'weekly' && ids.has('weekly-9')) return 'This communications-board photo question is used by the checklist form and cannot be removed.'
  return ''
}
export async function templateEditorAction(client, action, key, state = null, extra = {}) {
  const request = () => client.rpc('checklist_template_editor', { p_action: action, p_key: key,
    ...(state ? { p_revision: state.draft?.revision ?? 0, p_version: state.published.version } : {}), ...extra })
  const result = ['read', 'version', 'revisions'].includes(action) ? await request() : await withViewWrite(request)
  if (result.error) throw result.error
  if (!result.data) throw new Error('Incomplete editor response. Reload before making changes.')
  return result.data
}

// A "Yes" can describe a fault (e.g. a leak). Carry the meaning of each
// follow-up across label changes rather than assuming option order.
export const pmChoices = {
  yesno: { type: 'yesno', ...questionPresets.yesno },
  yesProblem: { type: 'yesno', options: ['Yes', 'No'], failure_values: ['Yes'] },
  passfail: { type: 'passfail', options: ['Pass', 'Fail'], failure_values: ['Fail'] },
  completion: { type: 'completion', options: ['Complete', 'Incomplete'], failure_values: ['Incomplete'] },
}

export function changePmAnswer(items, index, choice) {
  const current = items[index], next = pmChoices[choice]
  if (!next || current.type === 'text' || current.completion_id) return items
  return items.map(item => {
    if (item === current) return { ...item, ...structuredClone(next) }
    if (item.condition?.item_id !== current.id) return item
    const failure = current.failure_values.includes(item.condition.value)
    const value = next.options.find(option => next.failure_values.includes(option) === failure)
    return { ...item, condition: { ...item.condition, value } }
  })
}
