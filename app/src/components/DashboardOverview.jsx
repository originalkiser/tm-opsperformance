import { useState } from 'react'
import { pct1 } from '../utils/budgetMath.js'
import { columnValue } from '../utils/performanceColumns.js'
import { validCount } from '../utils/dailyLogCounts.js'

const cards = [
  { key: 'tw', label: 'Total Washes' },
  { key: 'ms', label: 'Memberships Sold' },
  { key: 'conversion', label: 'Conversion', type: 'percent' },
  { key: 'p_mix', label: 'P-Mix', type: 'percent' },
  { key: 'opp', label: 'Opportunities' },
  { key: 'mw', label: 'Member Washes' },
]
const defaults = cards.slice(0, 4).map(c => c.key)
const countFields = { tw: 'total_washes', ms: 'memberships_sold', opp: 'opportunities', mw: 'member_washes' }

// The table's additive rollup initializes all counts to zero even when a
// financial checkpoint only provides sales. Only show counts that were supplied.
function withAvailability(row, records) {
  if (row.dvt || row.missing) return row
  const result = { ...row }
  for (const [key, field] of Object.entries(countFields)) {
    if (!records?.some(record => validCount(record[field]))) result[key] = null
  }
  return result
}

function readCards(storageKey) {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey))
    if (Array.isArray(saved)) {
      const keys = [...new Set(saved.filter(k => cards.some(c => c.key === k)))]
      if (keys.length) return keys
    }
  } catch { /* Use defaults if local storage is unavailable. */ }
  return defaults
}

// Use the same weighted totals and per-site rows as the table. On the Dashboard,
// 'opp' is conversion opportunities (DVT BF), not the retail wash column.
function point(row, card) {
  const metric = row.dvt?.[card.key === 'opp' ? 'opportunities' : card.key]
  const value = columnValue(row, { ...card, ratio: !!metric && card.type === 'percent' })
  const label = value == null ? '—' : card.type === 'percent'
    ? (metric ? pct1(row[card.key]) : row[card.key]) : value.toLocaleString('en-US')
  const partial = metric ? metric.status !== 'complete' || metric.provisionalDays > 0 : row.provisional
  return { id: row.id, name: row.name, value, label, partial: value != null && !!partial }
}

function SiteBreakdown({ site, card }) {
  const counts = cards.filter(c => !c.type).map(c => ({ ...c, result: point(site, c) }))
  const rates = cards.filter(c => c.type).map(c => ({ ...c, result: point(site, c) }))
  const max = Math.max(1, ...counts.map(c => c.result.value ?? 0))
  const focus = rates.find(c => c.key === card.key) || rates[0]
  const share = Math.min(100, Math.max(focus.result.value ?? 0, 0))
  return <div className="tm-overview-visuals">
    <section className="tm-site-activity" aria-label="Location activity">
      <h3>{site.name}</h3>
      <dl>{counts.map(({ key, label, result }) => <div key={key} data-active={key === card.key}>
        <dt>{label}</dt>
        <dd>{result.label}{result.partial && '*'}</dd>
        <dd aria-hidden="true"><span style={{ width: ((result.value ?? 0) / max * 100) + '%' }} /></dd>
      </div>)}</dl>
      {[...rates, ...counts].some(c => c.result.partial) && <p className="tm-chart-caption">* Partial data</p>}
    </section>
    <section className="tm-coverage-chart" aria-label="Membership performance">
      <h3>Membership performance</h3>
      <div className="tm-coverage-ring" style={{ '--share': share + '%' }}>
        <strong>{focus.result.label}{focus.result.partial && '*'}</strong>
        <span>{focus.label}</span>
      </div>
      <dl>{rates.map(({ key, label, result }) => <div key={key}>
        <dt>{label}</dt><dd>{result.label}{result.partial && '*'}</dd>
      </div>)}</dl>
    </section>
  </div>
}

