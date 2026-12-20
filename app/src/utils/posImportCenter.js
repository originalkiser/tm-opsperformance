import { financialCutoff, savePosMtd } from './posMtd.js'
import { lastCompletedBusinessDate, shiftDate } from './budgetRevenue.js'
import { drbLocationCodes, matchPosLocations, parsePosFinancialWorkbook } from './dailyPosImport.js'
import { readWorkbookSheets } from './drbWorkbook.js'
import { commitPosWorkbook, fileDigest, POS_START, posDocument, preparePosWorkbook, readStoredPos } from './posImportStorage.js'
import { classifyMembershipProducts, commissionFilterNotes, kioskUsername, membershipEventKey, membershipWorkbookScope, parseMembershipSheet } from './posMembership.js'

export const importTypes = {
  gsr: 'Daily GSR',
  'gsr-mtd': 'MTD Financial / GSR',
  'gsr-provisional': 'Daily Financial / Provisional',
  'drb-membership': 'DRB Employee Sales Attribution',
  'mla-activity': 'MLA Unlimited Detailed',
  'mla-commissions': 'MLA Sales Commissions',
}

export async function inspectImportWorkbook(file) {
  if (!/\.xlsx$/i.test(file.name) || file.size > 10_000_000) throw new Error('Choose an original XLSX workbook up to 10 MB.')
  const bytes = await file.arrayBuffer()
  const sheets = await readWorkbookSheets(bytes)
  const rows = sheets[0].rows
  const scope = membershipWorkbookScope(rows)
  const sha = await fileDigest(bytes)
  if (scope) return { sha, scope, rows }
  const { period, rows: report } = parsePosFinancialWorkbook(sheets, file.name)
  return { sha, scope, period, report }
}

async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args)
  if (error || data == null) throw new Error(error?.message || 'The POS import service is unavailable.')
  return data
}

