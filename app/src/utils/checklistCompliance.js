import { afterDailyDeadline } from './checklistDeadlines.js'
import { validateWeeklyTiming } from './checklistWeekly.js'
import { checklistTimestamp, localChecklistDate, mondayOf, weeklyCycleCutover, weeklyPeriodStart } from './checklistRules.js'

export const complianceTemplates = {
  daily: [{ key: 'opening', label: 'Opening' }, { key: 'midday', label: 'Mid-Day' }, { key: 'closing', label: 'Closing' }],
  weekly: [{ key: 'weekly', label: 'Manager Administrative' }, { key: 'weekly_pm', label: 'Preventive Maintenance' }],
}
export const complianceStatusLabels = { submitted_late: 'Submitted late', submitted: 'Submitted', submitted_on_time: 'Submitted on time', draft: 'In progress', discarding: 'Discarding draft', missing: 'Missing', completed_late: 'Completed Late', overdue: 'Overdue', future: 'Not started yet', pending: 'Pending', not_applicable: 'N/A', excused: 'Excused (closed)', early_close: 'Excused (early close)' }

export function complianceTimestamp(cell, timezone) {
  if (cell.status !== 'submitted') return ''
  if (cell.key === 'budget') return 'Last saved ' + checklistTimestamp(cell.updated_at, timezone)
  return checklistTimestamp(cell.submitted_at, timezone)
}

export function completionColumns(templates) {
  return templates.map(template => template.label + (template.key === 'budget' ? ' last saved' : ' submitted') + ' (site time)')
}

