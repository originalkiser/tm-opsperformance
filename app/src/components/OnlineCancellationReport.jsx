import { useEffect, useState } from 'react'
import useOnlineCancellationAccess from '../hooks/useOnlineCancellationAccess'
import { supabase } from '../lib/supabase'
import { summarizeOnlineCancellations } from '../utils/onlineCancellationSummary'
import { exportCsv, exportPdf, exportXlsx } from '../utils/exportTable'

const reasons = ['Usage', 'Moved', 'Cost', 'Service', 'Other', 'Needs review']
const serviceText = 'font-semibold text-red-700 dark:text-red-300'
const format = (value, suffix = '') => value == null ? '—' : Number(value.toFixed(1)) + suffix
const safeCell = value => /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(String(value ?? '')) ? "'" + value : value
const dayCount = ({ start, end }) => (Date.parse(end) - Date.parse(start)) / 86400000 + 1

async function rowsByPage(table, fields, ids, range, dateKey, orderKey) {
  const rows = []
  for (let offset = 0; ; offset += 250) {
    const { data, error } = await supabase.from(table).select(fields)
      .in('location_id', ids).gte(dateKey, range.start).lte(dateKey, range.end)
      .order(orderKey).order('location_id').range(offset, offset + 249)
    if (error || !data) throw new Error('Online cancellation data could not be loaded.')
    rows.push(...data)
    if (data.length < 250) return rows
  }
}

