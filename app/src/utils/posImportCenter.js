import { lastCompletedBusinessDate, shiftDate } from './budgetRevenue.js'
import { parseDailyDrb, parseMicrologic } from './dailyPosImport.js'
import { readWorkbookSheets } from './drbWorkbook.js'
import { commitPosWorkbook, fileDigest, preparePosWorkbook } from './posImportStorage.js'
import { classifyMembershipProducts, membershipEventKey, membershipWorkbookScope, parseMembershipSheet } from './posMembership.js'

export const importTypes = {
  gsr: 'Daily GSR',
  'drb-membership': 'DRB Membership Sales',
  'mla-activity': 'MLA Unlimited Detailed',
  'mla-commissions': 'MLA Sales Commissions',
}

export async function inspectImportWorkbook(file) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 10_000_000) throw new Error('Choose an original XLSX workbook up to 10 MB.')
  const bytes = await file.arrayBuffer()
  const sheets = await readWorkbookSheets(bytes)
  const rows = sheets[0].rows
  const scope = membershipWorkbookScope(rows)
  return {
    sha: await fileDigest(bytes), scope,
    ...(scope ? { rows } : { report: sheets.length === 1 ? parseMicrologic(rows) : parseDailyDrb(sheets, file.name) }),
  }
}

async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args)
  if (error || data == null) throw new Error(error?.message || 'The POS import service is unavailable.')
  return data
}

export async function previewImportWorkbook(client, file, locations, inspected, options = {}) {
  if (!inspected.scope) {
    const workbook = await preparePosWorkbook(client, file, locations, inspected)
    const { day, candidates, issues, storageError } = workbook
    const recorded = await rpc(client, 'pos_import_center_seen', { p_kind: 'gsr', p_sha: inspected.sha, p_start: day, p_end: day })
    return {
      kind: 'gsr', workbook: { name: workbook.name, sha: workbook.sha, day, system: workbook.system, candidates, issues, storageError }, start: day, end: day, sites: candidates.map(row => row.name),
      blocked: storageError || issues.map(row => row.warnings?.join(' ') || 'An unresolved source row is present.').join(' '),
      repeat: recorded || candidates.length > 0 && candidates.every(row => row.change === 'duplicate'),
      count: candidates.length, correction: candidates.some(row => row.change === 'correction'),
      changes: candidates.filter(row => row.change === 'correction').map(row => {
        const metrics = Object.entries(row.document.metrics).filter(([key, value]) => value !== row.previous?.metrics?.[key])
        const detail = metrics.map(([key, value]) => `${key}: ${row.previous.metrics?.[key] ?? '—'} → ${value ?? '—'}`).join(' · ')
        return `${row.name}: ${detail || 'Source classification or validation changed'}`
      }),
      notes: [workbook.comparisonError, ...(workbook.rows || []).flatMap(row => row.financialWarnings || [])].filter(Boolean),
    }
  }
  const { kind, start: sourceStart, end: sourceEnd } = inspected.scope
  const start = options.start || sourceStart, end = options.end || sourceEnd
  if (!start || !end || start > end) return { kind, needsScope: true }
  const parsed = parseMembershipSheet(inspected.rows, start, end)
  if (parsed.comparison) return { kind, start, end, blocked: parsed.comparison.reason }
  if (kind === 'mla-commissions') {
    const request = { ...parsed.commissions, sha: inspected.sha, start, end }
    const review = await rpc(client, 'pos_membership_commissions', { p_action: 'preview', p_payload: request })
    const total = key => review.users.reduce((sum, user) => sum + user[key], 0)
    return {
      kind, start, end, sites: [request.site], request: { ...request, expectedReport: review.replaces },
      repeat: review.repeat, replacement: !review.repeat && !!review.replaces, count: total('reported'),
      notes: [`${total('credited')} credited employee sales · ${total('eligible') - total('credited')} unresolved eligible units · ${total('unknown_product')} unverified product units`,
        ...(request.activeOnly ? ['Source limited to active users.'] : [])],
    }
  }
  if (kind === 'drb-membership' && !options.externallyValidated) return { kind, start, end, needsValidation: true }
  const classified = await classifyMembershipProducts(client, parsed)
  const { events, snapshots, system, outside, overlaps } = classified.parsed
  const sites = [...new Set([...events, ...snapshots].map(row => row.site))].sort()
  if (!events.length && !snapshots.length) return { kind, start, end, blocked: 'No membership activity or snapshots in this scope.' }
  const request = { start, end, sha: inspected.sha, system, events, snapshots, externallyValidated: kind === 'drb-membership' }
  const review = await rpc(client, 'pos_membership_import', { p_action: 'preview', p_payload: request })
  const revisions = new Map(review.rows.map(row => [membershipEventKey(system, row), row.expectedRevision]))
  const correction = review.rows.some(row => ['correction', 'attribution'].includes(row.action)) || review.snapshots.some(row => row.correction)
  const recorded = !correction && await rpc(client, 'pos_import_center_seen', { p_kind: kind, p_sha: inspected.sha, p_start: start, p_end: end })
  return {
    kind, start, end, sites, count: events.length + snapshots.length, correction,
    system, unknownProducts: classified.unknownProducts,
    repeat: recorded,
    request: { ...request, events: events.map(row => ({ ...row, expectedRevision: revisions.get(membershipEventKey(system, row)) })),
      snapshots: snapshots.map((row, index) => ({ ...row, expectedBatch: review.snapshots[index].expectedBatch })) },
    changes: [
      ...review.rows.filter(row => ['correction', 'attribution'].includes(row.action)).map(row =>
        `${row.site} · ${row.date} · ticket ${row.ticket}: ${row.action === 'attribution' ? 'Employee attribution resolved' : `${row.previousActivity || 'prior source'} → ${row.activity}`}`),
      ...review.snapshots.filter(row => row.correction).map(row =>
        `${row.site} · ${row.date} · ${row.activity} · ${row.product}: ${row.previousQuantity} → ${row.quantity}`),
    ],
    notes: [`${events.length} transactions · ${snapshots.length} snapshot groups · ${review.rows.filter(row => row.attribution === 'matched').length} matched identities`,
      `${review.rows.filter(row => ['unmatched', 'ambiguous', 'name-conflict'].includes(row.attribution)).length} unresolved identities · ${review.rows.filter(row => row.action === 'duplicate').length} previously observed transactions`,
      ...(outside ? [`${outside} rows outside the selected dates.`] : []), ...(overlaps?.length ? [`${overlaps.length} repeated source rows counted once.`] : [])],
  }
}

