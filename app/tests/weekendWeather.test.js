import assert from 'node:assert/strict'
import test from 'node:test'
import { fetchSiteForecast, forecastDates, summarizeForecast } from '../src/leadership/weekendWeather.js'
import { weatherCoordinates } from '../src/leadership/weatherCoordinates.js'

test('matches the 20 active location codes and anchors a weekend across a month boundary', () => {
  assert.equal(Object.keys(weatherCoordinates).length, 20)
  assert.equal(weatherCoordinates['1509'], undefined)
  assert.deepEqual(forecastDates('2026-07-31'), ['2026-07-31', '2026-08-01', '2026-08-02'])
  assert.deepEqual(forecastDates('2026-08-01'), [])
})

test('uses site-local dates and configured hours for precipitation without treating missing data as zero', () => {
  const hourly = { properties: { periods: [
    ['2026-07-31T02:00Z', 49, 0],
    ['2026-07-31T11:00Z', 53, 90],
    ['2026-07-31T14:00Z', 64, 0],
    ['2026-07-31T17:00Z', 71, 35],
    ['2026-08-02T14:00Z', 68, null],
  ].map(([startTime, temperature, value]) => ({
    startTime, temperature, temperatureUnit: 'F', probabilityOfPrecipitation: { value }, shortForecast: 'Rain',
  })) } }
  const alerts = { features: [{ properties: {
    onset: '2026-08-01T01:00Z', expires: '2026-08-01T03:00Z', event: 'Severe Thunderstorm Warning',
  } }] }
  const result = summarizeForecast({ hourly, alerts, dates: forecastDates('2026-07-31'),
    location: { timezone: 'America/Chicago', operating_hours_override: {
      winter: { monSat: { open: '08:00', close: '13:00' }, sun: { open: '08:00', close: '18:00' } },
    } }, settings: { active: 'winter' } })
  assert.deepEqual(result[0], { date: '2026-07-31', high: 71, low: 53, rain: 35,
    conditions: ['Rain'], alerts: ['Severe Thunderstorm Warning'] })
  assert.equal(result[1].high, null)
  assert.deepEqual(result[1].alerts, [])
  assert.equal(result[2].rain, null)
})

test('caches overlapping provider requests and preserves alert failure separately from a valid forecast', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push(url)
    assert.equal(options.credentials, 'omit')
    assert.equal(options.redirect, 'error')
    if (url.includes('/alerts/')) return { ok: false }
    const properties = url.includes('/points/')
      ? { forecastHourly: 'https://api.weather.gov/gridpoints/TST/12,34/forecast/hourly' }
      : { periods: [{ startTime: '2026-07-31T18:00Z', temperature: 78, temperatureUnit: 'F' }] }
    return { ok: true, json: async () => ({ properties }) }
  })
  const load = () => fetchSiteForecast({ id: 'id', name: 'Site', timezone: 'America/Chicago' },
    [40, -100], forecastDates('2026-07-31'))
  const [a, b] = await Promise.all([load(), load()])
  assert.deepEqual(a, b)
  assert.equal(a.days[0].high, 78)
  assert.equal(a.days[0].alerts, null)
  assert.equal(calls.length, 3)
})

test('Monday through Friday crosses a year boundary', () => {
  assert.deepEqual(forecastDates('2026-12-28', true),
    ['2026-12-28','2026-12-29','2026-12-30','2026-12-31','2027-01-01'])
})
