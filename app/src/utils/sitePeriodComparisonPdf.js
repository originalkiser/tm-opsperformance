import { exportPdf } from './exportTable'
import { formatComparisonValue, periodColors } from './sitePeriodComparison'

export function exportComparisonVisualPdf(spec, groups, metrics, effective) {
  return exportPdf({ ...spec, filename:spec.filename + '-visual', appendPages(doc) {
    const width = doc.internal.pageSize.getWidth()
    metrics.forEach(metric => {
      // Page groups in batches so every bar and value remains readable.
      for (let first = 0; first < groups.length; first += 5) {
        const batch = groups.slice(first, first + 5)
        const series = batch.map(group => group.periods.map(period => period[metric.key]?.value))
        const values = series.flat().filter(Number.isFinite)
        const min = Math.min(0,...values), max = Math.max(0,...values)
        const x = value => 180 + (value - min) * (width - 300) / (max - min || 1)
        doc.addPage()
        doc.setTextColor('#111827')
        doc.setFontSize(17)
        doc.text(metric.label,32,36)
        doc.setFontSize(10)
        effective.forEach((range,i) => {
          doc.setFillColor(periodColors[i])
          doc.rect(32,53 + i * 15,9,9,'F')
          doc.text('Period ' + (i+1) + '  ' + (range ? range.start + ' to ' + range.end : 'No completed dates'),48,61 + i * 15)
        })
        doc.setDrawColor('#9ca3af')
        doc.line(x(0),108,x(0),110 + batch.length * 78)
        batch.forEach((group,row) => {
          const top = 128 + row * 78
          doc.text(doc.splitTextToSize(group.label,132),32,top)
          series[row].forEach((value,index) => {
            const y = top + index * 17
            if (!Number.isFinite(value)) return
            doc.setFillColor(periodColors[index])
            doc.rect(Math.min(x(0),x(value)),y - 9,Math.max(1,Math.abs(x(value) - x(0))),10,'F')
            doc.text(formatComparisonValue(value,metric),x(value) + (value < 0 ? -4 : 4),y,
              { align:value < 0 ? 'right' : 'left' })
          })
        })
      }
    })
  } })
}
