import { useDisplayAuth } from '../contexts/AuthContext'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { combineSitePerformanceDvtMetrics, officialDailyPerformance, sitePerformanceDvtMetrics } from '../utils/dvtMetricAuthority'
import useBudgetPerformance from '../hooks/useBudgetPerformance'
import BudgetSourceNote from './BudgetSourceNote'
import { useState, useMemo } from 'react'
import { employeeDeltasByDay, hourlyDeltasByDay } from '../utils/logMath'
import { pmixCls, convCls, pmixHex, convHex } from '../utils/metricColors'
import { fmtNum } from '../utils/format'
import { toInt, pct, pctN, agg } from '../utils/insightsHelpers'
import { exportCsv, exportXlsx, exportPdf } from '../utils/exportTable'
import { fmtDateRange } from './DateSelector'
import MiniChart from './MiniChart'
import ExportMenu from './ExportMenu'
import HourlyStackedChart, { REDEMPTIONS_COLOR, SALES_COLOR, OPP_COLOR } from './HourlyStackedChart'
import { TIME_SLOTS } from './DailyLogTable'

const DOW_FULL  = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const DOW_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
const DOW_ORDER = [1, 2, 3, 4, 5, 6, 0] // Mon–Sun display order

const TEAL   = '#8ECFCB'
const ORANGE = '#ea580c'

