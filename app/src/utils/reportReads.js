// Only these reports consume the shared Daily Log result. Other reports own their reads.
export function needsDailyLogs(report) {
  return ['team', 'daily', 'dow'].includes(report)
}

export async function budgetFallbackInputs(authority, hasDates, checkpoints, daily) {
  if (!hasDates || authority?.enabled) return [{ rows: [] }, { rows: [] }]
  const read = async (load, error) => {
    try { return { rows: await load() } }
    catch { return { rows: [], error } }
  }
  return Promise.all([
    read(checkpoints, 'Financial MTD checkpoints unavailable. Showing available Budget data.'),
    read(daily, 'Daily POS metrics are unavailable.'),
  ])
}
