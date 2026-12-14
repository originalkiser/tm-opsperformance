import { shiftDate } from './budgetRevenue.js'
import { DEFAULT_TIMEZONE, getEffectiveSchedule } from './operatingHours.js'

// Nearest practical reporting stations. Only station identifiers and dates go to IEM.
export const stations = {
  1508:'HQZ',1511:'TKI',1512:'IFP',1515:'ABQ',1516:'ADS',1517:'HQZ',1518:'GWO',
  1519:'GLH',1520:'RNV',1521:'BPT',1522:'BPT',1524:'BMT',1525:'LFT',1526:'ESF',
  1527:'LFT',1528:'PIE',1529:'PIE',1530:'PMU',1531:'CGI',1532:'CGI',
}
// Secondary observations are used only for missing fields in the same local hour.
export const backupStations = {
  HQZ:'DAL', TKI:'ADS', IFP:'EED', ABQ:'AEG', ADS:'DAL', GWO:'RNV', GLH:'RNV',
  RNV:'GLH', BPT:'BMT', BMT:'BPT', LFT:'ARA', ESF:'AEX', PIE:'TPA', PMU:'UOX', CGI:'SIK',
}
export const cutoff = 10
const comparisonWeeks = 4
const number = v => v != null && String(v).trim() && Number.isFinite(+v) ? +v : null
const round = n => Math.round(n * 100) / 100
const minute = s => Number(s.slice(0,2))*60 + Number(s.slice(3,5))

// METAR sky layers are cumulative. Use the lower bound in eighths for each category.
// https://www.weather.gov/lzk/metar.htm
const skyEighths = new Map(Object.entries({CLR:0, SKC:0, FEW:1, SCT:3, BKN:5, OVC:8}))

export function parseObservations(csv) {
  const [header, ...lines] = csv.trim().split(/\r?\n/)
  if (!/^station,valid,p01i,skyc1,skyc2,skyc3(,skyc4)?,wxcodes$/.test(header)) throw Error('Weather archive unavailable')
  const width=header.split(',').length
  const byStation = new Map()
  for (const line of lines) {
    const cells=line.split(',')
    if (cells.length!==width) continue
    const [station,stamp,rain] = cells
    const codes=cells.at(-1)
    const time = Date.parse(stamp?.replace(' ','T') + ':00Z')
    if (!Number.isFinite(time) || codes == null) continue
    if (!byStation.has(station)) byStation.set(station, [])
    const inches = number(rain)
    const hasRain = rain === 'T' || (inches != null && inches >= 0)
    const eighths = Math.max(...cells.slice(3,-1).map(code=>skyEighths.get(code) ?? -1))
    const hasSky = eighths>=0
    const wet = inches > 0.01
    const storm = /TS|TORNADO|\+FC/.test(codes)
    const skyPct = hasSky ? eighths*12.5 : null
    byStation.get(station).push({ time, wet, storm, skyPct,
      hasRain, hasSky, known: hasRain && hasSky })
  }
  return byStation
}

export async function loadObservations(sites, range, signal, previous) {
  const primary = [...new Set(sites.map(s => stations[s.code]).filter(Boolean))]
  const backup = [...new Set(primary.map(id => backupStations[id]).filter(Boolean))]
  const all = [...new Set([...primary,...backup])]
  const observations = new Map()
  const errors = new Map()
  let stopped = false
  async function collect(ids) {
    const pending = ids.filter(id=>!observations.has(id))
    if (!pending.length || stopped) return
    signal?.throwIfAborted()
    try {
      const timeout = AbortSignal.timeout(45000)
      const batch = await fetchStations(pending,range,signal ? AbortSignal.any([signal,timeout]) : timeout)
      for (const id of pending) {
        errors.delete(id)
        if (batch.has(id)) observations.set(id,batch.get(id))
      }
    } catch (error) {
      signal?.throwIfAborted()
      const reason = error.status ? 'HTTP '+error.status : error.name==='TimeoutError' ? 'timeout' :
        error instanceof TypeError ? 'network error' : 'unexpected archive response'
      for (const id of pending) errors.set(id,reason)
      stopped = [401,403,429].includes(error.status) || error.retryAfter
    }
  }
  // One archive request normally covers both sources. Only retry missing IDs.
  await collect(all)
  await collect(primary)
  await collect(backup)
  const missing = all.filter(id=>!observations.has(id))
  const failed = missing.filter(id=>errors.has(id))
  const empty = missing.filter(id=>!errors.has(id))
  const retained = []
  if (previous?.start===range.start && previous.end===range.end) {
    for (const id of missing) {
      if (!previous.observations.has(id)) continue
      observations.set(id,previous.observations.get(id))
      retained.push(id)
    }
  }
  return { observations, failed, empty, retained, errors }
}