export function importJobReady(job) {
  const preview = job.preview
  return job.status === 'Reviewed' && !!preview?.count && !preview.repeat && !preview.blocked
    && (!preview.correction || !!job.reason?.trim()) && (!preview.replacement || job.approveReplacement === true)
}

export function supersededCommissionJobs(jobs) {
  const commissions = jobs.filter(job => job.status === 'Reviewed' && job.preview?.kind === 'mla-commissions')
  return new Set(commissions.filter(job => commissions.some(other =>
    other.preview.request.site === job.preview.request.site && other.preview.start === job.preview.start
    && other.preview.end > job.preview.end)).map(job => job.id))
}

export async function saveImportWorkbook(client, job) {
  if (!importJobReady(job)) throw new Error('Finish this workbook’s review before saving.')
  const { kind, workbook, request } = job.preview
  async function save(p_payload) {
    const outcome = await rpc(client, 'pos_import_center_save', { p_kind: kind, p_file_name: job.file.name, p_payload })
    if (outcome.status === 'Import Failed') throw new Error(outcome.conflict ? 'Saved records changed. Preview this workbook again.' : 'The import was rejected. Open the source workflow to review the workbook.')
    return outcome
  }
  // Use the established GSR commit builder and revision payload.
  if (kind === 'gsr') return (await commitPosWorkbook({
    rpc: async (_name, args) => ({ data: await save(args) }),
  }, workbook, job.reason))
  return save(kind === 'mla-commissions' ? request : { ...request, reason: job.reason?.trim() || null })
}

function inRanges(day, ranges) {
  return ranges.some(({ start, end }) => day >= start && day <= end)
}

export function coverageRows(report, start, end, now = new Date()) {
  const key = (location, day) => `${location}:${day}`
  const closures = new Set((report.closures || []).map(row => key(row.location_id, row.day)))
  const gsrSales = new Map((report.gsr_sales || []).map(row => [key(row.location_id, row.day), row.sales]))
  const drbNewSales = new Set((report.new_sales || []).map(row => key(row.location_id, row.day)))
  return report.coverage.map(row => {
    let through
    try {
      if (!row.timezone) throw new Error('Missing timezone')
      through = lastCompletedBusinessDate(row.timezone, now)
    } catch {
      return { ...row, missing: [], unverified: [], zeroSales: [], closed: [], status: 'Time zone unavailable' }
    }
    const stop = end < through ? end : through
    const missing = [], unverified = [], zeroSales = [], closed = []
    let observed = false, openDays = 0
    for (let day = start; day <= stop; day = shiftDate(day, 1)) {
      const siteDay = key(row.location_id, day)
      if (closures.has(key(null, day)) || closures.has(siteDay)) {
        closed.push(day)
        continue
      }
      openDays++
      const imported = inRanges(day, row.ranges)
      const expectedSales = gsrSales.get(siteDay)
      if (row.kind !== 'gsr' && expectedSales === 0) zeroSales.push(day)
      if (row.kind === 'drb-membership') {
        if (drbNewSales.has(siteDay) || expectedSales === 0) {
          observed ||= imported
        } else if (expectedSales > 0) missing.push(day)
        else unverified.push(day)
      } else if (imported) observed = true
      else if (row.kind === 'mla-activity') unverified.push(day)
      else if (row.kind === 'gsr' || expectedSales !== 0) missing.push(day)
    }
    const failed = [...missing, ...unverified].some(day => report.failures.some(failure =>
      failure.kind === row.kind && failure.locations.includes(row.location_id) && day >= failure.start && day <= failure.end))
    let status = 'Current'
    if (stop < start) status = 'Not due'
    else if (openDays === 0) status = 'Closed'
    else if (failed) status = 'Import Failed'
    else if (missing.length) status = row.latest || observed ? 'Behind' : 'Missing'
    else if (unverified.length) status = 'Unverified'
    return { ...row, missing, unverified, zeroSales, closed, status }
  })
}

export function groupImportDates(days) {
  const ranges = []
  for (const day of days) {
    const last = ranges.at(-1)
    if (last && shiftDate(last.end, 1) === day) last.end = day
    else ranges.push({ start: day, end: day })
  }
  return ranges
}