export async function previewImportWorkbook(client, file, locations, inspected, options = {}) {
  if (!inspected.scope && inspected.period) {
    const { period, report, sha } = inspected
    const system = report[0]?.system
    const matched = matchPosLocations(report, locations)
    const usable = matched.filter(row => row.location && row.metrics && row.reportMetrics)
    const cutoff = financialCutoff(system, period, usable.map(row => row.location))
    if (period.kind !== 'daily' || cutoff.provisional.length) {
      const blocked = period.start < POS_START ? 'Choose an MTD report from November 2026 onward.'
        : cutoff.future.length ? 'The workbook ends after a location’s current business date.'
          : matched.length !== usable.length ? 'Resolve the workbook’s locations and source rows before saving.' : null
      const repeat = !blocked && await rpc(client, 'pos_mtd_seen', { p_sha: sha })
      return {
        repeat, kind: period.kind === 'mtd' ? 'gsr-mtd' : 'gsr-provisional', start: period.start, end: period.end, sites: usable.map(row => row.location.name),
        count: usable.length, blocked,
        request: { filename: file.name, sha, system, period, rows: usable.map(row =>
          ({ locationId: row.location.id, sourceId: row.sourceId, document: posDocument(row) })) },
        notes: [
          period.generatedTime ? `Generated ${period.generatedDate} at ${period.generatedTime}`
            : period.requestedEnd ? `Requested cutoff: ${period.requestedEnd}` : null,
          cutoff.provisional.length
            ? `${cutoff.provisional.length} provisional locations · visible in current performance, excluded from official scoring.`
            : 'Completed MTD period · daily source records will be retained.',
          ...matched.flatMap(row => [...(row.warnings ?? []), ...(row.financialWarnings ?? [])].map(warning =>
            `${row.location?.name ?? row.sourceId}: ${warning}`)),
        ].filter(Boolean),
      }
    }
  }
  if (!inspected.scope) {
    if (inspected.period && await rpc(client, 'pos_mtd_seen', { p_sha: inspected.sha })) {
      return { kind: 'gsr-provisional', start: inspected.period.start, end: inspected.period.end, repeat: true }
    }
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
  const commission = kind === 'mla-commissions'
  const start = commission ? sourceStart : options.start || sourceStart
  const end = commission ? sourceEnd : options.end || sourceEnd
  if (commission && (!start || !end)) throw new Error('The commission workbook must print a valid reporting period.')
  if (!start || !end || start > end) return { kind, needsScope: true }
  if (kind === 'drb-membership' && (start < POS_START || end > shiftDate(start, 92))) {
    return { kind, start, end, needsScope: true, blocked: 'Choose up to 93 days starting November 1, 2026 or later.' }
  }
  const parsed = parseMembershipSheet(inspected.rows, start, end, { reviewDrbChanges: true })
  if (parsed.comparison) return { kind, start, end, blocked: parsed.comparison.reason }
  if (kind === 'mla-commissions') {
    const request = { ...parsed.commissions, sha: inspected.sha, start, end }
    const review = await rpc(client, 'pos_membership_commissions', { p_action: 'preview', p_payload: request })
    const total = key => review.users.reduce((sum, user) => sum + (user[key] ?? 0), 0)
    const gross = request.details.reduce((sum, row) => sum + row.quantity, 0)
    const refunds = request.details.reduce((sum, row) => sum + (row.refund_quantity ?? 0), 0)
    const net = gross - refunds
    const netKiosk = review.users.filter(user => kioskUsername(user.username))
      .reduce((sum, user) => sum + user.reported, 0)
    return {
      kind, start, end, sites: [request.site], request: { ...request, expectedReport: review.replaces },
      repeat: review.repeat, replacement: !review.repeat && !!review.replaces, count: total('reported'),
      notes: [`${gross} gross signups · ${refunds} refunds · ${net} net signups · ${netKiosk} net kiosk · ${net - netKiosk} net non-kiosk`,
        `${total('credited')} credited employee sales · ${total('eligible') - total('credited')} unresolved eligible units · ${total('unknown_product')} unverified product units`,
        ...commissionFilterNotes(parsed.commissionFilters)],
    }
  }
  const classified = await classifyMembershipProducts(client, parsed)
  const { events, snapshots, system, outside, overlaps } = classified.parsed
  const sites = [...new Set([...events, ...snapshots].map(row => row.site))].sort()
  const drb = kind === 'drb-membership'
  const availableSites = drb ? locations.filter(location => location.exclude_from_reporting !== true)
    .map(location => location.site_code?.split('-')[0]).filter(code => drbLocationCodes.has(code)).sort() : []
  if (drb && sites.some(code => !availableSites.includes(code))) {
    return { kind, start, end, blocked: 'The workbook contains a location outside the eligible DRB locations.' }
  }
  if (!drb && !events.length && !snapshots.length) return { kind, start, end, blocked: 'No membership activity or snapshots in this scope.' }
  const request = { start, end, sha: inspected.sha, system, events, snapshots, externallyValidated: false }
  const review = await rpc(client, 'pos_membership_import', { p_action: 'preview', p_payload: request })
  const revisions = new Map(review.rows.map(row => [membershipEventKey(system, row), row.expectedRevision]))
  const routine = new Set(review.rows.filter(row => drb && row.routineDrb === true && row.action === 'correction'
    && row.previousActivity === 'new' && row.activity === 'regular'))
  const manual = review.rows.filter(row => ['correction', 'attribution'].includes(row.action) && !routine.has(row))
  const correction = manual.length > 0 || review.snapshots.some(row => row.correction)
  const recorded = !correction && await rpc(client, 'pos_import_center_seen', { p_kind: kind, p_sha: inspected.sha, p_start: start, p_end: end })
  return {
    kind, start, end, sites, availableSites, count: events.length + snapshots.length, correction,
    system, unknownProducts: classified.unknownProducts,
    repeat: recorded,
    request: { ...request, events: events.map(row => ({ ...row, expectedRevision: revisions.get(membershipEventKey(system, row)) })),
      snapshots: snapshots.map((row, index) => ({ ...row, expectedBatch: review.snapshots[index].expectedBatch })) },
    routineChanges: [...routine].map(row => `${row.site} · ${row.date} · ticket ${row.ticket}: new → regular`),
    changes: [
      ...manual.map(row =>
        `${row.site} · ${row.date} · ticket ${row.ticket}: ${row.action === 'attribution' ? 'Employee attribution resolved' : `${row.previousActivity || 'prior source'} → ${row.activity}`}`),
      ...review.snapshots.filter(row => row.correction).map(row =>
        `${row.site} · ${row.date} · ${row.activity} · ${row.product}: ${row.previousQuantity} → ${row.quantity}`),
    ],
    notes: [
      drb ? `${review.rows.filter(row => row.action === 'new').length} new tickets · ${review.rows.filter(row => row.action === 'duplicate').length} unchanged tickets`
        : `${events.length} transactions · ${snapshots.length} snapshot groups · ${review.rows.filter(row => row.action === 'duplicate').length} previously observed transactions`,
      `${review.rows.filter(row => row.attribution === 'matched').length} matched identities · ${review.rows.filter(row => ['unmatched', 'ambiguous', 'name-conflict'].includes(row.attribution)).length} unresolved identities`,
      ...(outside ? [`${outside} rows outside the selected dates.`] : []), ...(overlaps?.length ? [`${overlaps.length} repeated source rows counted once.`] : [])],
  }
}

function selectedDrbSites(job) {
  return job.selectedSites ?? job.preview.sites
}

export function importJobReady(job) {
  const preview = job.preview
  if (job.status !== 'Reviewed' || !preview || preview.repeat || preview.blocked) return false
  let validScope = preview.kind === 'mla-commissions' || preview.count > 0
  if (preview.kind === 'drb-membership') {
    const selected = selectedDrbSites(job)
    validScope = job.confirmCoverage === true && selected.length > 0
      && selected.every(code => preview.availableSites.includes(code))
      && preview.sites.every(code => selected.includes(code))
  }
  return validScope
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
  if (kind === 'gsr-mtd' || kind === 'gsr-provisional') return savePosMtd(client, request)
  async function save(p_payload) {
    const args = { p_file_name: job.file.name, p_payload }
    const outcome = kind === 'drb-membership'
      ? await rpc(client, 'pos_import_center_save_drb', { ...args, p_sites: selectedDrbSites(job) })
      : await rpc(client, 'pos_import_center_save', { ...args, p_kind: kind })
    if (outcome.status === 'Import Failed') throw new Error(outcome.conflict ? 'Saved records changed. Preview this workbook again.' : 'The import was rejected. Open the source workflow to review the workbook.')
    return outcome
  }
  // Use the established GSR commit builder and revision payload.
  if (kind === 'gsr') return (await commitPosWorkbook({
    rpc: async (_name, args) => ({ data: await save(args) }),
  }, workbook, job.reason))
  return save(kind === 'mla-commissions' ? request : { ...request, externallyValidated: kind === 'drb-membership' && job.confirmCoverage === true, reason: job.reason?.trim() || null })
}

function inRanges(day, ranges) {
  return ranges.some(({ start, end }) => day >= start && day <= end)
}

// Older saved GSRs can contain a computed zero when the source category was absent.
export async function readDrbGsrZeroEvidence(client, report, start, end) {
  const drbLocations = new Set(report.coverage.filter(row => row.kind === 'drb-membership').map(row => row.location_id))
  if (!report.reviewer || !report.gsr_sales?.some(row => row.sales === 0 && drbLocations.has(row.location_id))) return []
  const records = await readStoredPos(client, start, end)
  return records.filter(record => {
    const items = record.document?.sources?.memberships
    return record.system === 'DRB' && record.validation === 'validated'
      && record.document?.metrics?.memberships === 0
      && Array.isArray(items) && items.length > 0 && items.every(item => item.quantity === 0)
  }).map(record => ({ location_id: record.location_id, day: record.business_date }))
}

// Daily GSR is opt-in history. Its retirement date must not depend on a
// successful DVT read. Keep the existing evidence rules for active sources.
export function importCoverage(report, start, end, now, { type, site, cutover, dvtCutover }) {
  const historical = type === 'gsr'
  const retirement = cutover || '2026-12-10'
  if (historical && start >= retirement) return []
  const through = historical && end >= retirement ? shiftDate(retirement, -1) : end
  const coverage = report.coverage.filter(row =>
    (type ? row.kind === type : row.kind !== 'gsr') && (!site || row.location_id === site))
  return coverageRows({ ...report, coverage }, start, through, now, { dvtCutover })
}

export function coverageRows(report, start, end, now = new Date(), { dvtCutover = null } = {}) {
  const key = (location, day) => `${location}:${day}`
  const closures = new Set((report.closures || []).map(row => key(row.location_id, row.day)))
  const gsrSales = new Map((report.gsr_sales || []).map(row => [key(row.location_id, row.day), row.sales]))
  const verifiedZero = new Set((report.drb_gsr_zero || []).map(row => key(row.location_id, row.day)))
  const drbSales = new Map((report.drb_sales || []).map(row => [key(row.location_id, row.day), row]))
  const drbReceipts = new Map((report.drb_receipts || []).map(row => [key(row.location_id, row.day), row]))
  const mlaZero = new Set((report.mla_zero || []).filter(row => !row.superseded).map(row => key(row.location_id, row.day)))
  return report.coverage.map(row => {
    const covered = [], missing = [], unverified = [], zeroActivity = [], gsrZero = [], reconciledZeros = [], closed = [], failed = []
    const differences = [], workbookCovered = [], workbookZero = [], historicalOnly = []
    const detail = { ...row, covered, missing, unverified, zeroActivity, gsrZero, reconciledZeros, closed, failed, differences, workbookCovered, workbookZero, historicalOnly }
    let through
    try {
      if (!row.timezone) throw new Error('Missing timezone')
      through = lastCompletedBusinessDate(row.timezone, now)
    } catch {
      return { ...detail, status: 'Time zone unavailable' }
    }
    const stop = end < through ? end : through
    const periods = row.kind === 'mla-commissions'
      ? (report.commission_periods || []).filter(period => period.location_id === row.location_id) : []
    for (let day = start; day <= stop; day = shiftDate(day, 1)) {
      const siteDay = key(row.location_id, day)
      if (closures.has(key(null, day)) || closures.has(siteDay)) {
        closed.push(day)
        continue
      }
      const legacyFinancial = !dvtCutover || day < dvtCutover
      if (!legacyFinancial && row.kind === 'gsr') {
        historicalOnly.push(day)
        continue
      }
      const expected = legacyFinancial ? gsrSales.get(siteDay) : undefined
      const drb = row.kind === 'drb-membership'
      const saved = drbSales.get(siteDay)?.saved ?? 0
      const receipt = drb && drbReceipts.get(siteDay)
      const verifiedDrbZero = drb && expected === 0 && verifiedZero.has(siteDay)
      if (verifiedDrbZero) reconciledZeros.push(day)
      const period = periods.find(item => day >= item.starts && day <= item.ends)
      const attestedZero = row.kind === 'mla-activity' && mlaZero.has(siteDay)
      const reportCovered = receipt || attestedZero || inRanges(day, row.ranges)
      const imported = reportCovered || verifiedDrbZero
      if (drb && reportCovered) workbookCovered.push(day)
      if (receipt?.source_rows === 0) workbookZero.push(day)
      if (row.kind !== 'gsr' && expected === 0 && !verifiedDrbZero) gsrZero.push(day)
      if (imported) {
        covered.push(day)
        if (verifiedDrbZero || receipt?.source_rows === 0 || attestedZero ||
          period?.units === 0 && (period.gross ?? 0) === 0 && (period.refunds ?? 0) === 0) zeroActivity.push(day)
      }
      if (!reportCovered && (report.failures || []).some(failure => failure.kind === row.kind
        && failure.locations.includes(row.location_id) && day >= failure.start && day <= failure.end)) {
        failed.push(day)
      } else if (!imported && (row.kind === 'gsr' || row.kind === 'mla-commissions' && expected !== 0)) {
        missing.push(day)
      } else if (!imported) {
        unverified.push(day)
      }
      if (attestedZero && expected > 0) differences.push({ start: day, end: day, expected, saved: 0 })
      if (drb) {
        // Compare the attribution workbook only with its own saved receipt.
        if (receipt && receipt.source_rows !== saved) {
          differences.push({ start: day, end: day, saved, receiptRows: receipt.source_rows })
        }
      }
    }

    for (const period of periods) {
      if (period.starts < start || period.ends > stop || dvtCutover && period.ends >= dvtCutover) continue
      let expected = 0
      for (let day = period.starts; day <= period.ends; day = shiftDate(day, 1)) {
        const count = gsrSales.get(key(row.location_id, day))
        expected += count ?? (closures.has(key(null, day)) || closures.has(key(row.location_id, day)) ? 0 : NaN)
      }
      if (Number.isInteger(expected) && expected !== period.units) {
        differences.push({ start: period.starts, end: period.ends, expected, saved: period.units })
      }
    }

    let status = 'Current'
    if (stop < start) status = 'Not due'
    else if (failed.length) status = 'Import Failed'
    else if (missing.length) status = 'Missing Report'
    else if (unverified.length) status = row.kind === 'drb-membership' ? 'Attribution coverage not verified' : 'Unverified'
    else if (!covered.length) status = historicalOnly.length ? 'Historical Import Only' : 'Closed'
    else if (row.kind === 'drb-membership' && !workbookCovered.length) status = 'No sales per GSR'
    else if (row.kind === 'drb-membership' ? workbookZero.length === workbookCovered.length
      : zeroActivity.length === covered.length) status = 'Confirmed Zero Activity'
    return { ...detail, status, reconciliationStatus: differences.length ? 'Needs Reconciliation' : null }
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
