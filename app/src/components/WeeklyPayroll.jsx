import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { gmLaborRows, parsePayroll, fileWeek, payrollWeek } from '../utils/weeklyPayroll'
import { InteractiveReportTable } from './ReportTableLayout'
import { MarketMultiSelect, ShopMultiSelect } from './FilterControls'

const control = 'rounded border bg-white p-2 text-slate-900'
const button = 'rounded bg-tm-navy px-3 py-2 font-bold text-white disabled:opacity-50'
const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0).toFixed(2)
const saturday = date => date && new Date(date + 'T00:00:00Z').getUTCDay() === 6

export function usePayrollAccess(account) {
  const [access, setAccess] = useState(null)
  useEffect(() => {
    if (!account) return
    let active = true
    supabase.rpc('weekly_payroll_access').then(({ data, error }) => {
      if (active) setAccess({ account, scope: error ? null : data })
    })
    return () => { active = false }
  }, [account])
  return account && access?.account === account ? access.scope : null
}

export function PayrollImport({ locations }) {
  const [rows, setRows] = useState([])
  const [end, setEnd] = useState('')
  const [revision, setRevision] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const oil = rows.filter(row => row.department.endsWith('-1'))
  async function read(file) {
    setBusy(true)
    setMessage('')
    setRows([])
    setRevision(null)
    setEnd(fileWeek(file.name))
    try {
      const parsed = parsePayroll(await file.text())
      const codes = new Set(parsed.map(row => row.department.slice(0,4)))
      const sites = locations.filter(site => !site.exclude_from_reporting)
      const code = site => site.site_code?.split('-')[0]
      if ([...codes].some(id => sites.filter(site => code(site) === id).length !== 1)
          || sites.some(site => !parsed.some(row => row.department.startsWith(code(site) + '-') && !row.department.endsWith('-1'))))
        throw Error('Check location codes and missing washes. Upload a complete company week.')
      setRows(parsed)
    } catch (error) { setMessage(error.message) }
    finally { setBusy(false) }
  }
  async function save() {
    setBusy(true)
    setMessage('')
    try {
      const { data, error } = await supabase.rpc('weekly_payroll_import', {
        p_end: end, p_rows: revision === null ? null : rows, p_revision: revision,
      })
      if (error || !Number.isInteger(data)) throw Error()
      if (revision === null) setRevision(data)
      else {
        setMessage('Saved payroll for the week ending ' + end + ' · Revision ' + data)
        setRows([])
        setRevision(null)
      }
    } catch {
      setRevision(null)
      setMessage('Could not verify the import. Check access, dates and coverage, then review the current revision.')
    } finally { setBusy(false) }
  }
  return <fieldset disabled={busy} className="space-y-4 rounded-xl border p-4">
    <h2 className="font-bold">Weekly Payroll</h2>
    <label>Payroll detail CSV <input className="max-w-full" type="file" accept=".csv" onChange={e => {
      const file = e.target.files[0]
      e.target.value = ''
      if (file) read(file)
    }} /></label>
    {!!rows.length && <div className="space-y-3">
      <label>Week ending Saturday <input className={control} type="date" value={end}
        onChange={e => { setEnd(e.target.value); setRevision(null); setMessage('') }} /></label>
      <p>{rows.length - oil.length} wash records · {oil.length} oil change records · {total(rows,'hours')} paid hours across both businesses</p>
      {revision > 0 && <p role="alert">This will replace revision {revision} for both businesses for {end}.</p>}
      <button className={button} disabled={!saturday(end)} type="button" onClick={save}>
        {revision === null ? 'Review week' : revision ? 'Replace payroll week' : 'Import payroll week'}
      </button>
    </div>}
    <p role="status">{busy ? 'Checking payroll…' : message}</p>
  </fieldset>
}

function GmLaborSummary({ result, title='Total labor hours · My site' }) {
  const rows = gmLaborRows(result)
  const missing = rows.every(row => row.actual == null)
  return <section className="space-y-3">
    <h3 className="font-semibold">{title}</h3>
    {missing && <p role="status">No hours available for this week.</p>}
    <div className="grid gap-3 md:grid-cols-2">
      {rows.map(({ label, actual, budget, used }) => <section key={label} className="rounded-xl border p-4">
        <h4 className="font-bold">{label}</h4>
        <dl className="mt-3 space-y-2 text-sm">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <dt>Hours worked</dt><dd className="text-xl font-bold tabular-nums">{actual?.toFixed(2) ?? '—'}</dd>
          </div>
          <div className="flex flex-wrap justify-between gap-2">
            <dt>Budgeted hours</dt><dd className="tabular-nums">{budget?.toFixed(2) ?? 'Unavailable'}</dd>
          </div>
          <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-2">
            <dt>Budget used</dt><dd className="text-lg font-bold tabular-nums">
              {used == null ? 'N/A' : used.toFixed(1) + '%'}
            </dd>
          </div>
        </dl>
      </section>)}
    </div>
    <p className="text-sm">Both totals include regular and overtime hours. With salary adds salaried hours.
      PTO, sick time and oil change hours are excluded. Holiday hours reduce the hourly budget by the share of each day closed. The adjusted total adds 45 manager hours. Full-service sites use a combined weekly cap only.</p>
  </section>
}

