import { parseSchedule } from './adpSchedule.js'
import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist/legacy/build/pdf.mjs'
import worker from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = worker

export async function readAdpSchedule(file, location, week) {
  if (!/\.pdf$/i.test(file.name) || file.size > 5 * 1024 * 1024) throw Error('Choose an ADP schedule PDF under 5 MB.')
  const task = getDocument({ data: await file.arrayBuffer(), isEvalSupported: false,
    disableFontFace: true, useSystemFonts: false, stopAtErrors: true })
  try {
    const document = await task.promise
    if (document.numPages !== 1) throw Error('Select a one-page schedule for a single site and week.')
    const page = await document.getPage(1)
    const { items } = await page.getTextContent()
    return parseSchedule(items, location, week)
  } finally {
    await task.destroy()
  }
}
