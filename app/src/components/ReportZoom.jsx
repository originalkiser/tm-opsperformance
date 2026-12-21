import { useState } from 'react'

export function useReportZoom(account, report) {
  const key = 'tm_report_zoom:' + account + ':' + report
  const [sizes, setSizes] = useState({})
  let percent = sizes[key]
  if (!percent) {
    try { percent = Number(localStorage.getItem(key)) } catch { /* storage disabled */ }
    if (!(percent >= 50 && percent <= 200 && percent % 10 === 0)) percent = 100
  }
  const set = value => {
    setSizes(previous => ({ ...previous, [key]: value }))
    try { localStorage.setItem(key, String(value)) } catch { /* keep session preference */ }
  }
  return { percent, set }
}

export function ReportZoom({ percent, set }) {
  return <div role="group" aria-label="Report zoom" className="flex items-center rounded-md border border-slate-400 bg-white text-sm font-semibold text-tm-navy">
    <button type="button" aria-label="Zoom out" className="h-9 w-9 disabled:opacity-40" disabled={percent <= 50} onClick={() => set(percent - 10)}>−</button>
    <button type="button" aria-label={'Reset zoom to 100%, currently ' + percent + '%'} title="Reset zoom" className="h-9 min-w-14 border-x tabular-nums" onClick={() => set(100)}>{percent}%</button>
    <button type="button" aria-label="Zoom in" className="h-9 w-9 disabled:opacity-40" disabled={percent >= 200} onClick={() => set(percent + 10)}>+</button>
  </div>
}
