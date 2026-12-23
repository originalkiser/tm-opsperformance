import { useState } from 'react'
import { useDisplayAuth } from '../contexts/AuthContext'
import { orderReportRows } from '../utils/reportLayoutSort'
import useKpiTablePreferences from '../hooks/useKpiTablePreferences'
import { ColumnResizeHandle } from './SiteMetricTable'

export function useReportTableLayout(tableId, accountId, columns, defaultSort) {
  const defaults = { sort: defaultSort }
  const { config, update, reset, unsaved } = useKpiTablePreferences(tableId, accountId, defaultSort.col, columns, defaults)
  const [preview, setPreview] = useState(null)
  const sort = config.sort
  const width = column => preview?.key === column.key ? preview.width : config.widths?.[column.key] ?? column.width ?? 112
  return {
    sort, width, unsaved, config, update,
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
    aria-sort={active && column.sortable !== false ? direction : undefined}>
    {column.sortable === false ? <span>{column.label}</span> : <button type="button" className="focus-visible:outline focus-visible:outline-2" onClick={() => layout.sortBy(column)}>
      {column.heading ?? column.label}<span aria-hidden="true" className={`ml-1 text-[10px] ${active ? '' : 'opacity-40'}`}>
        {active ? layout.sort.dir === 'asc' ? '↑' : '↓' : '↕'}
      </span>
    </button>}
    {column.supplement}
    <ColumnResizeHandle column={column} width={layout.width(column)} preview={layout.preview} save={layout.resize} />
  </th>
}

// Use this for reports that render their own cells or grouped rows.
export function InteractiveReportTable({ id, label, columns, rows, renderRow, footer, defaultSort,
  className = '', headerClass = '', scrollClass = '', caption, actionColumn = false, footerGroup = false }) {
  const { user, profile } = useDisplayAuth()
  const layout = useReportTableLayout(id, user?.id ?? profile?.id, columns,
    defaultSort ?? { col: 'original', dir: 'asc' })
  return <div className="min-w-0 space-y-2">
    <ReportLayoutReset layout={layout} />
    <div role="region" aria-label={label} tabIndex={0} className={`report-table-scroll ${scrollClass}`}>
      <table aria-label={caption ? undefined : label} className={`report-table site-resizable-table interactive-report-table ${className}`}
        style={{ width: columns.reduce((sum, column) => sum + layout.width(column), actionColumn ? 72 : 0), minWidth: 0 }}>
        {caption && <caption className="text-left font-semibold py-2">{caption}</caption>}
        <ReportLayoutColumns columns={columns} layout={layout}>{actionColumn && <col style={{ width: 72 }} />}</ReportLayoutColumns>
        <thead><tr className={headerClass}>{columns.map(column => <ReportLayoutHeader key={column.key}
          column={column} layout={layout} className={column.headerClass ?? 'p-2 text-left'}
          data-report-key={column.reportKey || undefined} data-report-number={column.type === 'number' || undefined} />)}{actionColumn && <th scope="col" aria-label="Actions" />}</tr></thead>
        <tbody>{orderReportRows(rows, columns, layout.sort).map(renderRow)}{!footerGroup && footer}</tbody>
        {footerGroup && <tfoot>{footer}</tfoot>}
      </table>
    </div>
  </div>
}
