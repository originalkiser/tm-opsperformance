import { historicalWeather } from '../utils/weatherHistory'
import RainSource from './RainSource'
import { useEffect, useRef, useState } from 'react'
import { supabase } from '../lib/supabase'
import { shiftDate } from '../utils/budgetRevenue'
import { backupStations, cachedStations, cutoff, impactRows, stations } from '../utils/revenueImpact'
import { InteractiveReportTable } from './ReportTableLayout'

const control = 'rounded-lg border px-3 py-2 text-sm font-semibold bg-white dark:bg-tm-dark-card dark:border-tm-dark-border'
const panel = 'rounded-xl border bg-white p-4 dark:bg-tm-dark-card dark:border-tm-dark-border'
const dollars = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'})
const money = n => n == null ? '—' : dollars.format(n)
const pct = n => n == null ? '—' : n.toFixed(1)+'%'
const sum = (rows,key) => rows.length && rows.every(r=>r[key]!=null) ? rows.reduce((n,r)=>n+r[key],0) : null
const format = (value,type) => value==null ? '—' : type==='money' ? money(value) :
  type==='percent' ? pct(value) : typeof value==='number' ? value.toLocaleString('en-US',{maximumFractionDigits:2}) : value

const weatherFields = [
  ['rainCoverage','Rain coverage %','percent'],['skyCoverage','Cloud coverage %','percent'],['coveragePct','Both %','percent'],['coveredHours','Covered hrs'],['expectedHours','Open hrs'],
  ['backupHours','Backup hrs'],['backupStation','Backup station','text',138],['missingHours','Missing hours (local)','text',200],
]
const riskFields = [['risk','Retail at risk','money',130],['riskWashes','Washes at risk','number',135]]
const fields = [
  ['name','Location','text',175],['date','Business date','text',126],['cause','Event','text',144],
  ['status','Assessment','text',146],['loss','Daily retail loss','money',138],['hours','Down hours'],...riskFields,['windows','Downtime (local)','text',178],
  ['retail','Retail sales','money'],['expected','Avg. retail','money'],['drop','Retail drop','percent'],
  ['sample','Days used'],['basis','Comparison','text',235],['club','New member $','money',134],
  ['clubGap','New member $ gap','money',154],['saleGap','Est. missed signups'],['washGap','Est. missed retail washes'],
  ['rain','Rain hrs'],['noaaHours','NOAA hrs'],['stationHours','Station rain data hrs','number',155],['storm','Storm hrs'],['cloud','Overcast hrs'],['cloudPct','Avg. cloud cover','percent',148],['station','Station','text'],
  ['coverage','Weather data','text',132],...weatherFields,['total','Actual revenue','money',138],['plan','Plan','money'],
]
const summaryFields = [
  fields[0], ['days','Event days'], ['qualifying','≥'+cutoff+'% days'], fields[4], fields[5],...riskFields,
  ['missing','Unscored'], ['overlap','Both events'], ...fields.filter(([key])=>['club','clubGap','saleGap','washGap'].includes(key)),
  ['period','Period revenue','money',145],['goal','Period plan','money',140],
]
const makeColumns = list => list.map(([key,label,type,width])=>({key,label,type:type==='text'?'text':'number',width:width||118,
  reportKey:key==='name',value:row=>row[key]}))

const gapFields=[fields[0],fields[1],...weatherFields,['station','Primary station','text',138]]
const gapColumns=makeColumns(gapFields)
const columns=makeColumns(fields)
const summaryColumns=makeColumns(summaryFields)

function exportRows(rows,fields) {
  const quote = v => '"' + String(typeof v==='string' && /^[\s]*[=+@-]/.test(v) ? "'"+v : v??'').replaceAll('"','""') + '"'
  const csv = [fields.map(f=>f[1]),...rows.map(row=>fields.map(([k])=>row[k]))]
    .map(line=>line.map(quote).join(',')).join('\r\n')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'}))
  a.download='revenue-impact.csv'
  a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}

function comparison(actual,goal) {
  return actual!=null && goal>0 ? pct(100*(actual/goal-1))+' vs plan' : 'Plan comparison unavailable'
}

