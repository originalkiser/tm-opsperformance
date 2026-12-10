import { useState } from 'react'
import useKpiTablePreferences from '../hooks/useKpiTablePreferences'
import { ColumnResizeHandle } from './SiteMetricTable'

export function useReportTableLayout(tableId, accountId, columns, defaultSort) {
  const defaults = { sort: defaultSort }
  const { config, update, reset, unsaved } = useKpiTablePreferences(tableId, accountId, defaultSort.col, columns, defaults)
  const [preview, setPreview] = useState(null)
  const sort = config.sort
  const width = column => preview?.key === column.key ? preview.width : config.widths?.[column.key] ?? column.width ?? 112
  return {
    sort, width, unsaved,
    reset: () => { setPreview(null); reset() },
    preview: setPreview,
    resize: (key, value) => update(previous => ({ ...previous, widths: { ...previous.widths, [key]: value } })),
    sortBy: column => update(previous => ({ ...previous, sort: { col: column.key, dir:
      previous.sort.col === column.key ? (previous.sort.dir === 'asc' ? 'desc' : 'asc') : column.type === 'text' ? 'asc' : 'desc' } })),
  }
}

export function ReportLayoutReset({ layout }) {
  return <div className="flex flex-wrap items-center gap-2">
    <button type="button" className="rounded-lg border px-3 py-1.5 text-xs font-semibold dark:border-tm-dark-border" onClick={layout.reset}>Reset Layout</button>
    {layout.unsaved && <span role="status" className="text-xs">Layout changes could not be saved on this device.</span>}
  </div>
}

export function ReportLayoutColumns({ columns, layout, children }) {
  return <colgroup>{columns.map(column => <col key={column.key} style={{ width: layout.width(column) }} />)}{children}</colgroup>
}

export function ReportLayoutHeader({ column, layout, className, ...attributes }) {
  const active = layout.sort.col === column.key
  const direction = layout.sort.dir === 'asc' ? 'ascending' : 'descending'
  return <th {...attributes} scope="col" className={`relative ${className ?? ''}`} data-column={column.key}
    aria-sort={active ? direction : undefined}>
    {column.sortable === false ? <span>{column.label}</span> : <button type="button" className="focus-visible:outline focus-visible:outline-2" onClick={() => layout.sortBy(column)}>
      {column.label}<span aria-hidden="true" className={`ml-1 text-[10px] ${active ? '' : 'opacity-40'}`}>
        {active ? layout.sort.dir === 'asc' ? '↑' : '↓' : '↕'}
      </span>
    </button>}
    <ColumnResizeHandle column={column} width={layout.width(column)} preview={layout.preview} save={layout.resize} />
  </th>
}
