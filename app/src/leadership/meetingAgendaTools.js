import { newActionItems } from './meetingModel.js'
import { fridayReviewSections, briefingBlocks, replaceBriefingSection, sectionBriefingBlocks } from './fridayBriefing.js'

export const sectionNames = {
  previous: 'Previous meeting', performance: 'Performance and labor', photos: 'Flagged checklist photos',
  coaching: 'Private discussion and coaching', recap: 'Recap and commitments', content: 'Text and images',
  email: 'Recap email',
}

// Retired for new meetings. Meetings that already hold these notes keep the section.
export function gmSectionNames(body) {
  if (!newActionItems(body).length) return sectionNames
  const { email, ...names } = sectionNames
  return { ...names, new_actions: 'New Action Items', email }
}

export function sectionOrder(order, names = sectionNames) {
  return Array.isArray(order) ? [...new Set(order.filter(key => Object.hasOwn(names, key)))] : Object.keys(names)
}

export function sharedDraft(draft) {
  const order = sectionOrder(draft.coaching?.sectionOrder, gmSectionNames(draft.body))
  const body = { ...draft.body }
  if (!order.includes('recap')) { delete body.summary; delete body.support }
  if (body.briefing_content) body.briefing_content = JSON.stringify(briefingBlocks(body)
    .filter(block => order.includes(block.section)))
  return { ...draft, body }
}

export function siteNotes(body) {
  return sectionBriefingBlocks(body, 'site_notes').filter(block => block.siteId && block.text?.trim())
}

export function writeNote(body, site, text) {
  const blocks = sectionBriefingBlocks(body, 'site_notes')
  const existing = blocks.find(block => block.siteId === site.id)
  const next = blocks.filter(block => block.siteId !== site.id)
  if (text) next.push({ kind: 'text', id: existing?.id || crypto.randomUUID(), siteId: site.id, name: site.name, text })
  return { ...body, briefing_content: replaceBriefingSection(body, 'site_notes', next) }
}

export function budgetUsed(rows, hourly=false) {
  if (hourly) return budgetUsed(rows.map(r=>({hours:r?.hourlyHours,budget:r?.hourlyBudget})))
  if (!rows.length || rows.some(r => !Number.isFinite(r?.hours) || !Number.isFinite(r.budget) || r.budget <= 0)) return null
  return rows.reduce((n,r) => n + r.hours, 0) / rows.reduce((n,r) => n + r.budget, 0)
}

export function withLabor(period, labor, all = false) {
  if (!period || !labor) return period
  const sites = period.rows.filter(row => !row.total)
  return { ...period, laborWeek: labor.range, rows: period.rows.map(row => {
    const group = row.total ? sites : [row]
    const hours=group.map(item => labor.data?.[item.siteId])
    return { ...row, label: all && row.total ? 'All locations' : row.label,
      values: { ...row.values, laborUsed: budgetUsed(hours), hourlyUsed: budgetUsed(hours,true) } }
  }) }
}

// Copy defaults once. Reopening a saved record never consults the current template.
export function templateFields({ settings, revision }) {
  const { sectionOrder: sections, topicOrder, prompts, intro } = settings
  const coaching = { templateRevision: revision, sectionOrder: sectionOrder(sections) }
  if (Array.isArray(topicOrder)) coaching.topicOrder = topicOrder.map(String)
  if (prompts) coaching.templatePrompts = { ...prompts }
  const body = {}
  if (intro?.trim() && coaching.sectionOrder.includes('content')) {
    body.briefing_content = replaceBriefingSection(body, 'content',
      [{ id: crypto.randomUUID(), kind: 'text', text: intro }])
  }
  return { coaching, body }
}

export function applyPrompts(topics, prompts = {}) {
  return topics.map(([title, fields]) => {
    const key = 'extra_' + title.split('.')[0]
    const result = fields.flatMap(([id, label, type]) => {
      if (id === 'interviews' || typeof prompts[id] !== 'string') return [[id, label, type]]
      return prompts[id].trim() ? [[id, prompts[id], type]] : []
    })
    if (typeof prompts[key] === 'string' && prompts[key].trim()) result.push([key, prompts[key]])
    return [title, result]
  })
}

const common = { compliance: 'Checklist Compliance', photos: 'Checklist Photo Review' }
export const marketSections = {
  monday: { briefing: 'Updates', ...common, performance: 'Last Week and MTD KPIs',
    cancellations: 'Cancellations (facilitator)', actions: 'Action items', forecast: '5-Day Forecast', notes: 'Site notes' },
  friday: { briefing: 'Briefing and priorities', reviews: 'Customer Reviews', cancellations: 'Cancellations (facilitator)',
    ...common, performance: 'WTD and MTD Performance', forecast: 'Weekend Forecast', actions: 'Action items', notes: 'Site notes' },
}

export function starterFields(kind) {
  return [
    ['briefing', marketSections[kind].briefing, 'briefing'],
    ['photo_review', 'Checklist Photo Review', 'photos'],
    ...(kind === 'friday' ? [...fridayReviewSections.map(([id, label]) => [id, label, 'reviews']),
      ['forecast', 'Weekend planning notes', 'forecast']] : []),
  ]
}

export function marketFields(kind, { settings, revision }) {
  const order = sectionOrder(settings.sectionOrder, marketSections[kind])
  const body = {}
  for (const [key, , section] of starterFields(kind)) {
    const text = settings.starters?.[key]
    if (!text?.trim() || !order.includes(section)) continue
    if (key === 'briefing' && kind === 'monday') body.leadership = text
    else body.briefing_content = replaceBriefingSection(body, key, [{ kind: 'text', id: crypto.randomUUID(), text }])
  }
  return { coaching: {}, body, snapshot: { marketOrder: order, templateRevision: revision } }
}

// Hidden content remains recoverable in drafts only.
export function publishedMarket(draft, snapshot) {
  const { marketOrder: order } = draft.snapshot
  const body = order.includes('briefing') ? { ...draft.body } : {}
  const allowed = starterFields(draft.kind).filter(([, , section]) => order.includes(section)).map(([key]) => key)
  if (order.includes('notes')) allowed.push('site_notes')
  body.briefing_content = JSON.stringify(briefingBlocks(draft.body).filter(b => allowed.includes(b.section || 'briefing')))
  const shared = { ...snapshot }
  if (!order.includes('performance')) {
    shared.periods = snapshot.periods.map(({ start, end, label }) => ({ start, end, label, rows: [], warnings: [] }))
  }
  if (!order.includes('compliance')) {
    delete shared.marketCompliance
    delete shared.compliance
    delete shared.complianceError
  }
  if (!order.includes('forecast')) {
    delete shared.weekForecast
    delete shared.weekendForecast
  }
  return [{ ...draft, body }, shared]
}
