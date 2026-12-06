import { lastCompletedBusinessDate, shiftDate } from './budgetRevenue.js'
import { posMetric, posRatioInputs } from './posPerformance.js'

async function checkpointRpc(client, name, args) {
  const { data, error } = await client.rpc(name, args)
  if (error || data == null) throw new Error(error?.message || 'Financial checkpoints are unavailable.')
  return data
}

export function incompletePeriod(system, period) {
  if (system === 'Micrologic') return !!period.generatedDate && period.generatedDate <= period.end
  const hasTime = value => / \d{1,2}:\d{2}/.test(value ?? '')
  return hasTime(period.requestedStart) && !/ (12:00(:00)? AM|00:00(:00)?)$/i.test(period.requestedStart)
    || hasTime(period.requestedEnd) && !/ (11:59(:59)? PM|23:59(:59)?)$/i.test(period.requestedEnd)
}

export function financialCutoff(system, period, locations, now = new Date()) {
  const incomplete = incompletePeriod(system, period)
  return {
    incomplete,
    future: locations.filter(site => period.end > shiftDate(lastCompletedBusinessDate(site.timezone, now), 1)),
    provisional: locations.filter(site => incomplete || period.end > lastCompletedBusinessDate(site.timezone, now)),
  }
}

const monthEnd = start => shiftDate(new Date(Date.UTC(Number(start.slice(0, 4)),
  Number(start.slice(5, 7)), 1)).toISOString().slice(0, 10), -1)

export async function readPosMtd(client, locations, start, end, history = false) {
  if (!locations.length || !start || !end || end < start) return []
  const rows = []
  const ids = locations.map(site => site.id)
  for (let from = start; from <= end;) {
    const last = monthEnd(from)
    const through = last < end ? last : end
    const args = { p_start: from, p_end: through, p_locations: ids, p_history: history }
    for (let offset = 0;; offset += 200) {
      const { data, error } = await client.rpc('pos_mtd_report', args).range(offset, offset + 199)
      if (error || !Array.isArray(data)) throw new Error(error?.message || 'Financial checkpoints are unavailable.')
      rows.push(...data)
      if (data.length < 200) break
    }
    from = shiftDate(through, 1)
  }
  return rows
}

export function savePosMtd(client, { filename, sha, system, period, rows }) {
  return checkpointRpc(client, 'pos_mtd_save', { p_filename: filename, p_sha: sha, p_system: system,
    p_period: period, p_rows: rows })
}

export function confirmPosMtd(client, batchId) {
  return checkpointRpc(client, 'pos_mtd_confirm', { p_batch: batchId })
}

export function currentProvisionalCheckpoints(checkpoints) {
  return checkpoints.filter(row => row.status === 'provisional' && !checkpoints.some(other =>
    other.location_id === row.location_id && other.month_start === row.month_start && (
      other.status === 'completed' && other.period_kind !== 'daily' &&
        (other.period_end > row.period_end || other.period_end === row.period_end && other.batch_id >= row.batch_id) ||
      row.period_kind === 'daily' && other.period_end === row.period_end && other.status === 'daily' ||
      other.status === 'completed' && other.period_kind === row.period_kind &&
        (row.period_kind !== 'daily' || other.period_end === row.period_end) &&
        (other.period_end > row.period_end || other.period_end === row.period_end && other.batch_id >= row.batch_id))))
}

export function confirmedDailyRows(rows) {
  return rows.filter(row => row.status === 'completed' && row.period_kind === 'daily' && !rows.some(other =>
    other.status === 'daily' && other.location_id === row.location_id && other.period_end === row.period_end))
}

function dailyRows(rows) {
  return [...rows.filter(row => row.status === 'daily'), ...confirmedDailyRows(rows)]
}

export function checkpointSummary(row) {
  const conversion = posRatioInputs(row, 'conversion')
  const mix = posRatioInputs(row, 'soldMix')
  return {
    washes: posMetric(row, 'washes'), redemptions: posMetric(row, 'redemptions'),
    sales: posMetric(row, 'memberships'), opportunities: posMetric(row, 'opportunities'),
    conversion: conversion.usable && conversion.d > 0 ? conversion.n / conversion.d : null,
    mix: mix.usable && mix.d > 0 ? mix.n / mix.d : null,
    revenue: posMetric(row, 'total'), retail: posMetric(row, 'retail'), member: posMetric(row, 'member'),
  }
}

