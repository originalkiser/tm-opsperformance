import { historicalWeather } from '../utils/weatherHistory'
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../lib/supabase'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { buildPosPerformance, readPosTargets } from '../utils/posPerformance'
import { backupStations, impactRows, stations } from '../utils/revenueImpact'
import { bloomFormat, bloomValues, bloomWeek, metrics, weatherGaps } from '../utils/bloomGrowth'
import { fmtDateRange } from './DateSelector'
import { InteractiveReportTable } from './ReportTableLayout'

const control = 'rounded-md border border-slate-300 bg-white px-3 py-2 font-semibold disabled:opacity-40 dark:bg-tm-dark-card dark:border-tm-dark-border'
const byId = rows => new Map(rows.map(row => [row.location_id, row]))

function useWeeklySources(group, range, revision) {
  const [state, setState] = useState({})
  const key = JSON.stringify([group.map(l => l.id), range, revision])
  useEffect(() => {
    if (!group.length) return
    const controller = new AbortController()
    const { signal } = controller
    const params = { p_sites: group.map(l => l.id), p_end: range.end }
    const rpc = async (name, args) => {
      const { data, error } = await supabase.rpc(name, args).abortSignal(signal)
      if (error || !data) throw new Error(name)
      return data
    }
    const requests = {
      goals: async () => {
        const targets = await readPosTargets(supabase, group, range.start, range.end)
        const { rows } = buildPosPerformance(group, [], targets, range.start, range.end)
        return new Map(rows.map(row => [row.location.id, row]))
      },
      labor: () => rpc('meeting_labor_hours', params),
      google: async () => byId(await rpc('bloom_google_week', params)),
      impact: async () => {
        const permitted = await rpc('revenue_impact', { p_start: range.start, p_end: range.end })
        const sites = permitted.filter(s => params.p_sites.includes(s.id))
        const now = Date.now()
        const results = observations => new Map(sites.map(s => [s.id, impactRows(s, range, observations.get(stations[s.code]),
          now, observations.get(backupStations[stations[s.code]]))]))
        const downtime = results(new Map())
        if (!signal.aborted) setState(old => ({ ...old, impact: downtime, checkingWeather:true }))
        const weather = await historicalWeather(supabase,sites,range,signal,null,observations=>{
          if (!signal.aborted) setState(old=>({...old,impact:results(observations)}))
        }).catch(() => null)
        if (!signal.aborted) setState(old => ({ ...old, checkingWeather:false }))
        return weather ? results(weather.observations) : downtime
      },
    }
    setState({ key })
    for (const [name, load] of Object.entries(requests)) {
      load().catch(() => null).then(value => {
        if (!signal.aborted) setState(old => ({ ...old, [name]: value }))
      })
    }
    return () => controller.abort()
  }, [group, range, key])
  return state.key === key ? state : {}
}

export function BloomNumbers({ values, detail, siteName, loading }) {
  const [compact, setCompact] = useState(() => window.matchMedia('(max-width: 640px)').matches)
  useEffect(() => {
    const query = window.matchMedia('(max-width: 640px)')
    const resize = () => setCompact(query.matches)
    query.addEventListener('change', resize)
    return () => query.removeEventListener('change', resize)
  }, [])
  const columns = [
    { key:'metric', label:'Metric', type:'text', width:compact ? 175 : 245, value:r => r.metric, reportKey:true },
    ...(compact ? [] : [{ key:'goal', label:'Goal', type:'number', width:125, value:r => r.min }]),
    { key:'market', label:'Market', type:'number', width:compact ? 98 : 150, value:r => r.market },
    ...(detail ? [{ key:'site', label:siteName, type:'number', width:compact ? 120 : 170, value:r => r.site }] : []),
  ]
  const rows = metrics.map(([id,metric,goal,min,type,max]) => ({
    id, metric, goal, min, type, max, market:values[id], site:detail?.[id],
  }))
  function cell(row, key) {
    const value = row[key]
    const color = !Number.isFinite(value) ? '' : value >= row.min && (row.max == null || value <= row.max)
      ? 'bg-emerald-100 text-emerald-950' : 'bg-rose-100 text-rose-950'
    return <td key={key} className="p-1 text-right tabular-nums">
      <span className={'block rounded px-3 py-2 font-bold ' + color}>{bloomFormat(value,row.type)}</span>
    </td>
  }
  return <InteractiveReportTable id="reports-bloom" label="Bloom Growth weekly metrics" columns={columns}
    rows={rows} renderRow={r => <tr key={r.id}>
      <td data-report-key className="p-2 font-semibold">{r.metric}{compact && <span className="block font-normal text-xs">{r.goal}</span>}</td>
      {!compact && <td className="p-2">{r.goal}</td>}{cell(r,'market')}{detail && cell(r,'site')}
    </tr>} caption={loading ? 'Loading weekly sources…' : undefined} />
}

