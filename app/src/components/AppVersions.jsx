import { useEffect, useState } from 'react'
import { useUpdate } from '../contexts/UpdateContext'
import { supabase } from '../lib/supabase'
import { buildStatus } from '../utils/appVersions'

export default function AppVersions() {
  const { latest, checkNow, checkState } = useUpdate()
  const [reload, setReload] = useState(0)
  const [result, setResult] = useState(null)
  const [filter, setFilter] = useState('All')
  const [search, setSearch] = useState('')
  useEffect(() => {
    let active = true
    setResult(null)
    async function load() {
      try {
        const { data, error } = await supabase.from('user_profiles')
          .select('id,name,build:settings->>appBuild,locations(name)')
          .eq('is_active', true).is('deleted_at', null).order('name')
        if (error) throw error
        if (active) setResult({ data })
      } catch {
        if (active) setResult({ error: 'Could not read account versions. Try refreshing.' })
      }
    }
    load()
    return () => { active = false }
  }, [reload])
  const rows = (result?.data || []).map(row => ({ ...row, status: buildStatus(row.build, latest) }))
  const shown = rows.filter(row => (filter === 'All' || row.status === filter) &&
    [row.name, row.locations?.name].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())))
  return <section data-update-safe-view={!search && filter === 'All' || undefined} className="space-y-4">
    <p>Latest release <strong>{latest || 'unverified'}</strong>. Each account shows the last version reported by a signed-in tab. Other devices may differ. Older apps cannot report until they update.</p>
    <div className="flex flex-wrap gap-3">
      <button className="rounded border p-2 font-semibold" onClick={() => { checkNow(); setReload(n => n + 1) }}>Refresh versions</button>
      <input type="search" aria-label="Find account or site" placeholder="Find account or site" className="tm-field max-w-xs" value={search} onChange={e => setSearch(e.target.value)} />
    </div>
    {checkState === 'failed' && <p role="alert">Could not verify the latest release.</p>}
    {!result ? <p role="status">Loading versions…</p> : result.error ? <p role="alert">{result.error}</p> : <>
      <div className="flex flex-wrap gap-2">{['All', 'Outdated', 'Not reported', 'Current'].map(label =>
        <button key={label} className="rounded border p-2 aria-pressed:bg-tm-teal aria-pressed:text-tm-navy" aria-pressed={filter === label}
          onClick={() => setFilter(label)}>{label} ({label === 'All' ? rows.length : rows.filter(row => row.status === label).length})</button>)}</div>
      {!shown.length && <p>No matching accounts.</p>}
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{shown.map(row =>
        <li key={row.id} className="tm-shared-panel rounded-xl border p-4">
          <strong>{row.name || 'Unnamed account'}</strong>
          <p>{row.locations?.name || 'No assigned site'}</p>
          <p className="font-semibold">{row.status}</p>
          {row.status !== 'Not reported' && <p className="text-sm">Version {row.build}</p>}
        </li>)}</ul>
    </>}
  </section>
}