// Only whole coverage intervals can be used. Days already inside a checkpoint
// are skipped, and missing or incompatible suffix inputs stay missing.
export function completedCheckpointParts(checkpoints, locations, start, end, metrics, toValues, includeProvisional = false) {
  const byLocation = new Map()
  for (const location of locations) {
    const rows = checkpoints.filter(row => row.location_id === location.id && row.period_end <= end)
    const provisional = includeProvisional ? currentProvisionalCheckpoints(rows) : []
    const monthly = [...rows.filter(row => row.status === 'completed'), ...provisional]
      .filter(row => row.month_start >= start)
      .sort((a, b) => b.period_end.localeCompare(a.period_end) || b.batch_id - a.batch_id)
    const allDaily = [...dailyRows(rows), ...provisional.filter(row => row.period_kind === 'daily')]
      .filter((row, index, values) => !values.slice(index + 1).some(other => other.period_end === row.period_end))
    const parts = {}
    for (const month of new Set(monthly.map(row => row.month_start))) {
      const base = monthly.find(row => row.month_start === month && row.period_kind !== 'daily')
      const first = base?.period_end ?? month
      const suffix = allDaily.filter(row => row.month_start === month && (base ? row.period_end > first : row.period_end >= first))
        .map(row => ({ day: row.period_end, values: toValues(row), system: row.system, provisional: row.status === 'provisional' })).sort((a, b) => a.day.localeCompare(b.day))
      const baseValues = base ? toValues(base) : suffix[0]?.day === month ? suffix[0].values : {}
      for (const metric of metrics) {
        if (baseValues[metric] == null) {
          if (includeProvisional && base && metric === 'p_mix') parts[metric] = [...(parts[metric] ?? []),
            { start: month, end: monthEnd(month), data: [] }]
          continue
        }
        const days = suffix.filter(row => row.values[metric] != null).map(row =>
          ({ start: row.day, end: row.day, value: row.values[metric], source: `${row.system} daily financial${row.provisional ? ' (provisional)' : ''}` }))
        const data = base ? [
          { start: month, end: first, value: baseValues[metric], source: `${base.system} financial MTD${base.status === 'provisional' ? ' (provisional)' : ''}` }, ...days,
        ] : days
        const segment = { start: month, end: monthEnd(month), data }
        parts[metric] = [...(parts[metric] ?? []), segment]
      }
    }
    if (Object.keys(parts).length) byLocation.set(location.id, parts)
  }
  return byLocation
}

// Build a provisional monthly view from a complete source chain. A standalone
// daily export is shown as daily when there is a gap in preceding source days.
export function provisionalPerformanceRows(checkpoints, officialThrough) {
  const pending = [...currentProvisionalCheckpoints(checkpoints), ...checkpoints.filter(row =>
    row.status === 'completed' && officialThrough && row.period_end > officialThrough && !checkpoints.some(other =>
      other.location_id === row.location_id && other.month_start === row.month_start && other.period_kind === row.period_kind &&
      (other.period_end > row.period_end || other.period_end === row.period_end && other.batch_id > row.batch_id)))]
  return pending.filter(row => !pending.some(other =>
    other.location_id === row.location_id && other.month_start === row.month_start &&
    other.period_kind === row.period_kind && other.period_end > row.period_end)).map(row => {
    if (row.period_kind !== 'daily') return row
    const rows = checkpoints.filter(item => item.location_id === row.location_id && item.system === row.system &&
      item.month_start === row.month_start && item.period_end < row.period_end)
    const base = rows.filter(item => item.period_kind !== 'daily' && ['completed','provisional'].includes(item.status))
      .sort((a,b) => b.period_end.localeCompare(a.period_end) || b.batch_id-a.batch_id)[0]
    const days = new Map(dailyRows(rows).map(item => [item.period_end, item]))
    const pieces = base ? [base] : []
    for (let day = base ? shiftDate(base.period_end, 1) : row.month_start; day < row.period_end; day = shiftDate(day, 1)) {
      if (!days.has(day)) return row
      pieces.push(days.get(day))
    }
    pieces.push(row)
    return { ...row, period_kind: 'mtd', derived: true, summary: summarizeProvisional(pieces) }
  }).filter((row, _, rows) => !rows.some(other => other.derived && other !== row &&
    row.location_id === other.location_id && row.month_start === other.month_start && row.period_kind === 'mtd' &&
    row.period_end < other.period_end))
}

function summarizeProvisional(rows) {
  const knownSum = values => values.every(Number.isSafeInteger) ? values.reduce((a,b) => a+b,0) : null
  const metrics = { washes:'washes', redemptions:'redemptions', sales:'memberships', opportunities:'opportunities',
    revenue:'total', retail:'retail', member:'member' }
  const summary = Object.fromEntries(Object.entries(metrics).map(([key, field]) =>
    [key, knownSum(rows.map(row => posMetric(row, field)))]))
  for (const [key,field] of [['conversion','conversion'],['mix','soldMix']]) {
    const inputs = rows.map(row => posRatioInputs(row,field))
    const den = knownSum(inputs.map(input => input.d))
    summary[key] = den > 0 && inputs.every(input => input.usable) ? knownSum(inputs.map(input => input.n)) / den : null
  }
  return summary
}