export default function BloomGrowth({ profileId, locations, initialMarket, today }) {
  const markets = [...new Set(locations.map(l => l.market).filter(Boolean))].sort()
  const storage = 'tm_bloom_market:' + profileId
  const [choice, choose] = useState(() => initialMarket || localStorage.getItem(storage))
  const market = markets.includes(choice) ? choice : markets[0]
  const [site, selectSite] = useState('')
  const [offset, shift] = useState(0)
  const [revision, refresh] = useState(0)
  const group = useMemo(() => locations.filter(l => l.market === market), [locations,market])
  const selected = group.find(l => l.id === site)
  const range = useMemo(() => bloomWeek(today,offset), [today,offset])
  const dvt = useSitePerformanceDvt(group, range, profileId)
  const sources = useWeeklySources(group, range, revision)
  if (!market || !group.length) return <p>No assigned markets available.</p>
  const loading = (!dvt.data && !dvt.error) || ['goals','google','labor','impact'].some(k => sources[k] === undefined)
  const gaps = group.reduce((n,l) => n + weatherGaps(sources.impact?.get(l.id)), 0)
  const failures = [dvt.error && 'DVT', sources.goals === null && 'sales goals', sources.google === null && 'Google reviews',
    sources.labor === null && 'labor', sources.impact === null && 'revenue impact'].filter(Boolean)
  return <section className="tm-report-card min-w-0 space-y-3 rounded-xl border bg-white p-4 text-sm dark:bg-tm-dark-surface">
    <div className="flex flex-wrap items-center gap-2">
      <h2 className="mr-2 text-lg font-bold">Bloom Growth</h2>
      <label>Market <select aria-label="Market" className={control} value={market} onChange={e => {
        choose(e.target.value); selectSite(''); localStorage.setItem(storage, e.target.value)
      }}>{markets.map(m => <option key={m}>{m}</option>)}</select></label>
      <label>Site detail <select aria-label="Site detail" className={control} value={selected?.id || ''} onChange={e => selectSite(e.target.value)}>
        <option value="">Market only</option>
        {group.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select></label>
      <button type="button" className={control} onClick={() => { dvt.refresh(); refresh(v => v+1) }}>Refresh</button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <button type="button" aria-label="Previous week" className={control} onClick={() => shift(n => n-1)}>←</button>
      <strong>{fmtDateRange(range.start,range.end)} · {range.end.slice(0,4)}</strong>
      <button type="button" aria-label="Next week" disabled={!offset} className={control} onClick={() => shift(n => n+1)}>→</button>
      <button type="button" className={control} disabled={!offset} onClick={() => shift(0)}>Last week</button>
      <span>{group.length} {group.length === 1 ? 'site' : 'sites'}</span>
    </div>
    {!!failures.length && <p role="alert">Could not load {failures.join(', ')}. Select Refresh to retry.</p>}
    {sources.checkingWeather && <p role="status">Checking weather history…</p>}
    <BloomNumbers values={bloomValues(group,range,dvt.data,sources)} loading={loading}
      detail={selected && bloomValues([selected],range,dvt.data,sources)} siteName={selected?.name} />
    {!sources.checkingWeather && gaps > 0 && <p role="status">Weather Revenue Impact is partial. {gaps} {gaps === 1 ? 'location-day has' : 'location-days have'} missing weather readings and low or unscored sales.</p>}
    <p className="text-xs">— means pending or unavailable. Google ratings use retained Google reviews. Labor uses actual hours ÷ budgeted hours.</p>
    <details className="text-xs"><summary className="cursor-pointer font-semibold">Calculation details</summary>
      <p>Sales use weekly revenue ÷ daily goals summed for the week. Net new members use the change in total balances ÷ 7 days ÷ sites.</p>
      <p>Weather and downtime use Revenue Impact’s estimated retail loss on weather days or days with operating downtime. Weather days have measured rain, a storm or at least 90% average cloud cover during open hours. Weather closures count. Network holidays do not. A day can appear in both. Do not add them together.</p>
    </details>
  </section>
}
