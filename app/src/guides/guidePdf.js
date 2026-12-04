import { jsPDF } from 'jspdf'
import autoTable from 'jspdf-autotable'
import { contentBlocks, guideContents, plainText } from './guideModel.js'

const navy = '#10233f'
const teal = '#126b66'
const margin = 17

function printable(value) {
  return plainText(value).replace(/[‘’]/g, "'").replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-').replaceAll('→', '>').replaceAll('≥', '>=').replaceAll('≤', '<=')
    .replaceAll('≠', '!=').replaceAll('÷', '/').replaceAll('×', 'x')
    .replace(/[^\x20-\x7e\xa0-\xff]/g, '')
}

async function screenshot(url) {
  const response = await fetch(url)
  if (!response.ok) throw new Error('A guide screenshot could not be loaded. Try downloading again.')
  return new Uint8Array(await response.arrayBuffer())
}

export async function createGuidePdf(guide, loadScreenshot = screenshot) {
  const pdf = new jsPDF({ unit: 'mm', format: 'letter', compress: true })
  const { title, release, training, sections, controls } = guide
  const width = pdf.internal.pageSize.getWidth()
  const height = pdf.internal.pageSize.getHeight()
  const bodyWidth = width - margin * 2
  const bodyEnd = height - 18
  const contents = []
  let y = 21
  pdf.setProperties({ title: `TM Ops | ${title}`, subject: release.applicationRelease, creator: 'TM Ops' })

  function page() {
    pdf.addPage()
    y = 21
  }

  function room(amount) {
    if (y + amount > bodyEnd) page()
  }

  function write(value, { size = 10, color = navy, bold = false, indent = 0 } = {}) {
    pdf.setFont('helvetica', bold ? 'bold' : 'normal').setFontSize(size).setTextColor(color)
    const spacing = size * 0.44
    for (const line of pdf.splitTextToSize(printable(value), bodyWidth - indent)) {
      room(spacing)
      pdf.text(line, margin + indent, y)
      y += spacing
    }
    y += 2
  }

  function heading(name) {
    room(22)
    contents.push({ title: name, pageNumber: pdf.getNumberOfPages(), y })
    write(name, { size: 16, bold: true, color: teal })
  }

  function table(head, body, columnStyles) {
    autoTable(pdf, {
      head: [head.map(printable)], body: body.map(row => row.map(printable)),
      startY: y, margin: { top: 18, bottom: 19, left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: 2, overflow: 'linebreak', textColor: navy },
      headStyles: { fillColor: navy, textColor: '#ffffff' },
      alternateRowStyles: { fillColor: '#eef6f6' }, columnStyles, rowPageBreak: 'avoid',
    })
    y = pdf.lastAutoTable.finalY + 6
  }

  // Reserve enough linked contents pages for the current guide.
  const rowsPerColumn = 22
  const entriesPerPage = rowsPerColumn * 2
  const contentsPages = Math.ceil(guideContents(guide).length / entriesPerPage)
  for (let i = 0; i < contentsPages; i++) page()
  heading("What's New")
  release.whatsNew.forEach(text => write('- ' + text))
  for (const task of training) {
    page()
    heading(task.title)
    task.steps.forEach((step, index) => write(`${index + 1}. ${step}`))
    const image = await loadScreenshot(task.imageUrl)
    const properties = pdf.getImageProperties(image)
    const scale = Math.min(bodyWidth / properties.width, 125 / properties.height)
    const w = properties.width * scale
    const h = properties.height * scale
    room(h + 16 + task.notes.length * 7)
    pdf.addImage(image, 'JPEG', margin, y, w, h)
    task.notes.forEach(({ x, y: top }, index) => {
      const cx = margin + x / 100 * w
      const cy = y + top / 100 * h
      pdf.setFillColor(navy).setDrawColor('#ffffff').circle(cx, cy, 3.3, 'FD')
      pdf.setFont('helvetica', 'bold').setFontSize(9).setTextColor('#ffffff').text(String(index + 1), cx, cy + 1.1, { align: 'center' })
    })
    y += h + 7
    task.notes.forEach((note, index) => write(`${index + 1}. ${note.label}`, { size: 9 }))
  }

  page()
  for (const section of sections) {
    heading(section.title)
    for (const { type, items } of contentBlocks(section.lines)) {
      if (type === 'table') table(items[0], items.slice(1))
      else items.forEach(item => write(type === 'list' ? '- ' + item : item))
    }
  }

  page()
  heading('Alphabetical control index')
  table(['Control', 'Navigation context'], controls.map(row => [row.label, row.locations.join(' / ')]),
    { 0: { cellWidth: 65 } })

  const columnWidth = bodyWidth / 2
  for (let index = 0; index < contentsPages; index++) {
    pdf.setPage(index + 1)
    y = 24
    write('TM Ops | Help & Training', { size: 13, color: teal, bold: true })
    write(title, { size: 25, bold: true })
    write(`Guide v${release.version} | ${release.applicationRelease}`)
    if (release.applicationCommit) write(`Application commit ${release.applicationCommit}`, { size: 8 })
    y += 5
    write(index ? 'Contents (continued)' : 'Contents', { size: 16, bold: true })
    const entries = contents.slice(index * entriesPerPage, (index + 1) * entriesPerPage)
    for (const [position, item] of entries.entries()) {
      const x = margin + Math.floor(position / rowsPerColumn) * columnWidth
      const top = y + position % rowsPerColumn * 8
      pdf.setTextColor(teal).setFont('helvetica', 'normal').setFontSize(9)
      const label = pdf.splitTextToSize(printable(item.title), columnWidth - 13)
      pdf.text(label, x, top, { lineHeightFactor: 1 })
      pdf.text(String(item.pageNumber), x + columnWidth - 5, top, { align: 'right' })
      pdf.link(x, top - 4, columnWidth - 3, 8, { pageNumber: item.pageNumber, top: item.y - 7 })
    }
  }

  const pages = pdf.getNumberOfPages()
  for (let index = 1; index <= pages; index++) {
    pdf.setPage(index)
    pdf.setDrawColor('#9ab8b5').line(margin, height - 13, width - margin, height - 13)
    pdf.setTextColor(navy).setFont('helvetica', 'normal').setFontSize(8)
    pdf.text(`TM Ops | ${title} | v${release.version}`, margin, height - 8)
    pdf.text(`${index} / ${pages}`, width - margin, height - 8, { align: 'right' })
  }
  return pdf
}