export function PayrollReport({ locations, gm }) {
  const [end, setEnd] = useState(() => payrollWeek(new Date().toLocaleDateString('sv-SE')).end)
  const [oil, setOil] = useState(false)
  const [markets, setMarkets] = useState(null)
  const [sites, setSites] = useState(null)
  const [descriptions, setDescriptions] = useState([])
  const [search, setSearch] = useState('')
  const [result, setResult] = useState(null)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    if (!saturday(end)) return
    let active = true
    async function load() {
      try {
        const { data, error } = await supabase.rpc('weekly_payroll_report', { p_end: end, p_oil: oil })
        if (error || !data || (gm && data.scope !== 'gm')) throw Error()
        if (!gm && !oil && ['area','super'].includes(data.scope)) {
          const ids=[...new Set(data.rows.map(row=>row.site))]
          const totals=ids.length ? await Promise.resolve(supabase.rpc('meeting_labor_hours',{p_sites:ids,p_end:end})).catch(()=>null) : null
          data.totals=totals?.data || {}
        }
        if (active) setResult(gm ? { hours: data.hours, hourlyHours: data.hourlyHours,
          hourlyBudget: data.hourlyBudget, combinedBudget: data.combinedBudget } : data)
      } catch { if (active) setResult({ error: true }) }
    }
    load()
    return () => { active = false }
  }, [end, oil, retry, gm])
  const directory = locations.filter(site => result?.rows?.some(row => row.site === site.id))
  const available = directory.filter(site => !markets || markets.includes(site.market))
  const rows = (result?.rows || []).flatMap((row, index) => {
    const site = available.find(site => site.id === row.site)
    return !site || (sites && !sites.includes(site.id)) || (descriptions.length && !descriptions.includes(row.description))
      || !row.employee.toLowerCase().includes(search.trim().toLowerCase()) ? [] : [{ ...row, index, name: site.name }]
  })
  const selected=available.filter(l=>!sites || sites.includes(l.id)).map(l=>result?.totals?.[l.id])
  const sum=key=>selected.length && selected.every(r=>Number.isFinite(r?.[key]) && (!['budget','hourlyBudget'].includes(key) || r[key]>=0))
    ? selected.reduce((n,r)=>n+r[key],0) : null
  const showCost = !gm && ['area','super'].includes(result?.scope)
  const columns = Object.entries({ name:'Location', department:'Department', employee:'Employee', description:'Description',
    hours:'Hours', rate:'Hourly rate', ...(showCost ? { dollars:'Reported dollars' } : {}) }).map(([key,label]) => ({
      key, label, width: key === 'employee' ? 210 : 160, value: row => row[key],
      type: ['hours','rate','dollars'].includes(key) ? 'number' : 'text',
    }))
  function reset() {
    setResult(null)
    setSites(null)
    setMarkets(null)
    setDescriptions([])
  }
  return <section className="min-w-0 space-y-3 p-3">
    <div className="flex flex-wrap items-center gap-3">
      <label>Week ending Saturday <input type="date" className={control} step="7" min="2020-01-04" value={end}
        onChange={e => { reset(); setEnd(e.target.value) }} /></label>
      {!gm && <select aria-label="Business" className={control} value={oil ? 'oil' : 'wash'}
        onChange={e => { reset(); setOil(e.target.value === 'oil') }}>
        <option value="wash">Car wash</option><option value="oil">Oil change</option>
      </select>}
      <button type="button" className={button} onClick={() => { setResult(null); setRetry(retry + 1) }}>Refresh</button>
    </div>
    {!saturday(end) ? <p>Choose a Saturday.</p> : !result ? <p>Loading payroll…</p> : result.error ?
      <p role="alert">Payroll unavailable for this account or week.</p> : gm || result.scope === 'gm' ?
      <GmLaborSummary result={result} /> : !result.rows.length ?
      <p>No payroll records available for this week.</p> : <>
      <div className="flex flex-wrap items-center gap-3">
        {!gm && <>
          <MarketMultiSelect markets={[...new Set(directory.map(site => site.market).filter(Boolean))].sort()}
            selected={markets} onChange={value => { setMarkets(value); setSites(null) }} />
          <ShopMultiSelect locations={available} selected={sites} onChange={setSites} />
        </>}
        <input className={control} aria-label="Employee" placeholder="Search employees" value={search} onChange={e => setSearch(e.target.value)} />
      </div>
      <fieldset className="flex flex-wrap gap-3"><legend className="font-bold">Description · leave blank for all</legend>
        {[...new Set(result.rows.map(row => row.description))].sort().map(item => <label key={item}>
          <input type="checkbox" checked={descriptions.includes(item)} onChange={e => setDescriptions(e.target.checked
            ? [...descriptions,item] : descriptions.filter(value => value !== item))} /> {item}
        </label>)}
      </fieldset>
      {showCost && !oil && selected.length>0 && <>
        <GmLaborSummary title="Wash labor · selected locations" result={{hours:sum('hours'),combinedBudget:sum('budget'),
          hourlyHours:sum('hourlyHours'),hourlyBudget:sum('hourlyBudget')}} />
        <p className="text-xs">Budget percentages cover the selected locations. Employee and pay code filters apply only to the detail below.</p>
      </>}
      {showCost && <p>{total(rows,'hours')} paid hours · ${total(rows,'dollars')} reported · Salary costs unavailable</p>}
      <InteractiveReportTable id={showCost ? 'weekly-payroll' : 'gm-weekly-hours'} label="Weekly payroll" columns={columns}
        rows={rows} renderRow={row => <tr key={row.index}>{columns.map(({ key }) =>
          <td className="border-b p-2" key={key}>{row[key] == null ? '—' : key === 'rate' || key === 'dollars'
            ? '$' + row[key].toLocaleString('en-US',{ minimumFractionDigits:2, maximumFractionDigits:4 }) : row[key]}</td>)}</tr>} />
    </>}
  </section>
}
