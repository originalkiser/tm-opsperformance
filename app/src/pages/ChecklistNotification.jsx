import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import ChecklistAccessForm from '../components/ChecklistAccessForm'

export default function ChecklistNotification() {
  const { id } = useParams()
  const { profile, user, managerPreview, locations } = useAuth()
  const site = !managerPreview && profile?.role === 'store' && profile.is_active && !profile.deleted_at &&
    profile.id === user?.id && profile.location_id
  const scope = site && [site, user.id, id].join(':')
  const [state, setState] = useState({})
  const navigate = useNavigate()
  useEffect(() => {
    if (!scope) return
    let active = true
    async function load() {
      try {
        const { data, error } = await supabase.from('checklist_submissions').select('*')
          .eq('id', id).eq('location_id', site).eq('status', 'submitted').single()
        if (error) throw error
        if (active) setState({ scope, row: data })
      } catch { if (active) setState({ scope }) }
    }
    load()
    return () => { active = false }
  }, [scope, id, site])
  const location = locations.find(l => l.id === site)
  const row = scope && state.scope === scope && state.row
  return <main className="mx-auto max-w-5xl space-y-4 p-4 dark:text-tm-dark-text">
    <h1 className="text-xl font-bold">Submitted checklist</h1>
    {row ? <ChecklistAccessForm backToChecklists key={scope} initial={row} user={user}
      locationLabel={location?.site_code} locationName={location?.name} onSaved={saved => setState({ scope, row: saved })}
      onClose={() => navigate('/checklists', { state: { checklistSelection: { site, date: row.period_date } } })} /> :
      scope && scope !== state.scope ? <p>Loading submission…</p> :
        <p>Submission unavailable. <Link className="underline" to="/checklists">Back to Checklists</Link></p>}
  </main>
}
