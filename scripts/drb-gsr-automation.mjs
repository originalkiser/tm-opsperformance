import { execFile } from 'node:child_process'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { parseDailyDrb } from '../app/src/utils/dailyPosImport.js'
import { readWorkbookSheets } from '../app/src/utils/drbWorkbook.js'
import { fileDigest, posDocument } from '../app/src/utils/posImportStorage.js'

const run = promisify(execFile)
const [mode, path] = process.argv.slice(2)

async function prepare(file) {
  if (!/\.xlsx$/i.test(file) || (await stat(file)).size > 10_000_000) throw new Error('Choose an XLSX workbook up to 10 MB.')
  const bytes = await readFile(file)
  const sheets = await readWorkbookSheets(bytes)
  const rows = parseDailyDrb(sheets, basename(file))
  const day = rows[0]?.businessDate
  if (!day || day < '2026-11-01' || rows.length !== 13 || new Set(rows.map(row => row.siteCode)).size !== 13
    || rows.some(row => !row.siteCode || row.businessDate !== day || !row.metrics || !row.reportMetrics)) {
    throw new Error('Expected 13 operating DRB sites with usable records for one business date.')
  }
  const [headers, values] = sheets.find(sheet => sheet.name === 'Options').rows
  const option = label => String(values[headers.findIndex(value => String(value).trim() === label)] ?? '').trim()
  if (!/\s12:00(?::00)?\s*AM$/i.test(option('Start Date')) || !/\s11:59(?::00)?\s*PM$/i.test(option('End Date'))) {
    throw new Error('Workbook does not cover the full DRB business day.')
  }
  return {
    p_file_name: basename(file), p_sha: await fileDigest(bytes), p_day: day,
    p_rows: rows.sort((a, b) => a.siteCode.localeCompare(b.siteCode))
      .map(row => ({ sourceId: row.sourceId, document: posDocument(row) })),
  }
}

async function submit(payload) {
  const project = process.env.TM_OPS_SUPABASE_URL
  const publishable = process.env.TM_OPS_SUPABASE_PUBLISHABLE_KEY
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co\/?$/.test(project || '') || !/^sb_publishable_[\w-]+$/.test(publishable || '')) {
    throw new Error('Set an explicit Supabase project URL and publishable API key.')
  }
  const origin = new URL(project).origin
  const service = 'TM Ops DRB GSR Automation ' + new URL(origin).hostname
  let token
  try {
    const result = await run('/usr/bin/security', ['find-generic-password', '-s', service, '-w'], { timeout: 10_000 })
    token = result.stdout.trim()
  } catch {
    throw new Error('The DRB automation credential is missing or inaccessible in macOS Keychain.')
  }
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('The DRB automation credential has an invalid format.')
  const body = JSON.stringify({ ...payload, p_token: token })
  const url = origin + '/rest/v1/rpc/pos_drb_automation_save'
  for (let attempt = 1; attempt <= 4; attempt++) {
    let response
    try {
      response = await fetch(url, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(30_000),
        headers: { apikey: publishable, 'Content-Type': 'application/json' }, body,
      })
      if (response.ok) return await response.json()
    } catch {
      response = null
      if (attempt === 4) throw new Error('The DRB import service could not be reached after retries.')
    }
    if (response && response.status !== 429 && response.status < 500) {
      throw new Error('DRB automation request rejected (HTTP ' + response.status + '). Check access and the approved workbook.')
    }
    if (attempt === 4) throw new Error('The DRB import service did not respond successfully after retries.')
    await delay(attempt * 5000)
  }
}

try {
  if (!['--validate', '--submit'].includes(mode) || !path) throw new Error('Use --validate or --submit followed by the workbook path.')
  const payload = await prepare(path)
  if (mode === '--validate') {
    console.log(JSON.stringify({ businessDate: payload.p_day, locations: payload.p_rows.length, sha256: payload.p_sha }))
  } else {
    const outcome = await submit(payload)
    console.log(JSON.stringify(outcome))
    if (!['Saved', 'Already imported'].includes(outcome.status)) process.exitCode = 2
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
