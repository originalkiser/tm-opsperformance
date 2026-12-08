import { useDisplayAuth } from '../contexts/AuthContext'
import useSitePerformanceDvt from '../hooks/useSitePerformanceDvt'
import { officialDailyPerformance } from '../utils/dvtMetricAuthority'
import useBudgetPerformance from '../hooks/useBudgetPerformance'
import BudgetSourceNote from './BudgetSourceNote'
import { useState } from 'react'
import { convHex, pmixHex } from '../utils/metricColors'
import { agg } from '../utils/insightsHelpers'
import { exportTrendsXlsx, exportTrendsPdf } from '../utils/exportTable'
import { fmtDateRange } from './DateSelector'
import MiniChart from './MiniChart'
import ExportMenu from './ExportMenu'
import { ShopMultiSelect } from './FilterControls'

const TEAL   = '#8ECFCB'
const ORANGE = '#ea580c'

export default function DailyTrendsSection({ logs, dark, locations, selected, onSelectedChange, dateRange }) {
  const { profile } = useDisplayAuth()
  const selectedLocs = selected === null ? locations : locations.filter(l => selected.includes(l.id))
  const source = useBudgetPerformance(logs, selectedLocs, dateRange)
  const { data: authority, error } = useSitePerformanceDvt(selectedLocs, dateRange, profile?.id)
  const official = authority?.enabled ? officialDailyPerformance(authority, selectedLocs.map(site => site.id), dateRange) : null
  const chartData = (() => {
    const dateMap = {}
    for (const row of source.daily) (dateMap[row.log_date] ||= []).push(row)
    for (const date of official?.keys() ?? []) dateMap[date] ??= []
    return Object.entries(dateMap)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([date, rows]) => {
        const d = new Date(date + 'T00:00:00')
        const { tw, mw, ms, convN, pmixN } = agg(rows)
        const gr = rows.some(r => r.google_reviews == null) ? null : agg(rows).gr
        const actual = official?.get(date)
        return { label: `${d.getMonth() + 1}/${d.getDate()}`,
          tw: official ? actual?.tw.value ?? null : tw,
          mw: official ? actual?.mw.value ?? null : mw,
          ms: official ? actual?.ms.value ?? null : ms, gr: official ? actual?.gr.value ?? null : rows.length ? gr : null,
          conversion: official ? actual?.conversion.value == null ? null : 100 * actual.conversion.value : convN,
          pmix: official ? actual?.p_mix.value == null ? null : 100 * actual.p_mix.value : rows.length ? pmixN : null }

      })
  })()

  const navyColor    = dark ? '#D6E4F0' : '#1A3555'
  const trendLocation = selectedLocs.length === 1 ? selectedLocs[0] : null
  const shopsLabel = selectedLocs.length === locations.length
    ? 'All Sites'
    : selectedLocs.length === 1
      ? selectedLocs[0].name
      : `${selectedLocs.length} of ${locations.length} sites`
  const thresholds    = trendLocation?.metric_thresholds
  const convColorFn   = (v) => convHex(v, thresholds)
  const pmixColorFn   = (v) => pmixHex(v, thresholds)

  const trendsSpec = {
    filename: `daily-trends_${dateRange.start}_to_${dateRange.end}`,
    title:    'Daily Trends',
    subtitle: `${shopsLabel} — ${fmtDateRange(dateRange.start, dateRange.end)}${official ? ' · Official DVT' : ''}`,
    charts: [
      { title: 'Daily Memberships Sold', dataKey: 'ms',         type: 'bar',  color: '#8ECFCB' },
      { title: 'Daily Conversion %',     dataKey: 'conversion', type: 'line', isPct: true, colorFn: convColorFn },
      { title: 'Daily Google Reviews',   dataKey: 'gr',         type: 'bar',  color: '#1A3555' },
      { title: 'Daily Total Washes',     dataKey: 'tw',         type: 'bar',  color: '#1A3555' },
      { title: 'Daily P-Mix %',          dataKey: 'pmix',       type: 'line', isPct: true, colorFn: pmixColorFn },
      { title: 'Daily Member Washes',    dataKey: 'mw',         type: 'bar',  color: '#8ECFCB' },
    ],
    data: chartData,
    thresholds,
    columns: [
      { label: 'Date',             type: 'text' },
      { label: 'Total Washes',     type: 'num'  },
      { label: 'Member Washes',    type: 'num'  },
      { label: 'Memberships Sold', type: 'num'  },
      { label: 'Google Reviews',   type: 'num'  },
      { label: 'P-Mix',            type: 'pmix' },
      { label: 'Conversion',       type: 'conv' },
    ],
    rows: chartData.map(d => [
      d.label, d.tw, d.mw, d.ms, d.gr,
      d.pmix       != null ? `${d.pmix}%`       : '',
      d.conversion != null ? `${d.conversion}%` : '',
    ]),
  }

  if (selectedLocs.length && !authority) return <p role={error ? 'alert' : 'status'}>{error ? 'Reporting source unavailable.' : 'Loading daily trends…'}</p>
  return (
    <div>
      {official ? <p className="mb-2 text-xs">Official DVT · {new Date(authority.source_at).toLocaleString()}.</p>
        : <BudgetSourceNote source={source} daily />}
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
        <span className="text-sm text-gray-500 dark:text-tm-dark-muted">{shopsLabel}</span>
        <div className="flex items-center gap-2">
          {locations.length > 1 && (
            <>
              <label className="text-xs text-gray-500 dark:text-tm-dark-muted font-brand">Locations:</label>
              <ShopMultiSelect locations={locations} selected={selected} onChange={onSelectedChange} />
            </>
          )}
          {chartData.length > 0 && (
            <ExportMenu items={[
              { label: 'Excel — charts + table', run: () => exportTrendsXlsx({ ...trendsSpec, includeTable: true  }) },
              { label: 'Excel — charts only',    run: () => exportTrendsXlsx({ ...trendsSpec, includeTable: false }) },
              { label: 'PDF — charts + table',   run: () => exportTrendsPdf({  ...trendsSpec, includeTable: true  }) },
              { label: 'PDF — charts only',      run: () => exportTrendsPdf({  ...trendsSpec, includeTable: false }) },
            ]} />
          )}
        </div>
      </div>
      {!chartData.length ? (
        <div className="text-sm text-gray-400 dark:text-tm-dark-muted py-4">No data for this period.</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
          <MiniChart title="Daily Memberships Sold" data={chartData} dataKey="ms"         color={TEAL}      dark={dark} />
          <MiniChart title="Daily Conversion %"     data={chartData} dataKey="conversion" color={ORANGE}    dark={dark} type="line" isPct colorFn={convColorFn} />
          <MiniChart title="Daily Google Reviews"   data={chartData} dataKey="gr"         color={navyColor} dark={dark} />
          <MiniChart title="Daily Total Washes"     data={chartData} dataKey="tw"         color={navyColor} dark={dark} />
          <MiniChart title="Daily P-Mix %"          data={chartData} dataKey="pmix"       color={ORANGE}    dark={dark} type="line" isPct colorFn={pmixColorFn} />
          <MiniChart title="Daily Member Washes"    data={chartData} dataKey="mw"         color={TEAL}      dark={dark} />
        </div>
      )}
    </div>
  )
}
