// A correction to a legacy entry can leave its unknown author blank.
export const requiresDailyName = entry => !entry || !!entry.completed_by_name
export const missingDailyName = (entry, form) =>
  requiresDailyName(entry) && !String(form.completed_by_name ?? '').trim()