function LocationChart({ rows, card }) {
  const [index, setIndex] = useState(0)
  const [selected, setSelected] = useState(null)
  const items = rows.map(r => point(r, card)).sort((a, b) =>
    (b.value ?? -Infinity) - (a.value ?? -Infinity) || a.name.localeCompare(b.name))
  const available = items.filter(item => item.value != null)
  const partial = available.filter(item => item.partial).length
  const pageSize = 5
  const offset = Math.min(index, Math.max(0, Math.floor((items.length - 1) / pageSize) * pageSize))
  const page = items.slice(offset, offset + pageSize)
  const maximum = Math.max(1, available[0]?.value ?? 0)
  const active = page.find(item => item.id === selected)
  const site = active && rows.find(row => row.id === active.id)
  const details = site ? cards.slice(0, 4).filter(c => c.key !== card.key).map(c => {
    const result = point(site, c)
    return c.label + ' ' + result.label + (result.partial ? ' (partial)' : '')
  }) : []
  const share = items.length ? available.length / items.length : 0
  const changePage = step => {
    setIndex(offset + step * pageSize)
    setSelected(null)
  }
  return <div className="tm-overview-visuals">
    <section className="tm-location-chart" aria-label={card.label + ' by location'}>
      <div className="tm-overview-line">
        <h3>{card.label} by location</h3>
        {available.length > 0 && items.length > pageSize && <div className="tm-overview-pager">
          <button type="button" aria-label="Previous locations" disabled={!offset} onClick={() => changePage(-1)}>‹</button>
          <span aria-live="polite">{offset + 1}–{offset + page.length} of {items.length}</span>
          <button type="button" aria-label="Next locations" disabled={offset + pageSize >= items.length} onClick={() => changePage(1)}>›</button>
        </div>}
      </div>
      {available.length > 0 ? <>
        <div className="tm-location-bars">
          {page.map(item => <button key={item.id} type="button"
            aria-label={item.name + ', ' + (item.value == null ? 'Unavailable' : item.label) + (item.partial ? ', partial' : '')}
            aria-pressed={active?.id === item.id}
            onClick={() => setSelected(active?.id === item.id ? null : item.id)}>
            <span className="tm-bar-track">
              <strong>{item.label}{item.partial && '*'}</strong>
              <span className="tm-bar-fill" style={{ height: ((item.value ?? 0) / maximum * 100) + '%' }} />
            </span>
            <span className="tm-bar-label" data-code={item.name.match(/^\d{4}(?=\s*[-–]|\s)/)?.[0]}>{item.name}</span>
          </button>)}
        </div>
        <p className="tm-chart-caption" aria-live="polite">
          {active ? <><strong>{active.name}</strong> · {card.label} {active.label}{active.partial && ' (partial)'} · {details.join(' · ')}</>
            : <>{partial > 0 && '* Partial data. '}Select a location for its KPI details.</>}
        </p>
      </> : <p className="tm-chart-caption my-auto">No values available for this metric.</p>}
    </section>
    <section className="tm-coverage-chart" aria-label={card.label + ' coverage'}>
      <h3>Location coverage</h3>
      <div className="tm-coverage-ring" style={{ '--share': (share * 100) + '%' }}>
        <strong>{Math.round(share * 100)}%</strong>
        <span>with data</span>
      </div>
      <dl>
        <div><dt>With {card.label.toLowerCase()} data</dt><dd>{available.length} of {items.length}</dd></div>
        {!!partial && <div><dt>Of those, partial</dt><dd>{partial}</dd></div>}
        <div><dt>Unavailable</dt><dd>{items.length - available.length}</dd></div>
      </dl>
    </section>
  </div>
}

export default function DashboardOverview({ storageKey, rows, totals, period, filtered, byLoc }) {
  const [keys, setKeys] = useState(() => readCards(storageKey))
  const [selected, setSelected] = useState(keys[0])
  const [editing, setEditing] = useState(false)
  const [unsaved, setUnsaved] = useState(false)
  const active = cards.find(c => c.key === selected)
  const save = next => {
    if (!next.length) return
    setKeys(next)
    if (!next.includes(selected)) setSelected(next[0])
    try {
      localStorage.setItem(storageKey, JSON.stringify(next))
      setUnsaved(false)
    } catch { setUnsaved(true) }
  }
  function move(key, step) {
    const next = [...keys]
    const index = next.indexOf(key)
    next.splice(index, 1)
    next.splice(index + step, 0, key)
    save(next)
  }
  const sites = rows.map(row => withAvailability(row, byLoc[row.id]))
  return <div className="tm-overview">
    <div className="tm-overview-line tm-overview-period">
      <p>{period}{filtered && ' · Table filters apply below only'}</p>
      <button type="button" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Done' : 'Edit cards'}</button>
    </div>
    {editing && <div className="tm-edit-cards">
      {[...keys, ...cards.map(c => c.key).filter(key => !keys.includes(key))].map(key => {
        const { label } = cards.find(c => c.key === key)
        const index = keys.indexOf(key)
        return <div key={key}>
          <label><input type="checkbox" checked={index >= 0} disabled={index >= 0 && keys.length === 1}
            onChange={e => save(e.target.checked ? [...keys, key] : keys.filter(k => k !== key))} />{label}</label>
          {index >= 0 && <>
            <button type="button" disabled={!index} aria-label={'Move ' + label + ' earlier'} onClick={() => move(key, -1)}>↑</button>
            <button type="button" disabled={index === keys.length - 1} aria-label={'Move ' + label + ' later'} onClick={() => move(key, 1)}>↓</button>
          </>}
        </div>
      })}
      <button type="button" onClick={() => { save(defaults); setSelected(defaults[0]) }}>Reset cards</button>
    </div>}
    {unsaved && <p role="status">Browser storage is unavailable. Card choices apply for this session only.</p>}
    <div className="tm-kpi-summary" role="group" aria-label="Chart metric" data-count={keys.length}>
      {keys.map(key => {
        const card = cards.find(c => c.key === key)
        const value = point(totals, card)
        const hasData = sites.some(site => columnValue(site, card) != null)
        return <button type="button" aria-pressed={selected === key} key={key} onClick={() => setSelected(key)}>
          <span>{card.label}</span>
          <strong>{hasData ? value.label : '—'}</strong>
          {hasData && value.partial && <small>Partial coverage</small>}
        </button>
      })}
    </div>
    {sites.length === 1 ? <SiteBreakdown site={sites[0]} card={active} />
      : <LocationChart key={selected} rows={sites} card={active} />}
  </div>
}
