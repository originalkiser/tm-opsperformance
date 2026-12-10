// Sort report presentation only. Missing or invalid values stay last in both directions.
export function orderReportRows(rows, columns, sort) {
  const column = columns.find(candidate => candidate.key === sort.col)
  if (!column?.value) return rows
  const compare = (left, right) => {
    const a = column.value(left), b = column.value(right)
    const missing = value => value == null || value === '' ||
      (column.type === 'text' ? false : !Number.isFinite(Number(value)))
    if (missing(a) || missing(b)) return missing(a) === missing(b) ? 0 : missing(a) ? 1 : -1
    const difference = column.type === 'text'
      ? String(a).localeCompare(String(b), undefined, { numeric: true })
      : Number(a) - Number(b)
    return sort.dir === 'asc' ? difference : -difference
  }
  return [...rows].sort(compare)
}
