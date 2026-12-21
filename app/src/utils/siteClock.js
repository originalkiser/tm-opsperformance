import { DEFAULT_TIMEZONE } from './operatingHours.js'

const clocks=new Map()
export function siteStamp(value, zone) {
  if (!value) return ''
  const timeZone=zone || DEFAULT_TIMEZONE
  if (!clocks.has(timeZone)) clocks.set(timeZone,new Intl.DateTimeFormat('sv-SE',{
    timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23',
  }))
  return clocks.get(timeZone).format(new Date(value)).replace(' ','T')
}

// Match the wall clock on either side of a daylight-saving change. Never
// silently shift a spring gap or choose one of two repeated fall minutes.
export function siteInstant(input, zone, original=null) {
  if (original && input===siteStamp(original,zone)) return original
  if (!zone) throw Error('Set the location time zone before entering downtime.')
  const target=Date.parse(input+':00Z')
  if (!Number.isFinite(target)) throw Error('Enter a valid local date and time.')
  const matches=new Set()
  for (const probe of [target-86400000,target+86400000]) {
    const offset=Date.parse(siteStamp(probe,zone)+':00Z')-probe
    const candidate=new Date(target-offset).toISOString()
    if (siteStamp(candidate,zone)===input) matches.add(candidate)
  }
  if (matches.size!==1) throw Error('That time is skipped or repeated during the clock change. Choose a unique site-local time.')
  return [...matches][0]
}

export function siteInRange(row, locations, range) {
  const date=siteStamp(row.started_at,locations.find(l=>l.id===row.location_id)?.timezone).slice(0,10)
  return date>=range.start && date<=range.end
}
