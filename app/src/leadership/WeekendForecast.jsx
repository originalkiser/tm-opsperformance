import { useEffect, useMemo, useState } from 'react'
import { InteractiveReportTable } from '../components/ReportTableLayout'
import { supabase } from '../lib/supabase'
import { fetchSiteForecast, forecastDates } from './weekendWeather'
import { weatherCoordinates } from './weatherCoordinates'

const forecastColumns = weekdays => [
  { key: 'name', label: 'Location', type: 'text', value: site => site.name, reportKey: true, width: 136 },
  ...weekdays.map((label, index) => ({
    key: label, label, heading: <span title="Sort by forecast high">{label}</span>, width: 96,
    type: 'number', value: site => site.days[index]?.high,
  })),
]

const weekend = forecastColumns(['Fri', 'Sat', 'Sun'])
const workweek = forecastColumns(['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])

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

function ForecastDay({ day }) {
  const conditions = day?.conditions ?? []
  const summary = conditions.join(', ') || 'Unavailable'
  const alerts = day?.alerts
  const high = day?.high == null ? '—' : day.high + '°'
  const low = day?.low == null ? '—' : day.low + '°'
  const details = [summary, ...(alerts || [])].join(' · ')
  return <div title={details} className="flex min-w-0 flex-col items-center gap-1 rounded-xl bg-slate-100 px-1 py-2 text-sm dark:bg-tm-dark-bg">
    <span role="img" aria-label={details} className="text-3xl leading-tight">{weatherIcon(conditions)}</span>
    <span className="whitespace-nowrap font-semibold tabular-nums" aria-label={`High ${high}, low ${low}`}>{high}<span className="font-normal opacity-75">/{low}</span></span>
  </div>
}

export function useWeekendForecast(start, locations, enabled, monday = false, refreshId = 0) {
  const [result, setResult] = useState(null)
  const dates = useMemo(() => forecastDates(start, monday), [start, monday])
  const scope = [refreshId, start, ...locations.map(location => location.id)].join(':')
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
        <ForecastDay day={site.days[index]} />
      </td>)}
    </tr>
  }

  return <div className="space-y-2">
    <p className="text-sm">Latest forecast update {updated
      ? <time dateTime={updated.toISOString()} className="font-semibold">{updated.toLocaleString()}</time>
      : 'unavailable'} · National Weather Service · High / low (°F)</p>
    {!monday && !sites.some(site => site.days.some(day => day.high != null)) && !historical && <p role="status" className="text-sm">
      No temperatures are available for this weekend. Add a screenshot or planning notes below.
    </p>}
    {historical
      ? <div className="report-table-scroll rounded-md border border-slate-200 dark:border-tm-dark-border" tabIndex={0} role="region" aria-label={monday ? 'Saved five-day forecast' : 'Saved weekend forecast'}>
        <table className={monday ? 'report-table min-w-[38rem] text-left' : 'report-table min-w-[26.5rem] text-left'}>
          <colgroup>{columns.map(column => <col key={column.key} style={{ width: column.width }} />)}</colgroup>
          <thead><tr>{columns.map(column => <th key={column.key} scope="col">{column.label}</th>)}</tr></thead>
          <tbody>{sites.map(siteRow)}</tbody>
        </table>
      </div>
      : <InteractiveReportTable id={monday ? 'monday-five-day-forecast' : 'friday-weekend-forecast-cards'} label={monday ? '5-Day Forecast' : 'Weekend Forecast'} columns={columns}
        rows={sites} renderRow={siteRow} />}
  </div>
}