export function addChecklistDays(date, days) {
  mondayOf(date) // Strict calendar-date validation; never parse a business date in the browser's zone.
  const value = new Date(`${date}T12:00:00Z`)
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export function complianceRange(cadence, start, end, cutover = null) {
  if (!['daily', 'weekly'].includes(cadence)) throw new Error('Choose daily or weekly reporting.')
  mondayOf(start)
  if (cadence === 'weekly') {
    const period = weeklyPeriodStart(start, cutover)
    return { start: period, end: addChecklistDays(period, cutover && period === '2026-11-30' && start === '2026-12-07' ? 7 : 6) }
  }
  mondayOf(end)
  if (end < start) throw new Error('End date must be on or after start date.')
  if ((Date.parse(`${end}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / 86400000 >= 92) throw new Error('Choose a range of 92 days or fewer.')
  return { start, end }
}

// Scalar JSON avoids silently treating a PostgREST row limit as missing submissions.
// Do not fall back to checklist_submissions: its owner-only RLS is intentionally narrower.
export async function fetchChecklistCompliance(client, range) {
  complianceRange('daily', range.start, range.end)
  const { data, error } = await client.rpc('get_checklist_compliance', { p_start: range.start, p_end: range.end, p_weekly_contract: 1 })
  if (error?.code === '22023' && error.message?.startsWith('Refresh TM Ops')) throw new Error(error.message)
  if (error?.code === '22023' && error.message === 'Valid site time zone required for every reporting location') throw new Error('A reporting location has a missing or invalid time zone. Ask an Admin to correct it, then refresh. No completion scores are shown.')
  if (error) throw new Error('Checklist reporting could not be loaded. Check your connection and access, then refresh. An Admin may need to install the reporting database update.')
  if (!data || data.range_start !== range.start || data.range_end !== range.end || !Array.isArray(data.locations) || !Array.isArray(data.submissions) || !data.generated_at || !Number.isFinite(Date.parse(data.generated_at))) throw new Error('The checklist report response was incomplete. No completion scores are shown.')
  const cutover = data.weekly_cycle_start ?? null
  if ((cutover !== null && cutover !== weeklyCycleCutover)
    || (!cutover && range.end >= '2026-12-07' && data.locations.some(site => site.local_today >= '2026-12-07'))) {
    throw Error('Weekly schedule could not be verified. Refresh TM Ops after the database update.')
  }
  const ids = new Set(), occurrences = new Set()
  for (const site of data.locations) {
    if (!site.id || ids.has(site.id) || typeof site.site_code !== 'string' || !site.timezone || !site.local_today) throw new Error('The checklist location list was incomplete. No completion scores are shown.')
    mondayOf(site.local_today)
    // The server is authoritative for each site's current business date.
    if (localChecklistDate(site.timezone, new Date(data.generated_at)) !== site.local_today) throw new Error('The checklist site dates were inconsistent. Refresh the report.')
    ids.add(site.id)
  }
  if (!Array.isArray(data.closures)) throw Error('Closure calendar unavailable. No scores are shown.')
  const closures = data.closures.map(({ location_id, day }) => {
    if (location_id !== null && !ids.has(location_id)) throw Error('Closure location outside report scope.')
    mondayOf(day)
    return { location_id, day }
  })
  const middayExcused = (data.midday_excused ?? []).map(({ location_id, day }) => {
    if (!ids.has(location_id)) throw Error('Early close outside report scope.')
    mondayOf(day)
    return { location_id, day }
  })
  const openingDue = (data.opening_due ?? []).map(({ location_id, day, due }) => {
    if (!ids.has(location_id) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(due)) throw Error('Delayed opening outside report scope.')
    mondayOf(day)
    return { location_id, day, due }
  })
  const keys = Object.values(complianceTemplates).flat().map(template => template.key)
  for (const row of data.submissions) {
    const key = `${row.location_id}:${row.template_key}:${row.period_date}`
    if (!ids.has(row.location_id) || !keys.includes(row.template_key) || !['draft', 'discarding', 'submitted'].includes(row.status) || typeof row.is_pilot !== 'boolean' || occurrences.has(key)) throw new Error('The checklist statuses were incomplete. No completion scores are shown.')
    mondayOf(row.period_date)
    const weekly = row.template_key.startsWith('weekly')
    if (row.period_date < (weekly ? weeklyPeriodStart(range.start, cutover) : range.start) || row.period_date > range.end || (weekly && weeklyPeriodStart(row.period_date, cutover) !== row.period_date)) throw new Error('The checklist periods were inconsistent. No completion scores are shown.')
    occurrences.add(key)
  }
  const weeklyPeriods = data.weekly_periods || [], weeklyKeys = new Set()
  if (!Array.isArray(weeklyPeriods)) throw Error('Weekly deadline reporting was incomplete.')
  for (const item of weeklyPeriods) {
    const key = `${item.location_id}:${item.period_date}`
    if (!ids.has(item.location_id) || weeklyPeriodStart(item.period_date, cutover) !== item.period_date || item.period_date < weeklyPeriodStart(range.start, cutover) || item.period_date > range.end || weeklyKeys.has(key) || ![0,100,...(cutover ? [null] : [])].includes(item.score) || !validateWeeklyTiming(item.weekly_timing)) throw Error('Weekly deadline reporting was incomplete.')
    weeklyKeys.add(key)
  }
  for (const row of data.submissions) {
    if (row.weekly_timing != null) validateWeeklyTiming(row.weekly_timing)
    if (row.template_key.startsWith('weekly') && weeklyKeys.has(`${row.location_id}:${row.period_date}`) && !row.weekly_timing) throw Error('Weekly submission timing was missing. No scores are shown.')
  }
  // Retain only the documented reporting fields, including for export.
  return {
    generated_at: data.generated_at, weekly_cycle_start: cutover, closures, ...(middayExcused.length ? { middayExcused } : {}), ...(openingDue.length ? { openingDue } : {}),
    locations: data.locations.map(({ id, site_code, name, market, timezone, local_today }) => ({ id, site_code, name, market, timezone, local_today })),
    submissions: data.submissions.map(({ location_id, template_key, period_date, status, is_pilot, submitted_at, weekly_timing }) => ({
      location_id, template_key, period_date, status, is_pilot,
      ...(status === 'submitted' && typeof submitted_at === 'string' && Number.isFinite(Date.parse(submitted_at)) ? { submitted_at } : {}), ...(weekly_timing ? { weekly_timing: validateWeeklyTiming(weekly_timing) } : {}) })),
    ...(weeklyPeriods.length ? { weekly_periods: weeklyPeriods.map(({ location_id,period_date,weekly_timing,score }) => ({ location_id,period_date,weekly_timing:validateWeeklyTiming(weekly_timing),score })) } : {}),
  }
}

export const openingDeadlines = data => new Map((data.openingDue || []).map(row => [row.location_id + ':' + row.day, row.due]))

export function buildComplianceRows(data, cadence, range) {
  const templates = complianceTemplates[cadence]
  const closures = new Set((data.closures || []).map(row => (row.location_id ?? '') + ':' + row.day))
  const middayExcused = new Set((data.middayExcused || []).map(row => row.location_id + ':' + row.day))
  const openingDue = openingDeadlines(data)
  const statuses = new Map(data.submissions.map(row => [`${row.location_id}:${row.template_key}:${row.period_date}`, row]))
  const cutover = data.weekly_cycle_start
  const periods = []
  for (let date = cadence === 'weekly' ? weeklyPeriodStart(range.start, cutover ?? null) : range.start; date <= range.end;) {
    periods.push(date)
    date = addChecklistDays(date, cadence === 'daily' ? 1 : cutover && date === '2026-11-30' ? 8 : 7)
  }
  return [...data.locations].sort((a, b) => a.site_code.localeCompare(b.site_code, undefined, { numeric: true })).flatMap(site => periods.map(period => {
    const end = cadence === 'weekly' ? addChecklistDays(period, 6) : period
    const future = period > site.local_today
    const weeklyPeriod = cadence === 'weekly' ? data.weekly_periods?.find(item => item.location_id === site.id && item.period_date === period) : null
    const closedOn = day => closures.has(site.id + ':' + day) || closures.has(':' + day)
    if (cadence === 'daily' && closedOn(period)) {
      return { site, period, end, closed: true, current: false, pending: false, score: null,
        cells: templates.map(template => ({ ...template, status: 'not_applicable' })),
        missing: [], inProgress: [], isPilot: false }
    }
    // A closed deadline excuses only the outstanding obligations. Keep the
    // actual submission and deadline records intact for history and reopening.
    const due = weeklyPeriod?.weekly_timing.due_date
    const deadlineClosed = due && due <= site.local_today && closedOn(due)
    const cells = templates.map(template => {
      if (template.key === 'midday' && middayExcused.has(site.id + ':' + period)) {
        return { ...template, status: 'not_applicable', displayStatus: 'early_close' }
      }
      const record = statuses.get(`${site.id}:${template.key}:${period}`)
      if (cadence === 'daily' && !future && !record?.is_pilot) {
        const status = record?.status || 'missing'
        const submitted = status === 'submitted'
        const pastDue = afterDailyDeadline(template.key, period, site.timezone, submitted ? record.submitted_at : data.generated_at, openingDue.get(site.id + ':' + period))
        const displayStatus = pastDue ? (submitted ? 'submitted_late' : 'overdue')
          : status === 'missing' && period === site.local_today ? 'pending' : status
        const pending = !submitted && period === site.local_today && !pastDue
        return { ...template, status, displayStatus, isPilot: false, ...(submitted && { submitted_at: record.submitted_at }), ...(pending ? { pending: true } : {}) }
      }
      const timing = record?.weekly_timing || weeklyPeriod?.weekly_timing
      if (deadlineClosed && timing.phase !== 'submitted_on_time') {
        return { ...template, status: 'not_applicable', displayStatus: 'excused', isPilot: !!record?.is_pilot }
      }
      const status = future ? 'future' : record?.status || 'missing'
      const cell = { ...template, status, isPilot: !!record?.is_pilot,
        ...(status === 'submitted' && { submitted_at: record.submitted_at }) }
      if (!timing) return cell
      const pending = !future && ['not_started', 'in_progress'].includes(timing.phase)
      const displayStatus = future ? 'future' : pending ? (status === 'missing' ? 'pending' : status) : timing.phase
      return { ...cell, timing, displayStatus, ...(pending ? { pending: true } : {}) }
    })
    if (deadlineClosed) {
      const credit = cells.some(cell => cell.displayStatus === 'submitted_on_time')
      return { site, period, end, cells, closed: !credit, current: false, pending: false,
        score: credit ? 100 : null, weeklyTiming: weeklyPeriod.weekly_timing,
        missing: [], overdue: [], late: [], inProgress: [], isPilot: cells.some(cell => cell.isPilot) }
    }
    const complete = cells.every(cell => cell.status === 'submitted' || cell.status === 'not_applicable')
    // A missed deadline counts immediately. Other unfinished checks stay pending
    // until their own deadline, even on a day with an earlier miss.
    const waiting = cells.some(cell => cell.pending)
    const missed = cells.some(cell => cell.displayStatus === 'overdue' || cell.displayStatus === 'completed_late')
    const pending = !future && (weeklyPeriod?.score === null || (waiting && !missed && weeklyPeriod?.score !== 100))
    const score = future || pending ? null : weeklyPeriod ? weeklyPeriod.score : complete ? 100 : 0
    return { site, period, end, cells, pending, score, current: !future && (weeklyPeriod ? weeklyPeriod.weekly_timing.phase !== 'overdue' : end >= site.local_today),
      ...(cadence === 'daily' ? { overdue: cells.filter(cell => cell.displayStatus === 'overdue').map(cell => cell.label),
        late: cells.filter(cell => cell.displayStatus === 'submitted_late').map(cell => cell.label) } : {}),
      ...(weeklyPeriod ? { weeklyTiming: weeklyPeriod.weekly_timing, overdue: cells.filter(cell => cell.timing?.phase === 'overdue').map(cell => cell.label), late: cells.filter(cell => cell.timing?.phase === 'completed_late').map(cell => cell.label) } : {}),
      missing: cells.filter(cell => cell.status === 'missing' && !cell.pending).map(cell => cell.label),
      inProgress: cells.filter(cell => ['draft', 'discarding'].includes(cell.status)).map(cell => cell.label),
      isPilot: cells.some(cell => cell.isPilot),
    }
  }))
}

export function summarizeCompliance(rows) {
  const eligible = rows.filter(row => row.score !== null), complete = eligible.filter(row => row.score === 100).length
  return { total: eligible.length, complete, incomplete: eligible.length - complete,
    percent: eligible.length ? Math.round(100 * complete / eligible.length) : null,
    missing: eligible.reduce((total, row) => total + row.missing.length, 0),
    inProgress: eligible.reduce((total, row) => total + row.inProgress.length, 0),
    future: rows.filter(row => row.score === null && !row.pending && !row.closed).length,
    ...(rows.some(row => row.weeklyTiming || row.late?.length) ? { overdue: eligible.reduce((n,row) => n + (row.overdue?.length || 0),0), completedLate: eligible.reduce((n,row) => n + (row.late?.length || 0),0) } : {}),
  }
}

// The on-screen meeting table and Excel summary use identical eligibility
// and per-template credit, including completion-only historical weeks.
export function checklistComplianceTotals(rows, templates) {
  const eligible = rows.filter(row => row.score !== null)
  const { total, complete, incomplete, missing } = summarizeCompliance(eligible)
  const counts = templates.map(({ key }) => eligible.filter(row => row.cells.some(cell =>
    cell.key === key && ['submitted', 'submitted_on_time', 'submitted_late'].includes(cell.displayStatus || cell.status))).length)
  const applicable = templates.map(({ key }) => eligible.filter(row => row.cells.some(cell =>
    cell.key === key && cell.status !== 'not_applicable' && !cell.pending)).length)
  return { total, complete, incomplete, missing, counts, ...(eligible.some(row => row.cells.some(cell => cell.status === 'not_applicable' || cell.pending)) ? { applicable } : {}), percent: total ? complete / total : null }
}

function csvCell(value) {
  const text = String(value ?? '')
  // Protect spreadsheet users from formula injection through location names/codes.
  const safe = /^[\s]*[=+@\-\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}
export function complianceCsv(rows, cadence, generatedAt, entryTemplates) {
  const columns = ['Site', 'Location', 'Market', 'Time zone', 'Site today', 'Period start', 'Period end', 'Completion %', ...(entryTemplates || complianceTemplates[cadence]).map(template => template.label), 'Missing', 'In progress', 'Period still open', ...(entryTemplates ? ['Overdue', 'Compliance status'] : ['Historical pilot records']), 'Report generated (UTC)', 'Interpretation']
  const timed = cadence === 'weekly' && rows.some(row => row.weeklyTiming)
  if (timed) columns.push('Due Monday (site-local)', 'Overdue checklists', 'Completed Late checklists')
  columns.push(...completionColumns(entryTemplates || complianceTemplates[cadence]))
  const records = rows.map(row => {
    const interpretation = row.closed ? 'Closed - excluded from compliance.'
      : entryTemplates ? 'Completion of enabled morning entries.'
        : row.weeklyTiming ? 'On-time weekly compliance; late completion never earns on-time credit.'
          : row.isPilot ? 'Optional checklist completion; not a retroactive policy finding.' : 'Daily submissions count even when late.'
    return [
      row.site.site_code, row.site.name, row.site.market, row.site.timezone, row.site.local_today, row.period, row.end, row.score,
      ...row.cells.map(cell => complianceStatusLabels[cell.displayStatus || cell.status]),
      row.missing.join('; '), row.inProgress.join('; '), row.current ? 'Yes' : 'No',
      ...(entryTemplates ? [row.overdue.join('; '), compliancePeriodLabel(row)] : [row.isPilot ? 'Yes' : 'No']),
      generatedAt, interpretation,
      ...(timed ? [row.weeklyTiming?.due_date || '', row.overdue?.join('; ') || '', row.late?.join('; ') || ''] : []),
      ...row.cells.map(cell => complianceTimestamp(cell, row.site.timezone)),
    ]
  })
  return '\uFEFF' + [columns, ...records].map(values => values.map(csvCell).join(',')).join('\r\n')
}

export function downloadComplianceCsv(rows, cadence, range, generatedAt, entryTemplates) {
  const blob = new Blob([complianceCsv(rows, cadence, generatedAt, entryTemplates)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob), link = document.createElement('a')
  link.href = url; link.download = `${entryTemplates ? 'daily-entry' : 'checklist'}-${cadence}-${range.start}-${range.end}.csv`
  document.body.appendChild(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

// Presets select calendar dates, not elapsed durations. Server local_today anchors
// displayed ranges; the request spans every site's selection without changing RPC scope.
export function complianceShortcutRange(shortcut, today) {
  const sunday = addChecklistDays(today,-new Date(today+'T12:00Z').getUTCDay())
  if (shortcut === 'lw') return { start: addChecklistDays(sunday, -7), end: addChecklistDays(sunday, -1) }
  if (shortcut === 'wtd') return { start: sunday, end: today }
  if (shortcut === 'mtd') return { start: `${today.slice(0, 7)}-01`, end: today }
  throw Error('Choose LW, WTD or MTD.')
}

export function complianceShortcutRequest(shortcut, sites, now = new Date()) {
  const ranges = sites.map(site => complianceShortcutRange(shortcut, localChecklistDate(site.timezone, now)))
  if (!ranges.length) throw Error('Reporting locations are required.')
  return { start: ranges.map(r => r.start).sort()[0], end: ranges.map(r => r.end).sort().at(-1) }
}

export function selectedComplianceRows(data, cadence, range, shortcut) {
  const reportWeek = !shortcut && new Date(range.start+'T12:00Z').getUTCDay()===0 && range.end===addChecklistDays(range.start,6)
  return buildComplianceRows(data, cadence, range).filter(row => {
    if (cadence==='weekly' && (shortcut==='lw' || shortcut==='wtd' || reportWeek)) {
      const selected=shortcut ? complianceShortcutRange(shortcut,row.site.local_today) : range
      const due=row.weeklyTiming?.due_date || row.end
      return due>=selected.start && due<=selected.end
    }
    if (!shortcut) return true
    const localRange = complianceShortcutRange(shortcut, row.site.local_today)
    return row.period >= (cadence === 'weekly' ? weeklyPeriodStart(localRange.start, data.weekly_cycle_start ?? null) : localRange.start) && row.period <= localRange.end
  })
}

// Presentation only: never replace the existing period score or server timing.
export function compliancePeriodLabel(row) {
  if (row.closed) return 'Closed'
  if (row.score === null) return row.pending ? 'Pending' : 'Future'
  if (row.score === 100) return 'Compliant'
  if (!row.weeklyTiming && row.overdue?.length) return 'Overdue'
  if (row.weeklyTiming && row.late?.length) return 'Completed Late'
  if (row.current && (!row.entryReport || !row.overdue?.length)) return 'Pending'
  return 'Overdue'
}

export function groupComplianceLocations(allRows, visibleRows = allRows) {
  const visible = new Map(), all = new Map()
  for (const row of allRows) {
    if (!all.has(row.site.id)) all.set(row.site.id, [])
    all.get(row.site.id).push(row)
  }
  for (const row of visibleRows) {
    if (!visible.has(row.site.id)) visible.set(row.site.id, [])
    visible.get(row.site.id).push(row)
  }
  return [...all].filter(([id]) => visible.has(id)).map(([id, rows]) => ({
    site: rows[0].site, rows: visible.get(id), summary: summarizeCompliance(rows),
    pending: rows.filter(row => compliancePeriodLabel(row) === 'Pending').length,
    late: rows.filter(row => compliancePeriodLabel(row) === 'Completed Late').length,
    start: rows[0].period, end: rows.at(-1).end,
  }))
}
