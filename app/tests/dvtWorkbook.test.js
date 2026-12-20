import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { siteHeaders } from '../src/utils/dvtLayout.js'
import { parseDvtWorkbook, readDvtSourceTime } from '../src/utils/dvtWorkbook.js'

async function workbook(modified) {
  const zip = new JSZip()
  zip.file('docProps/core.xml', '<coreProperties xmlns:dcterms="http://purl.org/dc/terms/">' +
    (modified == null ? '' : `<dcterms:modified>${modified}</dcterms:modified>`) + '</coreProperties>')
  return zip.generateAsync({ type: 'arraybuffer' })
}

test('reads the complete saved UTC timestamp from Excel workbook metadata', async () => {
  assert.equal(await readDvtSourceTime(await workbook('2026-01-01T14:05:41Z')), '2026-01-01T14:05:41.000Z')
})

test('rejects an absent, ambiguous, or future workbook timestamp', async () => {
  for (const value of [null, '2026-01-01T14:05', '2099-01-01T14:05:41Z']) {
    await assert.rejects(readDvtSourceTime(await workbook(value)), /Download in SharePoint/)
  }
})

const requiredTabs = ['9999-Fixture', 'DATA', 'Weekly Recap', 'Mid-Day Stats', 'Weekend Push', 'ReviewResponseFeed', 'Finance-Credit&Cash']
async function tabsWorkbook(names, hidden = null) {
  const zip = new JSZip()
  zip.file('xl/workbook.xml', '<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>' +
    names.map((name, i) => `<sheet name="${name.replaceAll('&', '&amp;')}" r:id="rId${i + 1}"${name === hidden ? ' state="hidden"' : ''}/>`).join('') +
    '</sheets></workbook>')
  zip.file('xl/_rels/workbook.xml.rels', '<Relationships>' +
    names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
    '</Relationships>')
  return zip.generateAsync({ type: 'arraybuffer' })
}
const parseTabs = async (names, hidden) => parseDvtWorkbook(await tabsWorkbook(names, hidden), '2026-12-17', ['9999'])

test('original and optional Last7Days workbooks both reach required DATA validation', async () => {
  for (const names of [requiredTabs, [...requiredTabs, 'Last7Days']]) {
    await assert.rejects(parseTabs(names), /Missing workbook part xl\/worksheets\/sheet2.xml/)
  }
})

test('Last7Days does not relax the required-sheet or unknown-sheet checks', async () => {
  await assert.rejects(parseTabs([...requiredTabs, 'Last7Days', 'Unexpected']), /Added: Unexpected; missing: none/)
  await assert.rejects(parseTabs([...requiredTabs.filter(name => name !== 'DATA'), 'Last7Days']), /Added: none; missing: DATA/)
  await assert.rejects(parseTabs([...requiredTabs, 'Last7Days', '9998-New']), /Unexpected DVT site roster/)
})

test('hidden and duplicate optional sheets remain invalid', async () => {
  await assert.rejects(parseTabs([...requiredTabs, 'Last7Days'], 'Last7Days'), /Unexpected duplicate or hidden workbook tab/)
  await assert.rejects(parseTabs([...requiredTabs, 'Last7Days', 'Last7Days']), /Unexpected duplicate or hidden workbook tab/)
})

test('full workbook fills blanks only in reported periods and present metric columns', async () => {
  const zip = await JSZip.loadAsync(await tabsWorkbook(requiredTabs))
  const row = (r, entries) => '<row r="' + r + '">' + Object.entries(entries).map(([col, value]) =>
    `<c r="${col}${r}" t="${typeof value === 'number' ? 'n' : 'str'}"><v>${String(value).replaceAll('&','&amp;')}</v></c>`
  ).join('') + '</row>'
  const sheet = (i, content) => zip.file(`xl/worksheets/sheet${i}.xml`, '<worksheet>' + content + '</worksheet>')
  const headers = { ...siteHeaders }
  delete headers.DU
  sheet(1, row(2, { B: '9999', C: 44776 }) + row(23, headers) +
    row(24, { A: 44773, T: 8 }) +
    row(43, { A: 44774, H: 3, F: '   ', G: 3, I: 'invalid' }).replace('</row>',
      '<c r="T43" t="str"><f>IF(1,"",0)</f><v/></c><c r="J43" t="e"><v>#REF!</v></c></row>') +
    row(44, { A: 44775, DW: 12 }) + row(45, { A: 44776 }))
  sheet(2, row(1, { B: 'Site #', F: 'Take Over Date' }) + row(2, { A: '9999-Fixture', B: '9999', F: 44774 }))
  sheet(6, row(10, { A: '9999', B: 44774, I: 5 }))
  const workbook = await parseDvtWorkbook(await zip.generateAsync({ type: 'arraybuffer' }), '2026-12-17', ['9999'])
  const periods = workbook.sites[0].periods
  assert.deepEqual(periods.map(p => p.row), [24, 43])
  assert.equal(periods[0].values.H, '0')
  const { values, invalid } = periods[1]
  assert.deepEqual([values.C, values.F, values.G, values.H, values.T], ['0', '0', '3', '3', '0'])
  assert.deepEqual(invalid, ['I', 'J'])
  for (const key of ['I', 'J', 'DU', 'DX']) assert.equal(Object.hasOwn(values, key), false)
})
