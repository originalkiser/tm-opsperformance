// Lower bounds for orange, yellow, light green and green. Ratios use snapshot units.
export const marketTargets = {
  retailMix: [0.35, 0.40, 0.45, 0.50],
  p_mix: [0.45, 0.50, 0.55, 0.60],
  comparison: [-0.10, -0.05, -0.02, 0],
  netDaily: [0, 1, 1.5, 2],
  conversion: [0.07, 0.08, 0.09, 0.10],
  growth: [-0.02, -0.01, -0.005, 0],
  rating: [4.5, 4.6, 4.7, 4.8],
}

// Share of the hourly labor budget used, where lower is better: green through 100%, yellow through 102%, then red.
export const laborLimits = { green: 1, yellow: 1.02 }

export function marketBand(key, value, sites = 1) {
  if (key === 'hourlyUsed') {
    if (!Number.isFinite(value)) return null
    return value <= laborLimits.green ? 4 : value <= laborLimits.yellow ? 2 : 0
  }
  const limits = marketTargets[key]
  if (!limits || !Number.isFinite(value) || sites < 1) return null
  const perSite = key === 'netDaily' ? value / sites : value
  return limits.filter(limit => limit === 0 && limits[3] === 0 ? perSite > 0 : perSite >= limit).length
}

// Performance reports carry both raw member growth and a percentage.
// Only the percentage is comparable to the meeting growth target.
export function performanceBand(key, value, sites = 1) {
  if (key === 'growth') return null
  const target = key === 'memberGrowthPct' ? 'growth' : key === 'netNewDaily' ? 'netDaily' : key
  return marketBand(target, value, sites)
}
