import { shiftDate } from '../utils/budgetRevenue.js'
import { DEFAULT_TIMEZONE, getEffectiveSchedule, scheduleOn } from '../utils/operatingHours.js'

export const weatherOrigin = 'https://api.weather.gov'
const cache = new Map()

function getWeather(path, ttl = 15 * 60_000, force = false) {
  const now = Date.now()
  const current = cache.get(path)
  if (!force && current?.until > now) return current.result

  const result = fetch(weatherOrigin + path, {
    credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(9000),
    headers: { Accept: 'application/geo+json' },
  }).then(response => {
    if (!response.ok) throw new Error('National Weather Service request failed')
    return response.json()
  }).catch(error => {
    if (cache.get(path)?.result === result) cache.delete(path)
    throw error
  })
  cache.set(path, { result, until: now + ttl })
  return result
}

export function forecastDates(start, monday = false) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start || '') ||
      new Date(start + 'T12:00:00Z').getUTCDay() !== (monday ? 1 : 5)) return []
  return Array.from({ length: monday ? 5 : 3 }, (_, index) => shiftDate(start, index))
}

export function summarizeForecast({ hourly, alerts, dates, location, settings, detail = false, huddle = false }) {
  const format = new Intl.DateTimeFormat('sv-SE', {
    timeZone: location.timezone || DEFAULT_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  })
  const local = value => {
    const date = new Date(value || NaN)
    return Number.isFinite(date.getTime()) ? format.format(date) : ''
  }
  const schedule = getEffectiveSchedule(settings, location)
  const periods = (hourly?.properties?.periods || []).map(period => ({
    ...period, local: local(period.startTime),
  }))

  return dates.map(date => {
    const hours = periods.filter(period => period.local.slice(0, 10) === date)
    const window = scheduleOn(schedule, date)
    const open = hours.filter(period => {
      const time = period.local.slice(11, 16)
      return time >= window.open && time < window.close
    })
    const temperatures = hours.filter(period => period.temperatureUnit === 'F')
      .map(period => period.temperature).filter(Number.isFinite)
    const rain = open.map(period => period.probabilityOfPrecipitation?.value).filter(Number.isFinite)
    const conditions = [...new Set((open.length ? open : hours)
      .map(period => period.shortForecast?.slice(0, 120)).filter(Boolean))].slice(0, 4)
    const activeAlerts = alerts ? [...new Set((alerts.features || []).filter(({ properties: warning }) => {
      const start = local(warning.onset || warning.effective).slice(0, 10)
      const end = local(warning.ends || warning.expires).slice(0, 10)
      return start && end && start <= date && date <= end
    }).map(({ properties: warning }) => warning.event?.slice(0, 100)).filter(Boolean))].slice(0, 8) : null

    return { date, ...(detail ? { hours: open.map(p=>({time:p.local.slice(11,16),rain:p.probabilityOfPrecipitation?.value??null,
      ...(huddle ? {temperature:p.temperatureUnit==='F' ? p.temperature : null,sky:p.shortForecast} : {})})) } : {}), high: temperatures.length ? Math.max(...temperatures) : null,
      low: temperatures.length ? Math.min(...temperatures) : null,
      rain: rain.length ? Math.max(...rain) : null, conditions, alerts: activeAlerts }
  })
}

export async function fetchSiteForecast(location, point, dates, settings, detail = false, huddle = false) {
  const coords = point.join(',')
  const [hourly, alerts] = await Promise.allSettled([
    getWeather('/points/' + coords, 24 * 60 * 60_000).then(({ properties }) => {
      const link = new URL(properties.forecastHourly)
      if (link.origin !== weatherOrigin || !/^\/gridpoints\/[A-Z]{3}\/\d+,\d+\/forecast\/hourly$/.test(link.pathname)) {
        throw new Error('Unexpected forecast grid')
      }
      return getWeather(link.pathname, undefined, detail)
    }),
    getWeather('/alerts/active?point=' + coords, 5 * 60_000),
  ])
  const forecast = hourly.status === 'fulfilled' ? hourly.value : null
  return {
    locationId: location.id, name: location.name,
    updated: forecast?.properties?.updateTime || forecast?.properties?.updated || null,
    days: summarizeForecast({ hourly: forecast, alerts: alerts.status === 'fulfilled' ? alerts.value : null,
      dates, location, settings, detail, huddle }),
  }
}
