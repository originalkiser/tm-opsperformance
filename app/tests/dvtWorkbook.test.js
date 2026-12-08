import test from 'node:test'
import assert from 'node:assert/strict'
import JSZip from 'jszip'
import { readDvtSourceTime } from '../src/utils/dvtWorkbook.js'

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
