// Only skip a contiguous, exact worksheet prefix returned for this file.
export function uploadPlan(sites, saved = {}) {
  const invalid = () => { throw new Error('Saved DVT rows do not match this workbook. Stop and review the staged import.') }
  if (!saved || typeof saved !== 'object' || Array.isArray(saved) ||
    Object.keys(saved).some(code => !sites.some(site => site.code === code))) invalid()
  return sites.map(({ code, periods }) => {
    if (!Object.hasOwn(saved, code)) return 0
    const { rows, dates, grains } = saved[code] ?? {}
    if (![rows, dates, grains].every(Array.isArray) || rows.length !== dates.length ||
      rows.length !== grains.length || rows.length > periods.length) invalid()
    for (let i = 0; i < rows.length; i++) {
      const period = periods[i]
      if (period.row !== rows[i] || period.date !== dates[i] || period.grain !== grains[i]) invalid()
    }
    return rows.length
  })
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

// One write at a time. Rest between requests instead of replaying timed-out
// writes. A fresh begin_upload always rechecks the committed coordinates.
export async function stagePeriods(draft, sites, request, progress, {
  sleep = wait, now = Date.now,
} = {}) {
  const offsets = uploadPlan(sites, draft.saved)
  const total = sites.reduce((sum, site) => sum + site.periods.length, 0)
  let done = offsets.reduce((sum, value) => sum + value, 0)
  let size = 250
  let slow = 0
  let rested = false
  for (const [index, site] of sites.entries()) {
    let offset = offsets[index]
    while (offset < site.periods.length) {
      const periods = site.periods.slice(offset, offset + size)
      const label = 'Site ' + site.code + ' (' + (index + 1) + '/' + sites.length + ')'
      progress(label + ' · ' + done + ' of ' + total + ' records saved')
      const start = now()
      try {
        await request('batch', { id: draft.id, site: site.code, periods })
      } catch (error) {
        throw new Error(label + ' interrupted. ' + error.message +
          ' When service recovers, use Import DVT with the same unchanged file to check what was saved.')
      }
      const elapsed = now() - start
      done += periods.length
      offset += periods.length
      slow = elapsed >= 3000 ? slow + 1 : 0
      // Only rest after an acknowledged save. Never replay an uncertain write.
      if (!rested && (elapsed >= 10000 || slow >= 3)) {
        rested = true
        size = 125
        slow = 0
        progress(done + ' of ' + total + ' records saved. Waiting 30 seconds for the database before continuing…')
        await sleep(30000)
        continue
      }
      if (rested && elapsed >= 3000) {
        throw new Error('Upload paused after ' + done + ' records because the database is responding slowly. ' +
          'Wait for recovery, then use Import DVT with the same unchanged file.')
      }
      if (elapsed >= 1500) size = 125
      // Leave breathing room before the next request, including comparison.
      await sleep(Math.min(5000, Math.max(500, elapsed)))
    }
  }
}
