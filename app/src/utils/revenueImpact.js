import { shiftDate } from './budgetRevenue.js'
import { DEFAULT_TIMEZONE, getEffectiveSchedule } from './operatingHours.js'

// Nearest practical reporting stations. Only station identifiers and dates go to IEM.
export const stations = {
  1508:'HQZ',1511:'TKI',1512:'IFP',1515:'ABQ',1516:'ADS',1517:'HQZ',1518:'GWO',
  1519:'GLH',1520:'RNV',1521:'BPT',1522:'BPT',1524:'BMT',1525:'LFT',1526:'ESF',
  1527:'LFT',1528:'PIE',1529:'PIE',1530:'PMU',1531:'CGI',1532:'CGI',
}
export const cutoff = 5
const number = v => v != null && String(v).trim() && Number.isFinite(+v) ? +v : null
const round = n => Math.round(n * 100) / 100
const minute = s => Number(s.slice(0,2))*60 + Number(s.slice(3,5))

export function parseObservations(csv) {
  const [header, ...lines] = csv.trim().split(/\r?\n/)
  if (header !== 'station,valid,p01i,skyc1,skyc2,skyc3,wxcodes') throw Error('Weather archive unavailable')
  const byStation = new Map()
  for (const line of lines) {
    const [station,stamp,rain,a,b,c,codes] = line.split(',')
    const time = Date.parse(stamp?.replace(' ','T') + ':00Z')
    if (!Number.isFinite(time) || !codes) continue
    if (!byStation.has(station)) byStation.set(station, [])
    const wet = number(rain) > 0.01
    const storm = /TS|TORNADO|\+FC/.test(codes)
    const cloud = [a,b,c].includes('OVC')
    byStation.get(station).push({ time, wet, storm, cloud,
      known: (number(rain) != null || rain === 'T') && a !== 'M' })
  }
  return byStation
}

export async function loadObservations(sites, range, signal) {
  const params = new URLSearchParams()
  for (const station of new Set(sites.map(s => stations[s.code]).filter(Boolean))) params.append('station',station)
  if (!params.has('station')) return new Map()
  for (const key of ['p01i','skyc1','skyc2','skyc3','wxcodes']) params.append('data',key)
  params.set('sts',shiftDate(range.start,-56)+'T00:00Z')
  params.set('ets',shiftDate(range.end,2)+'T00:00Z')
  params.set('tz','Etc/UTC')
  params.set('format','onlycomma')
  params.set('report_type','3')
  const response = await fetch('https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?'+params,
    { signal, credentials:'omit', referrerPolicy:'no-referrer', redirect:'error' })
  if (!response.ok) throw Error('Weather archive unavailable')
  return parseObservations(await response.text())
}

// Convert instants once, then intersect and merge intervals in site-local wall time.
function calendar(site, observations, now) {
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone:site.timezone || DEFAULT_TIMEZONE,
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23' })
  const local = t => {
    const p=Object.fromEntries(fmt.formatToParts(t).map(part=>[part.type,part.value]))
    return p.year+'-'+p.month+'-'+p.day+' '+p.hour+':'+p.minute
  }
  const events = (site.events || []).map(([start,end]) => [local(Date.parse(start)),local(end ? Date.parse(end) : now)])
  const hours = getEffectiveSchedule(site.hours, site)
  const byDate = new Map()
  for (const obs of observations) {
    const stamp = local(obs.time), date = stamp.slice(0,10)
    if (!byDate.has(date)) byDate.set(date,[])
    byDate.get(date).push({ ...obs, at:minute(stamp.slice(11)) })
  }
  return { today:local(now).slice(0,10), day(date) {
    const window = new Date(date+'T12:00Z').getUTCDay() === 0 ? hours.sun : hours.monSat
    const open = minute(window.open), close = minute(window.close)
    const intervals = events.filter(([a,b]) => a.slice(0,10)<=date && b.slice(0,10)>=date)
      .map(([a,b]) => [a.slice(0,10)<date ? open : Math.max(open,minute(a.slice(11))),
        b.slice(0,10)>date ? close : Math.min(close,minute(b.slice(11)))])
      .sort((a,b)=>a[0]-b[0])
    let minutes = 0, cursor = open
    for (const [a,b] of intervals) {
      minutes += Math.max(0,b-Math.max(cursor,a))
      cursor = Math.max(b,cursor)
    }
    const records = (byDate.get(date)||[]).filter(o => o.at>=open && o.at<close)
    const count = key => new Set(records.filter(o=>o[key]).map(o=>Math.floor(o.at/60))).size
    const rain=count('wet'), storm=count('storm'), cloud=count('cloud')
    const complete = count('known') >= Math.ceil((close-open)/60) && close>open
    const weather = rain+storm+cloud>0 ? true : complete ? false : null
    const [retail,club,total,washes,sales] = (site.sales?.[date] || Array(5).fill(null)).map(number)
    return { date, minutes, weather, complete, rain, storm, cloud, retail, club, total, washes, sales,
      plan:number(site.plans?.[date]) }
  }}
}

export function impactRows(site,range,observations=[],now=Date.now()) {
  const cal = calendar(site,observations,now)
  const days = new Map(), rows = []
  for (let date=shiftDate(range.start,-56); date<=range.end && date<cal.today; date=shiftDate(date,1)) {
    const day = cal.day(date)
    days.set(date,day)
    if (date<range.start) continue
    const eligible = Array.from({length:8},(_,i)=>days.get(shiftDate(date,-7*(i+1))))
      .filter(d=>d.retail!=null && !d.minutes)
    const clean = eligible.filter(d=>d.weather===false)
    const baseline = clean.length>=4 ? clean : eligible
    const average = key => baseline.length>=4 && baseline.every(d=>d[key]!=null)
      ? baseline.reduce((sum,d)=>sum+d[key],0)/baseline.length : null
    const expected = average('retail')
    const drop = expected>0 && day.retail!=null ? 100*(expected-day.retail)/expected : null
    const event = day.minutes>0 || day.weather===true
    const qualifies = event && drop!=null && drop>=cutoff-1e-9
    const gap = key => {
      const avg=average(key)
      return drop==null || day[key]==null || avg==null || (!event && day.weather==null) ? null :
        qualifies ? round(Math.max(0,avg-day[key])) : 0
    }
    rows.push({ ...day, id:site.id, name:site.name, market:site.market, station:stations[site.code],
      cause:day.minutes ? day.weather ? 'Both' : 'Downtime' : day.weather ? 'Weather' : day.weather==null ? 'Weather unknown' : 'Neither',
      event, qualifies, expected, drop, sample:baseline.length, fallback:clean.length<4,
      status:day.retail==null ? 'Sales missing' : expected==null ? 'Need 4 days' : expected<=0 ? 'No baseline' :
        !event ? day.weather==null ? 'Weather missing' : 'No event' : qualifies ? 'Estimated' : 'Below 5%',
      loss:gap('retail'), clubGap:gap('club'), washGap:gap('washes'), saleGap:gap('sales') })
  }
  return rows
}