export default function OnlineCancellationReport({ locations: requestedLocations, range, accountId, compact = false, label }) {
  const access = useOnlineCancellationAccess(accountId)
  const [market, setMarket] = useState('')
  const [site, setSite] = useState('')
  const directory = access?.locations ?? []
  const authorized = compact ? directory.filter(location => requestedLocations.some(item => item.id === location.id)) : directory
  const markets = [...new Set(authorized.map(location => location.market).filter(Boolean))].sort()
  const marketSites = authorized.filter(location => !market || location.market === market)
  const locations = marketSites.filter(location => !site || location.id === site)
  const [state, setState] = useState(null)
  const [reason, setReason] = useState('')
  const [sort, setSort] = useState({ key: 'total', descending: true })
  const [exportError, setExportError] = useState(false)
  const locationKey = locations.map(location => location.id).sort().join(',')
  const key = JSON.stringify([accountId, locationKey, range?.start, range?.end])
  const days = range ? dayCount(range) : 0

  useEffect(() => {
    if (!locationKey || !accountId || !(days > 0 && days <= 366)) return
    let active = true
    const ids = locationKey.split(',')
    Promise.all([
      rowsByPage('online_cancellation_requests',
        'ticket_id,location_id,cancellation_request_date,days_as_member,cancellation_reason,normalized_reason,member_comments',
        ids, range, 'cancellation_request_date', 'ticket_id'),
      rowsByPage('online_cancellation_coverage', 'location_id,business_date',
        ids, range, 'business_date', 'business_date'),
    ]).then(([requests, coverage]) => {
      if (active) setState({ key, requests, coverage })
    }).catch(() => { if (active) setState({ key, error: true }) })
    return () => { active = false }
  }, [key, locationKey, accountId, days])

  if (access?.error) return <p role="alert">Online cancellation access could not be verified.</p>
  if (accountId && !access) return <p role="status">Checking online cancellation access…</p>
  if (!authorized.length || !accountId) return <p>No authorized locations selected.</p>
  if (!(days > 0 && days <= 366)) return <p>Select a date range of up to 366 days.</p>
  const scopeControls = !compact && <div className="flex flex-wrap gap-3">
    <label>Market <select value={market} onChange={event => { setMarket(event.target.value); setSite('') }}>
      <option value="">All authorized markets</option>{markets.map(item => <option key={item}>{item}</option>)}
    </select></label>
    <label>Location <select value={site} onChange={event => setSite(event.target.value)}>
      <option value="">All authorized locations</option>{marketSites.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
    </select></label>
  </div>
  if (!locations.length) return <>{scopeControls}<p>No authorized locations match the filters.</p></>
  if (state?.key !== key) return <>{scopeControls}<p role="status">Loading online cancellation requests…</p></>
  if (state.error) return <p role="alert">Online cancellation data could not be loaded.</p>

  const matching = state.requests.filter(record => !reason || (record.normalized_reason ?? 'Needs review') === reason)
  const total = summarizeOnlineCancellations(state.requests, state.coverage.length, days * locations.length)
  const rows = locations.map(location => ({
    location,
    ...summarizeOnlineCancellations(state.requests.filter(record => record.location_id === location.id),
      state.coverage.filter(record => record.location_id === location.id).length, days),
  })).sort((a, b) => {
    if (sort.key === 'location') return a.location.name.localeCompare(b.location.name) * (sort.descending ? -1 : 1)
    const av = a[sort.key], bv = b[sort.key]
    if (av == null || bv == null) return (av == null ? 1 : 0) - (bv == null ? 1 : 0)
    return (av - bv) * (sort.descending ? -1 : 1) || a.location.name.localeCompare(b.location.name)
  })
  const detail = compact ? matching.filter(record => record.normalized_reason === 'Service') : matching
  const columns = [['location', 'Location'], ['total', 'Requests'], ...reasons.map(item => [item, item]),
    ['servicePercentage', 'Service %'], ['averageTenure', 'Average tenure (days)'], ['medianTenure', 'Median tenure (days)'], ['coverage', 'Coverage']]
  const cells = rows.map(row => [safeCell(row.location.name), row.total, ...reasons.map(item =>
    row.total == null ? null : row.reasons.find(entry => entry.reason === item)?.count ?? 0),
    format(row.servicePercentage, '%'), format(row.averageTenure), format(row.medianTenure), row.coverage])
  const exportDetails = () => {
    const labels = ['Location', 'Ticket ID', 'Request date', 'Original reason', 'Reporting reason', 'Tenure (days)', 'Member comments']
    exportCsv({ filename: 'online-cancellation-details', columns: labels.map(text => ({ label: text })),
      rows: detail.map(record => [locations.find(site => site.id === record.location_id)?.name,
        record.ticket_id, record.cancellation_request_date, record.cancellation_reason,
        record.normalized_reason ?? 'Needs review', record.days_as_member, record.member_comments].map(safeCell)) })
  }
  const exportReport = async exporter => {
    setExportError(false)
    try {
      await exporter({ filename: 'online-cancellation-requests', title: 'Online Cancellation Requests',
        subtitle: range.start + ' – ' + range.end, columns: columns.map(([, text]) => ({ label: text })), rows: cells })
    } catch { setExportError(true) }
  }
  return <section aria-label={label ?? 'Online Cancellations'} className="space-y-2">
    <h3 className="font-bold">{label ?? 'Online Cancellation Requests'}</h3>
    {scopeControls}
    <p>{format(total.total)} requests · <span className={serviceText}>{format(total.serviceCount)} Service ({format(total.servicePercentage, '%')})</span> ·
      Average {format(total.averageTenure)} days · Median {format(total.medianTenure)} days · Coverage {total.coverage}</p>
    <p className="text-sm">{total.reasons.map(item => `${item.reason} ${item.count} (${format(item.percentage, '%')})`).join(' · ')}</p>
    {!compact && <div className="flex flex-wrap gap-3">
      <label>Detail reason <select value={reason} onChange={event => setReason(event.target.value)}>
        <option value="">All reasons</option>{reasons.map(item => <option key={item}>{item}</option>)}
      </select></label>
      <button type="button" onClick={() => exportReport(exportCsv)}>Summary CSV</button>
      <button type="button" onClick={() => exportReport(exportXlsx)}>Summary Excel</button>
      <button type="button" onClick={() => exportReport(exportPdf)}>Summary PDF</button>
      <button type="button" disabled={!detail.length} onClick={exportDetails}>Filtered details CSV</button>
      {exportError && <p role="alert">Export could not be generated.</p>}
    </div>}
    {(!compact || locations.length > 1) && <div className="overflow-x-auto">
      <table className="w-full text-left text-sm">
        <thead><tr>{columns.map(([id, text]) => <th className="px-2 py-1" key={id}
          aria-sort={sort.key === id ? sort.descending ? 'descending' : 'ascending' : undefined}>
          {['location','total','servicePercentage','averageTenure','medianTenure'].includes(id)
            ? <button type="button" onClick={() => setSort({ key: id, descending: sort.key === id ? !sort.descending : id !== 'location' })}>{text}</button>
            : text}</th>)}</tr></thead>
        <tbody>{rows.map((row, index) => <tr key={row.location.id}>{cells[index].map((cell, column) =>
          <td className={'px-2 py-1 ' + (['Service', 'servicePercentage'].includes(columns[column][0]) ? serviceText : '')} key={columns[column][0]}>
            {column === 0 ? row.location.name : cell ?? '—'}</td>)}</tr>)}</tbody>
      </table>
    </div>}
    <details>
      <summary>{compact ? 'Service requests' : 'Individual requests'} ({detail.length})</summary>
      <ul className="space-y-2">
        {detail.map(record => <li key={record.ticket_id} className={record.normalized_reason === 'Service' ? serviceText : undefined}>
          {locations.find(site => site.id === record.location_id)?.name} · {record.cancellation_request_date} · {record.cancellation_reason || 'Reason unavailable'} · {format(record.days_as_member, ' days')}
          {record.member_comments && <p className="whitespace-pre-wrap break-words font-normal">{record.member_comments}</p>}
        </li>)}
      </ul>
    </details>
  </section>
}
