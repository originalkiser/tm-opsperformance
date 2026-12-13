import { useEffect, useMemo, useState } from 'react'
import { InteractiveReportTable } from '../components/ReportTableLayout'
import { supabase } from '../lib/supabase'
import { fetchSiteForecast, forecastDates } from './weekendWeather'
import { weatherCoordinates } from './weatherCoordinates'

const forecastColumns = (weekdays, width) => [
  { key: 'name', label: 'Location', type: 'text', value: site => site.name, reportKey: true, width: 136 },
  ...weekdays.map((label, index) => ({
    key: label, label, heading: <span title="Sort by forecast high">{label}</span>, width,
    type: 'number', value: site => site.days[index]?.high,
  })),
]

const weekend = forecastColumns(['Fri', 'Sat', 'Sun'], 166)
const workweek = forecastColumns(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], 96)

function weatherIcon(conditions) {
  const text = conditions.join(' ')
  if (/thunder/i.test(text)) return '⛈️'
  if (/snow|sleet|freezing|ice pellets/i.test(text)) return '🌨️'
  if (/rain|showers|drizzle/i.test(text)) return '🌧️'
  if (/fog|haze|smoke/i.test(text)) return '🌫️'
  if (/partly|mostly sunny|mostly clear/i.test(text)) return '⛅'
  if (/cloud|overcast/i.test(text)) return '☁️'
  if (/sunny|clear/i.test(text)) return '☀️'
  return '—'
}

function ForecastDay({ day, label, monday }) {
  const conditions = day?.conditions ?? []
  const summary = conditions.join(', ') || 'Unavailable'
  const alerts = day?.alerts
  const high = day?.high == null ? '—' : day.high + '°'
  const low = day?.low == null ? '—' : day.low + '°'
  if (monday) {
    const details = [summary, ...(alerts || [])].join(' · ')
    return <div title={details} className="flex min-w-0 flex-col items-center gap-1 rounded-xl bg-slate-100 px-1 py-2 text-sm dark:bg-tm-dark-bg">
      <span role="img" aria-label={details} className="text-3xl leading-tight">{weatherIcon(conditions)}</span>
      <span className="whitespace-nowrap font-semibold tabular-nums" aria-label={`High ${high}, low ${low}`}>{high}<span className="font-normal opacity-75">/{low}</span></span>
    </div>
  }
  return <div className="min-w-0 space-y-0.5 rounded-md bg-slate-100 px-2 py-1.5 text-left text-xs dark:bg-tm-dark-bg">
    <div className="flex flex-wrap items-baseline gap-x-1.5">
      <time dateTime={day?.date} className="font-medium">{label}</time>
      <span aria-hidden="true">{weatherIcon(conditions)}</span>
      <span className="font-semibold tabular-nums" aria-label={`High ${high}, low ${low}`}>{high} / {low}</span>
    </div>
    <p className="line-clamp-2 whitespace-normal" title={summary}>{summary}</p>
    <p className="tabular-nums">Open-hours rain {day?.rain == null ? '—' : day.rain + '%'}</p>
    {!!alerts?.length && <p className="whitespace-normal font-semibold text-amber-800 dark:text-amber-300">
      <span aria-hidden="true">⚠ </span>{alerts.join(', ')}
    </p>}
    {alerts == null && <p className="whitespace-normal">Alerts unavailable</p>}
  </div>
}

export function useWeekendForecast(start, locations, enabled, monday = false) {
  const [result, setResult] = useState(null)
  const dates = useMemo(() => forecastDates(start, monday), [start, monday])
  const scope = [start, ...locations.map(location => location.id)].join(':')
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

export function WeekendForecast({ forecast, loading = false, historical = false, monday = false }) {
  const columns = monday ? workweek : weekend
  if (loading) return <p role="status" className="text-sm">Loading National Weather Service forecasts…</p>
  if (!forecast?.sites?.length) return monday ? <p role="status">Five-day forecast unavailable.</p> : historical ? null : <p role="status" className="text-sm">
    Automatic forecast unavailable for these dates. Add a screenshot or planning notes below.
  </p>

  const { sites } = forecast
  const latest = sites.reduce((newest, site) => {
    const updated = Date.parse(site.updated)
    return Number.isFinite(updated) ? Math.max(newest, updated) : newest
  }, -Infinity)
  const updated = Number.isFinite(latest) ? new Date(latest) : null

  function siteRow(site) {
    return <tr key={site.locationId}>
      <th scope="row" data-report-key className="align-top whitespace-normal">{site.name}</th>
      {columns.slice(1).map(({ label }, index) => <td key={label} className="align-top">
        <ForecastDay monday={monday} day={site.days[index]} label={label} />
      </td>)}
    </tr>
  }

  return <div className="space-y-2">
    <p className="text-sm">Latest forecast update {updated
      ? <time dateTime={updated.toISOString()} className="font-semibold">{updated.toLocaleString()}</time>
      : 'unavailable'} · National Weather Service{monday && ' · High / low (°F)'}</p>
    {!monday && <p className="text-xs">Temperatures in °F use available forecast hours. Rain chance is the highest hourly probability during local operating hours.</p>}
    {!monday && !sites.some(site => site.days.some(day => day.high != null)) && !historical && <p role="status" className="text-sm">
      No temperatures are available for this weekend. Add a screenshot or planning notes below.
    </p>}
    {historical
      ? <div className="report-table-scroll rounded-md border border-slate-200 dark:border-tm-dark-border" tabIndex={0} role="region" aria-label={monday ? 'Saved five-day forecast' : 'Saved weekend forecast'}>
        <table className="report-table min-w-[38rem] text-left">
          <colgroup>{columns.map(column => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
          <thead><tr>{columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
          <tbody>{sites.map(siteRow)}</tbody>
        </table>
      </div>
      : <InteractiveReportTable id={monday ? 'monday-five-day-forecast' : 'friday-weekend-forecast-cards'} label={monday ? '5-Day Forecast' : 'Weekend Forecast'} columns={columns}
        rows={sites} renderRow={siteRow} />}
  </div>
}
