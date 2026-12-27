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
const number = v => v != null && String(v).trim() && Number.isFinite(+v) ? +v : null
// METAR sky layers are cumulative. Use the lower bound in eighths for each category.
// https://www.weather.gov/lzk/metar.htm
const skyEighths = new Map(Object.entries({CLR:0, SKC:0, FEW:1, SCT:3, BKN:5, OVC:8}))

export function parseObservations(csv) {
  const [header, ...lines] = csv.trim().split(/\r?\n/)
  if (!/^station,valid,p01i,skyc1,skyc2,skyc3(,skyc4)?,wxcodes(,tmpf)?$/.test(header)) throw Error('Weather archive unavailable')
  const width=header.split(',').length
  const byStation = new Map()
  for (const line of lines) {
    const cells=line.split(',')
    if (cells.length!==width) continue
    const [station,stamp,rain] = cells
    const temp=header.endsWith(',tmpf')
    const codes=cells.at(temp ? -2 : -1)
    const time = Date.parse(stamp?.replace(' ','T') + ':00Z')
    if (!Number.isFinite(time) || codes == null) continue
    if (!byStation.has(station)) byStation.set(station, [])
    const inches = number(rain)
    const hasRain = rain === 'T' || (inches != null && inches >= 0)
    const eighths = Math.max(...cells.slice(3,temp ? -2 : -1).map(code=>skyEighths.get(code) ?? -1))
    const hasSky = eighths>=0
    const wet = inches > 0.01
    const storm = /TS|TORNADO|\+FC/.test(codes)
    const skyPct = hasSky ? eighths*12.5 : null
    byStation.get(station).push({ time, wet, storm, skyPct, ...(temp ? { temperature:number(cells.at(-1)) } : {}),
      hasRain, hasSky, known: hasRain && hasSky })
  }
  return byStation
}

export async function fetchArchive(ids, start, until, signal, temperature = false) {
  const params = new URLSearchParams()
  for (const station of ids) params.append('station',station)
  if (!params.has('station')) return new Map()
  for (const key of ['p01i','skyc1','skyc2','skyc3','skyc4','wxcodes']) params.append('data',key)
  if (temperature) params.append('data','tmpf')
  params.set('sts',start+'T00:00Z')
  params.set('ets',until+'T00:00Z')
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

export const ids=[...new Set([...Object.values(stations),...Object.values(backupStations)])]
const hour=3600000, day=24*hour
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const date=t=>new Date(t).toISOString().slice(0,10)
const stop=e=>[401,403,429].includes(e.status)||e.retryAfter

// AWC returns UTC epoch seconds. Reject mismatched stations and out-of-window reports.
export function aviation(rows,allowed,start) {
  const result=new Map()
  for (const row of rows) {
    const id=row?.icaoId?.slice(1), time=Number(row?.obsTime)*1000
    if (!allowed.includes(id)||row.icaoId!=='K'+id||!(time>=start && time<start+day)) continue
    const layers=[row.cover,...(row.clouds||[]).map(c=>c.cover)]
    const sky=Math.max(...layers.map(c=>skyEighths.get(c)??-1))
    const storm=/TS|TORNADO|\+FC/.test(row.wxString||'')
    if (sky<0 && !storm) continue
    if (!result.has(id)) result.set(id,[])
    result.get(id).push({time,skyPct:sky<0?null:sky*12.5,hasSky:sky>=0,storm,
      aviationSky:sky>=0,aviationStorm:storm,wet:false,hasRain:false,known:false})
  }
  return result
}

// Preserve valid fields across retries. Never count two sources for one sky observation.
export function combine(saved,primary,secondary,start) {
  const output={}
  for (const id of ids) {
    const values=new Map()
    for (const o of [...(saved[id]||[]),...(primary.get(id)||[]),...(secondary.get(id)||[])]) {
      if (!(o.time>=start && o.time<start+day)) continue
      const old=values.get(o.time)
      if (!old) { values.set(o.time,o); continue }
      const sky=o.hasSky && (!old.hasSky || !o.aviationSky) ? o : old
      const rain=o.hasRain ? o : old
      values.set(o.time,{time:o.time,skyPct:sky.skyPct,hasSky:sky.hasSky,wet:rain.wet,
        hasRain:rain.hasRain,known:rain.hasRain && sky.hasSky,storm:old.storm||o.storm,
        aviationSky:!!sky.aviationSky,aviationStorm:!!(old.aviationStorm||o.aviationStorm)})
    }
    const rows=[...values.values()].filter(o=>o.hasRain||o.hasSky||o.storm)
    const primarySky=new Set(rows.filter(o=>o.hasSky&&!o.aviationSky).map(o=>Math.floor(o.time/hour)))
    const usable=rows.filter(o=>!o.aviationSky || !primarySky.has(Math.floor(o.time/hour)) || o.storm)
      .map(o=>o.aviationSky && primarySky.has(Math.floor(o.time/hour))?{...o,skyPct:null,hasSky:false,known:false}:o)
    if (usable.length) output[id]=usable.sort((a,b)=>a.time-b.time)
  }
  return output
}

export async function stationDay(start,saved={},now=Date.now()) {
  const primary=new Map(), secondary=new Map()
  // Start both providers independently so one slow archive cannot block the other.
  async function iem(){
    for (let attempt=0;attempt<2;attempt++) {
      try {
        const pending=ids.filter(id=>!primary.has(id))
        const rows=await fetchArchive(pending,date(start),date(start+day),AbortSignal.timeout(35000))
        for (const id of pending) if (rows.has(id)) primary.set(id,rows.get(id))
        if (primary.size===ids.length) break
      } catch(e) { if (stop(e)) break }
      if (!attempt) await pause(1000+Math.random()*500)
    }
  }
  async function awc(){
    if (now-start>30*day) return
    for (let i=0;i<ids.length;i+=6) {
      const group=ids.slice(i,i+6)
      const params=new URLSearchParams({ids:group.map(id=>'K'+id).join(','),format:'json',
        date:new Date(Math.min(now,start+day-1000)).toISOString().slice(0,19)+'Z',hours:'24'})
      try {
        const response=await fetch('https://aviationweather.gov/api/data/metar?'+params,
          {headers:{'User-Agent':'TM-Ops-Weather/1.0 (ops.tmcw.app)'},redirect:'error',signal:AbortSignal.timeout(12000)})
        if ([401,403,429].includes(response.status)||response.headers.has('Retry-After')) break
        if (response.status===200) for (const [id,list] of aviation(await response.json(),group,start)) secondary.set(id,list)
      } catch { /* Other station groups can still be available. */ }
      if (i+6<ids.length) await pause(1600)
    }
  }
  await Promise.all([iem(),awc()])
  return combine(saved,primary,secondary,start)
}
