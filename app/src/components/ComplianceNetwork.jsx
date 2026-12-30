import { Fragment, useState } from 'react'
import { InteractiveReportTable } from './ReportTableLayout'
import { complianceTimestamp, complianceStatusLabels, complianceTemplates, checklistComplianceTotals } from '../utils/checklistCompliance'
import { reportEntries } from '../utils/checklistComplianceWorkbook'

const percent = value => value == null || value === 'N/A' ? 'N/A' : (100 * value).toFixed(1) + '%'
const navy = '#17344d'
function scale(value) {
  const a = value < .5 ? [252,227,227] : [255,237,181]
  const b = value < .5 ? [255,237,181] : [221,242,228]
  return 'rgb(' + a.map((v,i) => Math.round(v + (b[i]-v)*(value < .5 ? value*2 : value*2-1))).join(',') + ')'
}

export default function ComplianceNetwork({ cadence, locations, rows, range, market, exclusions = [] }) {
  const [selected,select] = useState(null)
  const daily = cadence === 'daily'
  const unit = daily ? 'days' : 'weeks'
  const templates = complianceTemplates[cadence]
  const labels = daily ? templates.map(t => t.label) : ['Weekly Administrative','Weekly PM']
  const entries = reportEntries(rows, locations, templates, new Set(exclusions))
  const network = checklistComplianceTotals(entries.flatMap(e => e.rows), templates)
  const title = (daily ? 'Daily' : 'Weekly') + ' checklist compliance | Network summary'
  const metric = (key,label,get,width=86,format='count') => ({
    key,label,width,format,type:'number',headerClass:'text-right p-2',
    value: row => get(row.metrics) === 'N/A' ? null : get(row.metrics),
  })
  const columns = [
    {key:'location',label:'Location',type:'text',width:185,reportKey:true,value:e=>e.site.site_code},
    metric('full','Full '+unit,m=>m.complete,72),metric('expected','Expected '+unit,m=>m.total),
    metric('incomplete','Incomplete',m=>m.incomplete,107),
    metric('percent','Compliance',m=>m.percent,105,'bar'),
    ...labels.map((label,i)=>metric('done'+i,label+' completed',m=>m.counts[i],daily?99:134)),
    metric('missing','Missing checklists',m=>m.missing,90),
    ...labels.map((label,i)=>metric('pct'+i,label+' %',m=>{
      const denominator=m.applicable?.[i] ?? m.total
      return denominator ? m.counts[i]/denominator : null
    },daily?94:127,'scale')),
  ]
  function render(entry, index) {
    const site = entry.site
    const background = !site ? navy : index%2 ? '#ffffff' : '#f4f8fa'
    const style = { background, color:site ? navy : 'white',padding:'6px 8px',borderBottom:'1px solid #d5dce4' }
    return <Fragment key={site?.id || 'network'}><tr style={{fontWeight:site ? 400 : 700}}>
      <th scope="row" data-report-key style={{...style,textAlign:'left'}}>{site ?
        <button className="text-left font-semibold hover:underline" aria-expanded={selected===site.id} onClick={()=>select(selected===site.id ? null : site.id)}>{!site.name || site.name.startsWith(site.site_code) ? site.name || site.site_code : site.site_code+' · '+site.name}</button> : 'Network totals'}</th>
      {columns.slice(1).map(column=>{
        const value=column.value(entry)
        const fill=!site || value==null ? background : column.format==='bar'
          ? 'linear-gradient(90deg,#6bc2bf,#e3f3f2 '+value*100+ '%, '+background+' '+value*100+'%)'
          : column.format==='scale' ? scale(value) : column.key==='missing' && value>0 ? '#fce3e3' : background
        return <td key={column.key} style={{...style,background:fill,textAlign:'right'}}>{column.format==='count' ? value : percent(value)}</td>
      })}
    </tr>
    {site && selected===site.id && <tr><td colSpan={columns.length} className="text-left">
      <div className="space-y-1 bg-slate-50 p-3 text-slate-900 max-w-[calc(100cqw-1rem)]">
        {entry.rows.length===0 && <p>No included periods.</p>}
        {entry.rows.map(row=><div key={row.period} className="flex flex-wrap gap-3">
          <strong>{row.period}{!daily && ' – '+row.end}</strong>
          {row.cells.map((cell,i)=><span key={cell.key}>{labels[i]} · {complianceStatusLabels[cell.displayStatus || cell.status]}
            {cell.status === 'submitted' && <span className="block">{complianceTimestamp(cell, site.timezone)}</span>}
          </span>)}
        </div>)}
      </div>
    </td></tr>}
    </Fragment>
  }
  return <section style={{'--tm-surface':'#fff','--report-table-head':navy,'--report-heading-text':'#fff'}} className="min-w-0 overflow-hidden rounded-lg border border-slate-300 bg-white text-xs text-[#17344d]">
    <h2 className="px-3 py-2 text-base font-bold text-white" style={{background:navy}}>{title}</h2>
    <div className="space-y-1 bg-[#e8f2f5] px-3 py-2">
      <p>{range.start} to {range.end} · {market || 'All markets'} · {locations.length} locations</p>
      <p className="text-sm font-bold">Overall compliance: {percent(network.percent)}</p>
      <p>{daily ? 'Mid-Day is excused when scheduled closing is before 3 PM. Opening and Closing still count. Pending days are excluded. Late submissions count.' : 'Weekly checklists must be on time. Pending and fully excused weeks are excluded.'} Select a location for details.</p>
      {!!exclusions.length && <p>Excluded dates: {exclusions.join(', ')}</p>}
    </div>
    <InteractiveReportTable id={'checklist-network-'+cadence} label={title} columns={columns} rows={entries}
      scrollClass="[container-type:inline-size]" className="checklist-network text-xs" renderRow={render} footerGroup footer={render({metrics:network})} />
  </section>
}