function ChevronIcon({ open }) {
  return (
    <svg viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 transition-transform ${open ? '' : '-rotate-90'}`}>
      <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd"/>
    </svg>
  )
}

export default function DayOfWeekSection({ logs, locations, dark, dateRange, showAllHourlyDays = false }) {
  const { profile } = useDisplayAuth()
  const { data: authority, error } = useSitePerformanceDvt(locations, dateRange, profile?.id)
  const dvt = authority?.enabled ? authority : null
  const source = useBudgetPerformance(logs, locations, dateRange)
  const [showTotals, setShowTotals]   = useState(false)
  const [expandedDow, setExpandedDow] = useState(null)
  const [expandedShops, setExpandedShops] = useState(new Set())

  const toggleShop = (key) => {
    setExpandedShops(prev => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const { dowStats, shopDowStats, empDowStats, hourlyDowRaw, hourlyAllRaw, dowDates, totalDates } = useMemo(() => {
    if (!logs.length && !source.daily.length && !dvt) return { dowStats: {}, shopDowStats: {}, empDowStats: {}, hourlyDowRaw: {}, hourlyAllRaw: {}, dowDates: {}, totalDates: 0 }

    // Group raw hourly rows by location+date for employee delta calc
    const locDateGroups = {}
    logs.forEach(r => {
      const key = `${r.location_id}::${r.log_date}`
      if (!locDateGroups[key]) locDateGroups[key] = []
      locDateGroups[key].push(r)
    })

    // One row per (location, date) for shop-level aggregation
    const legacyDays = new Map(source.daily.map(row => [row.location_id + ':' + row.log_date, row]))
    const dates = dvt ? [...new Set([...source.daily.map(row => row.log_date),
      ...officialDailyPerformance(dvt, locations.map(site => site.id), dateRange).keys()])] : []
    const dayTotals = dvt ? locations.flatMap(site => {
      const series = officialDailyPerformance(dvt, [site.id], dateRange)
      return dates.map(date => ({
        ...legacyDays.get(site.id + ':' + date), location_id: site.id, log_date: date,
        dvt: series.get(date) ?? sitePerformanceDvtMetrics(undefined, { start: date, end: date }),
      }))
    }) : source.daily

    // Count unique dates per DOW
    const dowDates = {}
    dayTotals.forEach(r => {
      const dow = new Date(r.log_date + 'T00:00:00').getDay()
      if (!dowDates[dow]) dowDates[dow] = new Set()
      dowDates[dow].add(r.log_date)
    })

    // Accumulate shop-level totals by (dow, locId)
    const shopDowRaw = {}
    dayTotals.forEach(r => {
      const dow = new Date(r.log_date + 'T00:00:00').getDay()
      const key = `${dow}::${r.location_id}`
      if (!shopDowRaw[key]) {
        shopDowRaw[key] = { dow, locId: r.location_id, tw: 0, mw: 0, ms: 0, opp: 0, gr: 0, btr: 0, bst: 0, activity: [], dates: new Set() }
      }
      const t = shopDowRaw[key]
      t.tw  += toInt(r.total_washes);    t.mw  += toInt(r.member_washes)
      t.ms  += toInt(r.memberships_sold); t.opp += toInt(r.opportunities)
      t.gr = t.gr == null || r.google_reviews == null ? null : t.gr + toInt(r.google_reviews);  t.btr += toInt(r.better); t.bst += toInt(r.best)
      t.activity.push(r)
      t.dates.add(r.log_date)
    })

    // Aggregate across shops → DOW totals
    const dowRaw = {}
    Object.values(shopDowRaw).forEach(s => {
      if (!dowRaw[s.dow]) dowRaw[s.dow] = { tw: 0, mw: 0, ms: 0, opp: 0, gr: 0, btr: 0, bst: 0, activity: [] }
      const t = dowRaw[s.dow]
      t.activity.push(...s.activity)
      t.tw += s.tw; t.mw += s.mw; t.ms += s.ms; t.opp += s.opp
      t.gr = t.gr == null || s.gr == null ? null : t.gr + s.gr; t.btr += s.btr; t.bst += s.bst
    })

    const makeStat = (raw, count) => {
      const n = Math.max(count, 1)
      const ratios = agg(raw.activity)
      const official = dvt && combineSitePerformanceDvtMetrics(raw.activity.map(row => row.dvt))
      const tw = official ? official.tw.value : raw.tw
      const mw = official ? official.mw.value : raw.mw
      const ms = official ? official.ms.value : raw.ms
      const pmix = official ? official.p_mix.value == null ? null : official.p_mix.value * 100 : ratios.pmixN
      const conversion = official ? official.conversion.value == null ? null : official.conversion.value * 100 : ratios.convN
      const avg = (value, metric) => value == null || (official && metric.status !== 'complete') ? null : Math.round(value / n)
      return {
        ...raw,
        count:      n,
        tw, mw, ms, gr: official ? official.gr.value : raw.gr,
        avgTw:      avg(tw, official?.tw),
        avgMw:      avg(mw, official?.mw),
        avgMs:      avg(ms, official?.ms),
        avgGr:      avg(official ? official.gr.value : raw.gr, official?.gr),
        p_mix: official ? pmix == null ? '' : pmix.toFixed(1) + '%' : ratios.p_mix, conversion: official ? conversion == null ? '' : conversion.toFixed(1) + '%' : ratios.conversion, pmixN: pmix, convN: conversion,
      }
    }

    const dowStats = {}
    Object.entries(dowRaw).forEach(([dow, raw]) => {
      dowStats[dow] = makeStat(raw, dowDates[dow]?.size || 1)
    })

    const shopDowStats = {}
    Object.entries(shopDowRaw).forEach(([key, raw]) => {
      shopDowStats[key] = makeStat(raw, raw.dates.size)
    })

    // Employee deltas accumulated by (dow, locId, empName), and hourly deltas
    // accumulated by (dow, time_slot) and by (time_slot) alone (all days combined).
    const empAccum      = {}
    const hourlyDowRaw  = {}
    const hourlyAllRaw  = {}
    Object.entries(locDateGroups).forEach(([locDateKey, rows]) => {
      const colonIdx = locDateKey.indexOf('::')
      const locId    = locDateKey.slice(0, colonIdx)
      const date     = locDateKey.slice(colonIdx + 2)
      const dow      = new Date(date + 'T00:00:00').getDay()
      const deltas   = employeeDeltasByDay(rows)
      Object.entries(deltas).forEach(([name, d]) => {
        const eKey = `${dow}::${locId}::${name.toLowerCase()}`
        if (!empAccum[eKey]) {
          empAccum[eKey] = {
            dow, locId, name,
            tw: 0, mw: 0, basic: 0, good: 0, btr: 0, bst: 0,
            dates: new Set(),
          }
        }
        const e = empAccum[eKey]
        e.tw    += d.total_washes;   e.mw  += d.member_washes
        e.basic += d.basic; e.good += d.good
        e.btr   += d.better;         e.bst  += d.best
        e.dates.add(date)
      })

      const loc     = locations.find(l => l.id === locId)
      const formula = loc?.opportunities_formula
      hourlyDeltasByDay(rows).forEach(h => {
        const ms  = h.basic + h.good + h.better + h.best
        const opp = formula === 'simple'
          ? Math.max(0, h.total_washes - h.member_washes)
          : Math.max(0, h.total_washes - h.member_washes + ms)

        const dowKey = `${dow}::${h.time_slot}`
        if (!hourlyDowRaw[dowKey]) hourlyDowRaw[dowKey] = { tw: 0, mw: 0, ms: 0, opp: 0 }
        hourlyDowRaw[dowKey].tw += h.total_washes; hourlyDowRaw[dowKey].mw += h.member_washes
        hourlyDowRaw[dowKey].ms += ms;             hourlyDowRaw[dowKey].opp += opp

        if (!hourlyAllRaw[h.time_slot]) hourlyAllRaw[h.time_slot] = { tw: 0, mw: 0, ms: 0, opp: 0 }
        hourlyAllRaw[h.time_slot].tw += h.total_washes; hourlyAllRaw[h.time_slot].mw += h.member_washes
        hourlyAllRaw[h.time_slot].ms += ms;             hourlyAllRaw[h.time_slot].opp += opp
      })
    })

    const empDowStats = {}
    Object.entries(empAccum).forEach(([key, e]) => {
      const ms  = e.basic + e.good + e.btr + e.bst
      const loc = locations.find(l => l.id === e.locId)
      const formula = loc?.opportunities_formula
      const opp = formula === 'simple'
        ? Math.max(0, e.tw - e.mw)
        : Math.max(0, e.tw - e.mw + ms)
      const n = Math.max(e.dates.size, 1)
      empDowStats[key] = {
        ...e, ms, opp,
        site:       loc?.name || e.locId,
        count:      n,
        avgMs:      Math.round(ms / n),
        p_mix:      pct(e.btr + e.bst, ms),
        conversion: pct(ms, opp),
        pmixN:      pctN(e.btr + e.bst, ms),
        convN:      pctN(ms, opp),
      }
    })

    const totalDates = new Set(dayTotals.map(r => r.log_date)).size

    return { dowStats, shopDowStats, empDowStats, hourlyDowRaw, hourlyAllRaw, dowDates, totalDates }
  }, [source.daily, logs, locations, dvt, dateRange])

  const navyColor = dark ? '#D6E4F0' : '#1A3555'

  const chartData = DOW_ORDER.map(dow => {
    const s = dowStats[dow]
    if (!s) return { label: DOW_SHORT[dow], tw: null, ms: null, mw: null, gr: null, conversion: null, pmix: null }
    return {
      label:      DOW_SHORT[dow],
      tw:         showTotals ? s.tw  : s.avgTw,
      ms:         showTotals ? s.ms  : s.avgMs,
      mw:         showTotals ? s.mw  : s.avgMw,
      gr:         showTotals ? s.gr  : s.avgGr,
      conversion: s.convN,
      pmix:       s.pmixN,
    }
  })

  const prefix = showTotals ? 'Total' : 'Avg'

  // Hourly breakdown: stacked bar chart data, one array of 13 time slots per
  // day of week plus one "all days combined" rollup — divided by the same
  // date counts used for the Averages toggle above.
  const hourlyRowFor = (raw, n = 1) => {
    const div = showTotals ? 1 : Math.max(n, 1)
    return {
      tw:  Math.round((raw?.tw  || 0) / div),
      mw:  Math.round((raw?.mw  || 0) / div),
      ms:  Math.round((raw?.ms  || 0) / div),
      opp: Math.round((raw?.opp || 0) / div),
    }
  }

  const hourlyAllChartData = TIME_SLOTS.map(slot => ({
    label: slot.label,
    ...hourlyRowFor(hourlyAllRaw[slot.value], totalDates),
  }))

  const hourlyDowChartData = {}
  DOW_ORDER.forEach(dow => {
    hourlyDowChartData[dow] = TIME_SLOTS.map(slot => ({
      label: slot.label,
      ...hourlyRowFor(hourlyDowRaw[`${dow}::${slot.value}`], dowDates[dow]?.size),
    }))
  })

  // Export spec for DOW summary table
  const exportRows = DOW_ORDER
    .filter(dow => dowStats[dow])
    .map(dow => {
      const s = dowStats[dow]
      return [
        DOW_FULL[dow],
        showTotals ? s.tw : s.avgTw,
        showTotals ? s.ms : s.avgMs,
        showTotals ? s.gr : s.avgGr,
        s.conversion,
        s.p_mix,
        s.count,
      ]
    })

  const exportSpec = {
    filename: `day-of-week_${dateRange.start}_to_${dateRange.end}`,
    title:    'Day of Week Performance',
    subtitle: `${showTotals ? 'Totals' : 'Averages'} — ${fmtDateRange(dateRange.start, dateRange.end)}`,
    columns: [
      { label: 'Day',               type: 'text' },
      { label: `${prefix} TW`,      type: 'num'  },
      { label: `${prefix} MS`,      type: 'num'  },
      { label: `${prefix} Google`,  type: 'num'  },
      { label: 'Conversion',        type: 'conv' },
      { label: 'P-Mix',             type: 'pmix' },
      { label: '# Days',            type: 'num'  },
    ],
    rows: exportRows,
  }

  // Export spec for the hourly breakdown table (all days combined)
  const exportHourlySpec = {
    filename: `hourly-breakdown_${dateRange.start}_to_${dateRange.end}`,
    title:    'Hourly Breakdown — All Days Combined',
    subtitle: `${showTotals ? 'Totals' : 'Averages'} — ${fmtDateRange(dateRange.start, dateRange.end)}`,
    columns: [
      { label: 'Hour',                     type: 'text' },
      { label: `${prefix} Total Washes`,   type: 'num'  },
      { label: `${prefix} Redemptions`,    type: 'num'  },
      { label: `${prefix} Opportunities`,  type: 'num'  },
      { label: `${prefix} Sales`,          type: 'num'  },
    ],
    rows: hourlyAllChartData.map(r => [r.label, r.tw, r.mw, r.opp, r.ms]),
  }

  const dailyHourlyCharts = (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
      {DOW_ORDER.filter(dow => showAllHourlyDays || dowStats[dow]).map(dow => (
        <HourlyStackedChart
          key={dow}
          title={`${DOW_FULL[dow]} — ${prefix}`}
          data={hourlyDowChartData[dow]}
          dark={dark}
          height={180}
        />
      ))}
    </div>
  )

  if (locations.length && !authority) return <p role={error ? 'alert' : 'status'}>{error ? 'Reporting source unavailable.' : 'Loading performance…'}</p>
  if (!Object.keys(dowStats).length) return (
    <div className="text-sm text-gray-400 dark:text-tm-dark-muted py-4">
      No data for this period.<BudgetSourceNote source={source} daily />
      {showAllHourlyDays && dailyHourlyCharts}
    </div>
  )

  return (
    <div>
      {dvt ? <p className="text-xs mb-2">Official DVT · {new Date(dvt.source_at).toLocaleString()} · Incomplete coverage can suppress averages. Hourly and employee results retain their existing sources.</p>
        : <BudgetSourceNote source={source} daily />}
      <p className="text-xs text-gray-700 dark:text-gray-200 mb-2">Employee and hourly breakdowns use Daily Logs.</p>
      {/* Avg / Total toggle + export */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div className="flex rounded-lg overflow-hidden border border-gray-200 dark:border-tm-dark-border shadow-sm">
          {[{ label: 'Averages', val: false }, { label: 'Totals', val: true }].map(({ label, val }) => (
            <button
              type="button"
              key={label}
              onClick={() => setShowTotals(val)}
              className={`px-3 py-1.5 text-xs font-brand font-semibold transition-colors border-r last:border-r-0 border-gray-200 dark:border-tm-dark-border
                ${showTotals === val
                  ? 'bg-tm-blue dark:bg-tm-navy text-white'
                  : 'bg-white dark:bg-tm-dark-surface text-gray-500 dark:text-tm-dark-muted hover:text-tm-blue dark:hover:text-white'
                }`}
            >
              {label}
            </button>
          ))}
        </div>
        <ExportMenu items={[
          { label: 'Excel (.xlsx)', run: () => exportXlsx(exportSpec) },
          { label: 'PDF',           run: () => exportPdf(exportSpec)  },
          { label: 'CSV',           run: () => exportCsv(exportSpec)  },
        ]} />
      </div>

      {/* 6 mini charts */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4 mb-6">
        <MiniChart title={`${prefix} Memberships Sold`} data={chartData} dataKey="ms"         color={TEAL}      dark={dark} />
        <MiniChart title="Conversion %"                 data={chartData} dataKey="conversion" color={ORANGE}    dark={dark} type="line" isPct />
        <MiniChart title={`${prefix} Google Reviews`}   data={chartData} dataKey="gr"         color={navyColor} dark={dark} />
        <MiniChart title={`${prefix} Total Washes`}     data={chartData} dataKey="tw"         color={navyColor} dark={dark} />
        <MiniChart title="P-Mix %"                      data={chartData} dataKey="pmix"       color={ORANGE}    dark={dark} type="line" isPct />
        <MiniChart title={`${prefix} Member Washes`}    data={chartData} dataKey="mw"         color={TEAL}      dark={dark} />
      </div>

      {/* Drill-down table */}
      <div role="region" aria-label="Day of week results" tabIndex={0} className="report-table-scroll">
        <table className="report-table text-xs">
          <thead>
            <tr className="bg-tm-blue dark:bg-tm-navy text-white text-left">
              <th data-report-key className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide">Day</th>
              <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">{prefix} Total Washes</th>
              <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">{prefix} Memberships</th>
              <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">{prefix} Google</th>
              <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">Conversion</th>
              <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">P-Mix</th>
              <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number"># Days</th>
            </tr>
          </thead>
          <tbody>
            {DOW_ORDER.map((dow, i) => {
              const s = dowStats[dow]
              if (!s) return null
              const isExpanded = expandedDow === dow
              const shopKeys   = Object.keys(shopDowStats).filter(k => k.startsWith(`${dow}::`))

              return [
                // DOW summary row
                <tr
                  key={`dow-${dow}`}
                  onClick={() => setExpandedDow(isExpanded ? null : dow)}
                  className={`cursor-pointer transition-colors ${i % 2 === 0 ? 'bg-[#f0f9f8] dark:bg-tm-dark-row-alt' : 'bg-white dark:bg-tm-dark-surface'} hover:bg-tm-sky/20 dark:hover:bg-tm-teal/10`}
                >
                  <td data-report-key className="border border-gray-200 dark:border-tm-dark-border px-3 py-2">
                    <div className="flex items-center gap-2">
                      <span className="text-gray-400 dark:text-tm-dark-muted"><ChevronIcon open={isExpanded} /></span>
                      <span className="font-brand font-semibold dark:text-tm-dark-text">{DOW_FULL[dow]}</span>
                    </div>
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center dark:text-tm-dark-text">
                    {fmtNum(showTotals ? s.tw : s.avgTw)}
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center dark:text-tm-dark-text">
                    {fmtNum(showTotals ? s.ms : s.avgMs)}
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center dark:text-tm-dark-text">
                    {fmtNum(showTotals ? s.gr : s.avgGr)}
                  </td>
                  <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center font-semibold ${convCls(s.conversion)}`}>{s.conversion}</td>
                  <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center font-semibold ${pmixCls(s.p_mix)}`}>{s.p_mix}</td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center text-gray-400 dark:text-tm-dark-muted">{s.count}</td>
                </tr>,

                // Expanded: shop rows
                ...(!isExpanded ? [] : shopKeys.map(shopKey => {
                  const ss        = shopDowStats[shopKey]
                  const loc       = locations.find(l => l.id === ss.locId)
                  const locName   = loc?.name || ss.locId
                  const shopExpKey = `${dow}::${ss.locId}`
                  const shopOpen  = expandedShops.has(shopExpKey)
                  const empKeys   = Object.keys(empDowStats).filter(k => k.startsWith(`${dow}::${ss.locId}::`))

                  return [
                    // Shop row
                    <tr
                      key={`shop-${shopKey}`}
                      onClick={() => toggleShop(shopExpKey)}
                      className="bg-tm-sky/10 dark:bg-tm-navy/30 cursor-pointer hover:bg-tm-sky/20 dark:hover:bg-tm-teal/10 transition-colors"
                    >
                      <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 pl-8">
                        <div className="flex items-center gap-2">
                          <span className="text-gray-400 dark:text-tm-dark-muted"><ChevronIcon open={shopOpen} /></span>
                          <span className="font-brand text-tm-blue dark:text-tm-teal font-medium">{locName}</span>
                        </div>
                      </td>
                      <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center text-gray-600 dark:text-tm-dark-text">
                        {fmtNum(showTotals ? ss.tw : ss.avgTw)}
                      </td>
                      <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center text-gray-600 dark:text-tm-dark-text">
                        {fmtNum(showTotals ? ss.ms : ss.avgMs)}
                      </td>
                      <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center text-gray-600 dark:text-tm-dark-text">
                        {fmtNum(showTotals ? ss.gr : ss.avgGr)}
                      </td>
                      <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center font-semibold ${convCls(ss.conversion)}`}>{ss.conversion}</td>
                      <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center font-semibold ${pmixCls(ss.p_mix)}`}>{ss.p_mix}</td>
                      <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center text-gray-400 dark:text-tm-dark-muted">{ss.count}</td>
                    </tr>,

                    // Employee rows
                    ...(!shopOpen ? [] : empKeys.map(empKey => {
                      const e = empDowStats[empKey]
                      return (
                        <tr key={`emp-${empKey}`} className="bg-white dark:bg-tm-dark-surface">
                          <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-1.5 pl-14 text-gray-600 dark:text-tm-dark-muted font-brand">
                            {e.name}
                          </td>
                          <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-1.5 text-center text-gray-500 dark:text-tm-dark-muted">—</td>
                          <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-1.5 text-center dark:text-tm-dark-text">
                            {fmtNum(showTotals ? e.ms : e.avgMs)}
                          </td>
                          <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-1.5 text-center dark:text-tm-dark-text">
                            —
                          </td>
                          <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-1.5 text-center font-semibold ${convCls(e.conversion)}`}>{e.conversion}</td>
                          <td className={`border border-gray-200 dark:border-tm-dark-border px-3 py-1.5 text-center font-semibold ${pmixCls(e.p_mix)}`}>{e.p_mix}</td>
                          <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-1.5 text-center text-gray-400 dark:text-tm-dark-muted">{e.count}</td>
                        </tr>
                      )
                    })),
                  ]
                })),
              ]
            })}
          </tbody>
        </table>
      </div>

      {/* Hourly Breakdown */}
      <div className="mt-8">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h3 className="font-brand font-semibold text-sm text-tm-blue dark:text-tm-teal uppercase tracking-wide">Hourly Breakdown</h3>
            <div className="flex items-center gap-4 mt-1.5 text-[11px] font-brand text-gray-500 dark:text-tm-dark-muted">
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm inline-block ring-1 ring-black/10 dark:ring-white/20" style={{ background: REDEMPTIONS_COLOR }} />Membership Redemptions</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm inline-block ring-1 ring-black/10 dark:ring-white/20" style={{ background: OPP_COLOR }} />Opportunities</span>
              <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm inline-block ring-1 ring-black/10 dark:ring-white/20" style={{ background: SALES_COLOR }} />Sales</span>
              <span>· number above bar = {prefix.toLowerCase()} total washes</span>
            </div>
          </div>
          <ExportMenu items={[
            { label: 'Excel (.xlsx)', run: () => exportXlsx(exportHourlySpec) },
            { label: 'PDF',           run: () => exportPdf(exportHourlySpec)  },
            { label: 'CSV',           run: () => exportCsv(exportHourlySpec)  },
          ]} />
        </div>

        <div className="mb-4">
          <HourlyStackedChart title={`All Days Combined — ${prefix}`} data={hourlyAllChartData} dark={dark} />
        </div>

        {dailyHourlyCharts}

        {/* Hourly table — all days combined */}
        <div role="region" aria-label="Day of week detail" tabIndex={0} className="report-table-scroll">
          <table className="report-table">
            <thead>
              <tr className="bg-tm-blue dark:bg-tm-navy text-white text-left">
                <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide">Hour</th>
                <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">{prefix} Total Washes</th>
                <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">{prefix} Redemptions</th>
                <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">{prefix} Opportunities</th>
                <th className="px-3 py-2 border border-tm-navy dark:border-tm-dark-border font-brand font-semibold tracking-wide report-number">{prefix} Sales</th>
              </tr>
            </thead>
            <tbody>
              {hourlyAllChartData.map((r, i) => (
                <tr key={r.label} className={i % 2 === 0 ? 'bg-[#f0f9f8] dark:bg-tm-dark-row-alt' : 'bg-white dark:bg-tm-dark-surface'}>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 font-brand font-semibold dark:text-tm-dark-text">{r.label}</td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center dark:text-tm-dark-text">{fmtNum(r.tw)}</td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center dark:text-tm-dark-text">{fmtNum(r.mw)}</td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center dark:text-tm-dark-text">{fmtNum(r.opp)}</td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center dark:text-tm-dark-text">{fmtNum(r.ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