async function fetchStations(ids, range, signal) {
  const params = new URLSearchParams()
  for (const station of ids) params.append('station',station)
  if (!params.has('station')) return new Map()
  for (const key of ['p01i','skyc1','skyc2','skyc3','skyc4','wxcodes']) params.append('data',key)
  params.set('sts',range.start+'T00:00Z')
  params.set('ets',shiftDate(range.end,2)+'T00:00Z')
  params.set('tz','Etc/UTC')
  params.set('format','onlycomma')
  params.set('report_type','3')
  const response = await fetch('https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py?'+params,
    { signal, credentials:'omit', referrerPolicy:'no-referrer', redirect:'error' })
  if (!response.ok) throw Object.assign(Error('Weather archive unavailable'), {
    status:response.status, retryAfter:response.headers?.has('Retry-After'),
  })
  return parseObservations(await response.text())
}

// Convert instants once, then intersect and merge intervals in site-local wall time.
function calendar(site, observations, now, backup, grid) {
  const fmt = new Intl.DateTimeFormat('sv-SE', { timeZone:site.timezone || DEFAULT_TIMEZONE,
    year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23' })
  const local = t => {
    const p=Object.fromEntries(fmt.formatToParts(t).map(part=>[part.type,part.value]))
    return p.year+'-'+p.month+'-'+p.day+' '+p.hour+':'+p.minute
  }
  const events = (site.events || []).map(([start,end]) => [local(Date.parse(start)),local(end ? Date.parse(end) : now)])
  const hours = getEffectiveSchedule(site.hours, site)
  const hourlyRain=new Map()
  if (grid) for (const [time,readings] of grid) {
    const mm=readings?.[site.code]
    if (Number.isFinite(mm) && mm>=0) hourlyRain.set(local(time),mm)
  }
  const byDate = new Map()
  for (const [source, list] of [[0, observations], [1, backup]]) for (const obs of list) {
    const stamp = local(obs.time), date = stamp.slice(0,10)
    if (!byDate.has(date)) byDate.set(date,[])
    byDate.get(date).push({ ...obs, source, at:minute(stamp.slice(11)) })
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
    const slots = new Map()
    for (const obs of byDate.get(date)||[]) {
      if (obs.at<open || obs.at>=close) continue
      const slot = Math.floor((obs.at-open)/60)
      if (!slots.has(slot)) slots.set(slot,[[],[]])
      slots.get(slot)[obs.source].push(obs)
    }
    const expectedHours = Math.max(0,Math.ceil((close-open)/60))
    let noaaHours=0, stationHours=0, coveredHours=0, backupHours=0, rain=0, storm=0, cloud=0
    let skyMinutes=0, weightedCover=0
    const gaps=[]
    for (let i=0;i<expectedHours;i++) {
      const [main, spare] = slots.get(i) || [[],[]]
      const primaryRain = main.some(o=>o.hasRain ?? o.known)
      const primarySky = main.some(o=>o.hasSky ?? o.known)
      const useRain = !primaryRain && spare.some(o=>o.hasRain ?? o.known)
      const useSky = !primarySky && spare.some(o=>o.hasSky ?? o.known)
      const at=open+i*60
      const clock=String(Math.floor(at/60)).padStart(2,'0')+':'+String(at%60).padStart(2,'0')
      const mm=at%60===0 && at+60<=close ? hourlyRain.get(date+' '+clock) : undefined
      if (mm!=null) {
        noaaHours++
        if (mm>0.254) rain++
      } else {
        if (primaryRain || useRain) stationHours++
        if (main.some(o=>o.wet) || (useRain && spare.some(o=>o.wet))) rain++
      }
      // One weight per local slot, even with multiple observations or a partial last hour.
      const sky=(useSky ? spare : main).filter(o=>o.skyPct!=null)
      if (sky.length) {
        const duration=Math.min(60,close-open-i*60)
        skyMinutes+=duration
        weightedCover+=duration*sky.reduce((sum,o)=>sum+o.skyPct,0)/sky.length
        if (sky.some(o=>o.skyPct===100)) cloud++
      }
      if (main.some(o=>o.storm) || ((useRain || useSky) && spare.some(o=>o.storm))) storm++
      if ((mm!=null || primaryRain || useRain) && (primarySky || useSky)) {
        coveredHours++
        if ((mm==null && useRain) || useSky || (useRain && spare.some(o=>o.storm))) backupHours++
      } else {
        gaps.push(clock)
      }
    }
    const complete = expectedHours>0 && coveredHours===expectedHours
    const cloudPct = skyMinutes>0 && skyMinutes===close-open ? weightedCover/skyMinutes : null
    const weather = rain>0 || storm>0 || (cloudPct!=null && cloudPct>=90) ? true : complete ? false : null
    const [retail,club,total,washes,sales] = (site.sales?.[date] || Array(5).fill(null)).map(number)
    return { date, minutes, noaaHours, stationHours, weather, cloudPct, complete, coveredHours, expectedHours, backupHours,
      backupStation:backupStations[stations[site.code]], missingHours:gaps.join(', ') || (expectedHours ? null : 'Check schedule'),
      coveragePct:expectedHours ? 100*coveredHours/expectedHours : null, rain, storm, cloud, retail, club, total, washes, sales,
      plan:number(site.plans?.[date]) }
  }}
}

export function impactRows(site,range,observations=[],now=Date.now(),backup=[],grid=null) {
  const cal = calendar(site,observations,now,backup,grid)
  const days = new Map(), rows = []
  for (let date=shiftDate(range.start,-7*comparisonWeeks); date<=range.end && date<cal.today; date=shiftDate(date,1)) {
    const day = cal.day(date)
    days.set(date,day)
    if (date<range.start) continue
    // Fixed local weekdays. Never replace an excluded date with a more distant week.
    const comparisons = Array.from({length:comparisonWeeks},(_,i)=>days.get(shiftDate(date,-7*(i+1))))
    const baseline = comparisons.filter(d=>d.retail!=null && !d.minutes)
    const excluded = comparisons.find(d=>d.minutes>0)
    const useThree = baseline.length===comparisonWeeks-1 && !!excluded
    const usable = baseline.length===comparisonWeeks || useThree
    const basis = useThree ? '3 days · downtime '+excluded.date :
      usable ? 'Same day · 4 weeks' : baseline.length+' of 4 available'
    const average = key => usable && baseline.every(d=>d[key]!=null)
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
      event, qualifies, expected, drop, sample:baseline.length, basis,
      status:day.retail==null ? 'Sales missing' : expected==null ? 'Insufficient history' : expected<=0 ? 'No baseline' :
        !event ? day.weather==null ? 'Weather missing' : 'No event' : qualifies ? 'Estimated' : 'Below '+cutoff+'%',
      // Isolate the effect of raising the cutoff without changing the baseline.
      excludedByCutoff:event && !qualifies && drop!=null && drop>=5-1e-9 ? round(expected-day.retail) : null,
      loss:gap('retail'), clubGap:gap('club'), washGap:gap('washes'), saleGap:gap('sales') })
  }
  return rows
}