function ImpactResults({data,initialSite,initialTab}) {
  const [tab,setTab]=useState(initialTab)
  const [market,setMarket]=useState('')
  const [site,setSite]=useState(initialSite || '')
  const [summary,setSummary]=useState(true)
  const [only,setOnly]=useState(false)
  const markets=[...new Set(data.sites.map(s=>s.market).filter(Boolean))].sort()
  const visible=data.rows.filter(r=>(!site||r.id===site)&&(!market||r.market===market))
  const published=visible.filter(r=>!r.pending)
  const pending=visible.length-published.length
  const events=visible.filter(r=>tab==='Downtime'?r.minutes>0:tab==='Weather'?r.weather:r.event)
  const qualifying=events.filter(r=>r.qualifies)
  const excluded=events.filter(r=>r.excludedByCutoff!=null)
  const reduction=sum(excluded,'excludedByCutoff') ?? 0
  const rows=only ? qualifying : tab==='All days' ? visible : events
  const missing=events.filter(r=>!r.pending && r.loss==null).length
  const relevant=new Set(visible.flatMap(r=>[r.station,r.backupStation]))
  const failed=(data.failed||[]).filter(id=>relevant.has(id))
  const empty=(data.empty||[]).filter(id=>relevant.has(id))
  const retained=(data.retained||[]).filter(id=>relevant.has(id))
  const reasons=[...new Set(failed.map(id=>data.errors?.get(id)).filter(Boolean))]
  const gaps=visible.filter(r=>!r.complete && !r.closed)
  const incomplete=gaps.length
  const expected=sum(visible,'expectedHours')
  const covered=sum(visible,'coveredHours')
  const backup=sum(visible,'backupHours')
  const rainHours=(sum(visible,'noaaHours')||0)+(sum(visible,'stationHours')||0)
  const skyHours=sum(visible,'skyHours')||0
  const aviation=sum(visible,'aviationHours')||0
  const overlap=events.filter(r=>r.cause==='Both').length
  const loss=events.length ? sum(events.filter(r=>r.loss!=null),'loss') :
    visible.length && (tab==='Downtime'||!incomplete) ? 0 : null
  const actual=sum(published,'total'), goal=sum(published,'plan')
  const potential=actual!=null && loss!=null && !missing ? actual+loss : null
  const cards=[
    [missing || (incomplete && tab!=='Downtime') ? 'Daily retail loss · partial' : 'Daily retail loss',money(loss),qualifying.length+' of '+events.length+' event days met the cutoff'],
    ['Operating hours down',format(sum(visible,'hours')),overlap+' days with both events'],
    ['Period revenue',money(actual),comparison(actual,goal)],
    [incomplete && tab!=='Downtime' ? 'Potential · partial' : 'Potential revenue',money(potential),comparison(potential,goal)],
  ]
  const grouped=summary && tab!=='All days'
  const displayFields=grouped ? summaryFields : fields
  const displayRows=grouped ? data.sites.flatMap(s=>{
    const selected=rows.filter(r=>r.id===s.id)
    if (!selected.length) return []
    const period=published.filter(r=>r.id===s.id)
    const scored=selected.filter(r=>r.loss!=null)
    const outages=selected.filter(r=>r.minutes>0)
    return [{risk:sum(outages,'risk'),riskWashes:sum(outages,'riskWashes'),id:s.id,name:s.name,days:selected.length,qualifying:selected.filter(r=>r.qualifies).length,
      missing:selected.length-scored.length,overlap:selected.filter(r=>r.cause==='Both').length,
      hours:sum(selected,'hours'),loss:sum(scored,'loss'),club:sum(selected,'club'),clubGap:sum(scored,'clubGap'),
      saleGap:sum(scored,'saleGap'),washGap:sum(scored,'washGap'),period:sum(period,'total'),goal:sum(period,'plan')}]
  }) : rows
  return <div className="min-w-0 space-y-3">
    <div className="flex flex-wrap gap-2 items-center">
      <div role="group" aria-label="Revenue impact views" className="flex flex-wrap gap-1">
        {['Combined','Downtime','Weather','All days'].map(name=><button key={name} type="button" aria-pressed={tab===name}
          className={control+' aria-pressed:!bg-tm-navy aria-pressed:!text-white dark:aria-pressed:!bg-tm-teal dark:aria-pressed:!text-tm-navy'}
          onClick={()=>{setTab(name);setOnly(false)}}>{name}</button>)}
      </div>
      <select className={control} aria-label="Market" value={market} onChange={e=>{setMarket(e.target.value);setSite('')}}>
        <option value="">All markets</option>{markets.map(m=><option key={m}>{m}</option>)}
      </select>
      <select className={control+' max-w-full'} aria-label="Location" value={site} onChange={e=>setSite(e.target.value)}>
        <option value="">All locations</option>{data.sites.filter(s=>!market||market===s.market).map(s=><option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      {tab!=='All days' && <select className={control} aria-label="Group by" value={grouped?'site':'day'}
        onChange={e=>setSummary(e.target.value==='site')}>
        <option value="site">By location</option><option value="day">Daily detail</option>
      </select>}
      <label className="text-sm"><input type="checkbox" checked={only} onChange={e=>setOnly(e.target.checked)} /> Qualifying only</label>
      <button className={control+' ml-auto'} disabled={!rows.length} onClick={()=>exportRows(displayRows,displayFields)}>Export CSV</button>
    </div>
    <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map(([title,value,detail])=><section key={title} className={panel}>
        <h3 className="text-sm font-medium">{title}</h3><p className="my-1 text-2xl font-bold tabular-nums">{value}</p>
        <p className="text-xs">{detail}</p>
      </section>)}
    </div>
    {tab!=='Weather' && events.some(r=>r.minutes>0) && <p className="text-sm"><strong>Retail at risk</strong> estimates typical sales during downtime, even on strong days. Keep it separate from daily loss. Select a location to see local times. A dash on a downtime day means history is insufficient.</p>}
    {data.loadingWeather ? <p role="status" className="text-sm">Checking weather… Sales and downtime are available now. {data.observations.size>0 && 'Showing previous readings while refreshing.'}</p> :
      expected>0 && !covered && !data.grid && <p role="status" className="text-sm">Rain or cloud readings are missing. Use NOAA to check rainfall.</p>}
    <p className="text-sm">Official DVT sales through {data.through || '—'} · Completed dates only · Prior 4 matching weekdays (3 if one had downtime or was closed) · Retail drop ≥ {cutoff}% · Combined counts each location and date once.</p>
    {pending>0 && <p className="text-sm">{pending} location-days awaiting sales. Revenue and plan totals exclude these dates. Recorded downtime is still shown.</p>}
    {data.unavailable && <p role="status" className="text-sm">Shared weather history is incomplete. Using available readings.</p>}
    {expected>0 && (!data.loadingWeather || data.grid || data.observations.size>0) && <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
      <span><strong>Rainfall coverage {pct(100*rainHours/expected)}</strong> · {rainHours} of {expected} hours</span>
      <span><strong>Cloud coverage {pct(100*skyHours/expected)}</strong> · {skyHours} of {expected} hours</span>
      {aviation>0 && <span>NOAA Aviation supplied cloud or storm data for {aviation} {aviation===1?'hour':'hours'}.</span>}
    </div>}
    {failed.length>0 && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Weather download failed for {failed.join(', ')}{reasons.length ? ' ('+reasons.join(', ')+')' : ''}. Try Refresh impact later. Estimates use available readings only.</p>}
    {empty.length>0 && <p role="status" className="text-sm">No archive readings returned for {empty.join(', ')}. Select Refresh impact to retry.</p>}
    {retained.length>0 && <p role="status" className="text-sm">Using previously loaded readings for {retained.join(', ')} from this date range.</p>}
    {!data.loadingWeather && expected>0 && <p className="text-sm"><strong>Both rain and cloud readings {pct(100*covered/expected)}</strong> · {covered.toLocaleString()} of {expected.toLocaleString()} operating hours · {backup.toLocaleString()} covered hours used a backup station</p>}
    {data.grid && <p role="status" className="text-sm"><strong>NOAA rainfall · {sum(visible,'noaaHours')||0} of {expected} operating hours</strong> · {sum(visible,'stationHours')||0} hours used station precipitation. Missing readings are unknown.</p>}
    {!data.loadingWeather && incomplete>0 && <details className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950 dark:text-amber-100">
      <summary className="cursor-pointer font-semibold">Weather gaps · {incomplete} {incomplete===1?'location-day has':'location-days have'} incomplete weather. Estimates may be partial. <span className="underline">View locations and dates</span></summary>
      <p className="my-2">Missing hours show local start times across all selected days, including days without a confirmed event.</p>
      <InteractiveReportTable id="impact-weather-gaps" label="Weather gaps" columns={gapColumns} rows={gaps}
        defaultSort={{col:'date',dir:'asc'}}
        renderRow={row=><tr key={row.id+row.date}>{gapFields.map(([key,,type])=>
          <td key={key} data-report-key={key==='name'||undefined} className="p-2 tabular-nums">{format(row[key],type)}</td>)}</tr>} />
    </details>}
    {missing>0 && <p role="status" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-950">Estimates may be partial. {missing} event days lack sales or a usable baseline.</p>}
    <details className={panel+' space-y-2 text-sm'}>
      <summary className="cursor-pointer font-semibold">How estimates work</summary>
      {loss!=null && <section>
        <h4 className="font-semibold">Estimated retail loss for scored events in this view</h4>
        <dl className="mt-2 grid gap-2 tabular-nums sm:grid-cols-3">
          {[[ '5% comparison',loss+reduction,qualifying.length+excluded.length],
            ['Current '+cutoff+'% cutoff',loss,qualifying.length],
            ['Reduction',reduction,excluded.length]].map(([label,amount,count])=>
              <div key={label}><dt>{label}</dt><dd className="font-semibold">{money(amount)} · {count} {count===1?'location-day':'location-days'}</dd></div>)}
        </dl>
      </section>}
      <p>Each location uses its average retail sales on the same day of the week in the previous four weeks, including rainy and overcast days. If one date had downtime during operating hours or was a saved closure, TM Ops averages the other three. Two or more of these dates or missing retail sales on any remaining date leave the estimate blank. A reported zero counts. The average must be positive to estimate a loss. Older dates never replace missing ones.</p>
      <p>On event days at least {cutoff}% below average, estimated retail loss is the full shortfall. Other measured event days show $0. Gaps for new membership revenue, signups and retail washes use the same dates and are shown separately. Potential revenue adds only estimated retail loss to actual period revenue to avoid double counting. These are associations, not proven causes.</p>
      <p>For 8–9 AM local time we use the change in running totals through 9 AM, starting from zero if the 8 AM opening reading is absent. For each comparison date, we subtract member washes from total washes for each affected Daily Log hour and prorate by the minutes down. We multiply that volume by the date’s DVT retail sales per retail wash, then average across dates. Missing checkpoints or unavailable prices leave the affected estimate blank, including location totals. Retail at risk assumes typical traffic and cannot tell whether customers returned later. It never increases potential revenue.</p>
      <p>Downtime combines overlapping intervals for each location during its configured local hours. Hours appear regardless of the cutoff and do not change bonus records. Weather and Downtime can include the same day. Use Combined for the unduplicated estimate.</p>
      <p>Use NOAA replaces station precipitation for full clock hours with NOAA MRMS hourly estimates at each wash coordinate. Missing estimates and partial hours use stations. Storms and cloud cover still come from stations. Station reports are archived by the Iowa Environmental Mesonet. Only missing precipitation or sky readings use the backup station in the same local hour. Coverage requires both readings. Nearby stations can differ and both depend on the same archive. More than 0.01 inch of precipitation in an hour or a reported thunderstorm or tornado qualifies the day. Clouds alone require at least 90% average cover across operating hours with sky readings in every slot. We use the low end of each station category and weight hours by open minutes. Overcast hours are shown for reference. A location closed on its own, not with the entire network, counts as a weather day when its regular hours had qualifying weather. Its full average retail sales count as lost. Station conditions may differ from the wash. A dash means unavailable. Cards summarize the selected period and event view. Qualifying only filters the table and export.</p>
    </details>
    {!rows.length ? <p className={panel}>{visible.length && tab==='Weather' && incomplete && !only ? data.loadingWeather?'Checking for weather events…':'No confirmed events in the available weather data.' : visible.length?'No matching days in this view.':'No completed dates in this selection.'}</p> :
      <div className={panel+' min-w-0'}>
        <InteractiveReportTable key={String(grouped)} id={grouped?'impact-summary':'impact-detail'} label="Revenue Impact"
          columns={grouped?summaryColumns:columns} rows={displayRows}
          defaultSort={{col:'loss',dir:'desc'}}
          renderRow={row=><tr key={row.id+(row.date||'')}>{displayFields.map(([key,,type])=>
            <td key={key} data-report-key={key==='name'||undefined} className={'p-2 text-sm tabular-nums '+(type==='text'?'':'text-right ')+(key==='loss' && row.loss>0?'font-bold text-red-700 dark:text-red-300':'')}>
              {grouped && key==='name' ? <button className="text-left font-semibold underline" onClick={()=>{setSite(row.id);setSummary(false)}}>{row.name}</button> : format(row[key],type)}
            </td>)}</tr>} />
      </div>}
  </div>
}

function withRain(data,grid) {
  const {sites,start,end,observations,now,through}=data
  const rows=sites.flatMap(s=>impactRows(s,{start,end},observations.get(stations[s.code]),now,observations.get(backupStations[stations[s.code]]),grid))
        .map(r=>({...r,pending:!through||r.date>through,
          status:!through||r.date>through?'Sales pending':r.status,hours:r.minutes/60,
          coverage:r.closed?'Closed':r.complete?'Complete':r.weather===null?'Incomplete':'Partial',
          rain:r.complete||r.rain?r.rain:null,storm:r.complete||r.storm?r.storm:null,cloud:r.complete||r.cloud?r.cloud:null}))
  return {...data,grid,rows}
}

export default function RevenueImpact({range,initialSite,initialTab='Combined'}) {
  const {start,end}=range
  const priorWeather=useRef(null)
  const [result,setResult]=useState(null)
  const [attempt,retry]=useState(0)
  const key=[start,end,attempt].join(':')
  useEffect(()=>{
    if (!start || !end || start>end || shiftDate(start,92)<end) return
    const controller=new AbortController()
    async function load() {
      const {data:sites,error}=await supabase.rpc('revenue_impact',{p_start:start,p_end:end}).abortSignal(controller.signal)
      if (error || !sites?.length) throw Error('Revenue Impact is unavailable for this account or period.')
      const through=sites.flatMap(s=>Object.entries(s.sales||{}).filter(([,v])=>v[0]!=null || v[2]!=null)
        .map(([date])=>date)).sort().at(-1)
      const now=Date.now()
      if (controller.signal.aborted) return
      const previous=priorWeather.current?.start===start && priorWeather.current.end===end
        ? priorWeather.current : cachedStations({start,end})
      const cached=previous?.observations ?? new Map()
      const base={key,sites,start,end,now,through}
      setResult(current=>withRain({...base,observations:cached,loadingWeather:true},current?.start===start && current.end===end ? current.grid : null))
      const weather=await historicalWeather(supabase,sites,{start,end},controller.signal,previous,observations=>{
        if (!controller.signal.aborted && observations.size) setResult(current=>current?.key===key ?
          withRain({...base,observations,loadingWeather:true},current.grid) : current)
      })
        .catch(()=>({observations:cached,failed:sites.map(s=>stations[s.code]).filter(Boolean)}))
      if (controller.signal.aborted) return
      priorWeather.current={start,end,observations:weather.observations}
      setResult(current=>current?.key===key ? withRain({...base,...weather},current.grid) : current)
    }
    load().catch(()=>{if(!controller.signal.aborted) setResult({key,error:'Revenue Impact could not load. Check access and refresh.'})})
    return ()=>controller.abort()
  },[start,end,key])
  if (!start||!end||start>end||shiftDate(start,92)<end) return <p role="status">Choose a range of 1–93 days.</p>
  return <div className="min-w-0 space-y-3">
    <div className="flex justify-end"><button className={control} onClick={()=>retry(n=>n+1)}>Refresh impact</button></div>
    {result?.key!==key ? <p role="status">Loading sales and downtime…</p> :
      result.error ? <p role="alert">{result.error}</p> :
        <>
          <RainSource key={key} data={result} control={control}
            onChange={grid=>setResult(current=>current.key===key ? withRain(current,grid) : current)} />
          <ImpactResults data={result} initialSite={initialSite} initialTab={initialTab} />
        </>}
  </div>
}
