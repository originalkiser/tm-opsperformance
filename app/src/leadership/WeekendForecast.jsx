import { useEffect, useMemo, useState } from 'react'
import { InteractiveReportTable } from '../components/ReportTableLayout'
import { supabase } from '../lib/supabase'
import { fetchSiteForecast, forecastDates } from './weekendWeather'
import { weatherCoordinates } from './weatherCoordinates'

const columns = [
  ['name', 'Location', 'text'], ['date', 'Date', 'number'],
  ['high', 'High (°F)', 'number'], ['low', 'Low (°F)', 'number'],
  ['conditions', 'Conditions', 'text'], ['rain', 'Open-hours rain chance', 'number'],
  ['alerts', 'Weather alerts', 'text'], ['updated', 'Forecast updated', 'number'],
].map(([key, label, type]) => ({ key, label, type, value: row => key === 'date' || key === 'updated' ? (row[key] ? Date.parse(row[key]) : null) : row[key], reportKey: key === 'name' }))

export function useWeekendForecast(friday, locations, enabled) {
  const [result, setResult] = useState(null)
  const dates = useMemo(() => forecastDates(friday), [friday])
  const scope = [friday, ...locations.map(location => location.id)].join(':')
  useEffect(() => {
    if (!enabled || !dates.length || !locations.length) return
    let current = true
    async function load() {
      const { data } = await supabase.from('app_settings').select('value').eq('key', 'operating_hours').abortSignal(AbortSignal.timeout(5000)).maybeSingle()
      if (!current) return
      const sites = await Promise.all(locations.map(async location => {
        const point = weatherCoordinates[location.site_code?.split('-')[0]]
        if (point) return fetchSiteForecast(location, point, dates, data?.value)
        return { locationId: location.id, name: location.name, updated: null,
          days: dates.map(date => ({ date, high: null, low: null, rain: null, conditions: [], alerts: null })) }
      }))
      if (current) setResult({ scope, forecast: { sites } })
    }
    load().catch(() => { if (current) setResult({ scope, forecast: null }) })
    return () => { current = false }
  }, [enabled, dates, locations, scope])
  return {
    forecast: enabled && result?.scope === scope ? result.forecast : null,
    loading: enabled && dates.length > 0 && locations.length > 0 && result?.scope !== scope,
  }
}

export function WeekendForecast({ forecast, loading = false, historical = false }) {
  if (loading) return <p role="status" className="text-sm">Loading National Weather Service forecasts…</p>
  if (!forecast?.sites?.length) return historical ? null : <p role="status" className="text-sm">
    Automatic forecast unavailable for these dates. Add a screenshot or planning notes below.
  </p>

  const rows = forecast.sites.flatMap(site => site.days.map(day => ({
    ...day, id: site.locationId + ':' + day.date, name: site.name, updated: site.updated,
    conditions: day.conditions.join(', ') || 'Unavailable',
    alerts: day.alerts?.join(', ') || (day.alerts ? 'None reported' : 'Unavailable'),
  })))
  function cells(row) {
    return <tr key={row.id}>
      <th scope="row" data-report-key>{row.name}</th>
      <td><time dateTime={row.date}>{new Date(row.date + 'T12:00:00Z').toLocaleDateString(undefined, {
        weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC',
      })}</time></td>
      <td data-report-number>{row.high ?? '—'}</td>
      <td data-report-number>{row.low ?? '—'}</td>
      <td>{row.conditions}</td>
      <td data-report-number>{row.rain == null ? '—' : row.rain + '%'}</td>
      <td>{row.alerts}</td>
      <td>{row.updated ? <time dateTime={row.updated}>{new Date(row.updated).toLocaleString()}</time> : 'Unavailable'}</td>
    </tr>
  }
  return <div className="space-y-2">
    <p className="text-sm">National Weather Service. Highs and lows use available forecast hours. Rain chance is the highest hourly probability during local operating hours.</p>
    {!rows.some(row => row.high != null) && !historical && <p role="status" className="text-sm">
      No temperatures are available for this weekend. Add a screenshot or planning notes below.
    </p>}
    {historical
      ? <div className="report-table-scroll rounded-md border border-slate-200 dark:border-tm-dark-border" tabIndex={0} role="region" aria-label="Saved weekend forecast">
        <table className="report-table text-left"><thead><tr>{columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
          <tbody>{rows.map(cells)}</tbody></table>
      </div>
      : <InteractiveReportTable id="friday-weekend-forecast" label="Weekend Forecast" columns={columns}
        rows={rows} renderRow={cells} defaultSort={{ col: 'original', dir: 'asc' }} />}
  </div>
}
