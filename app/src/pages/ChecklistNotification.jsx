import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { supabase } from '../lib/supabase'
import ChecklistAccessForm from '../components/ChecklistAccessForm'

export default function ChecklistNotification() {
  const { id } = useParams()
  const focusMessage = new URLSearchParams(useLocation().search).get('message')
  const { profile, user, managerPreview, locations } = useAuth()
  const active = !managerPreview && profile?.is_active && !profile.deleted_at && profile.id === user?.id
  const admin = active && profile.role === 'admin'
  const site = active && profile.role === 'store' && profile.location_id
  const scope = (admin || site) && [profile.role, site, user.id, id].join(':')
  const [state, setState] = useState({})
  const navigate = useNavigate()
  useEffect(() => {
    if (!scope) return
    let active = true
    async function load() {
      try {
        const query = supabase.from('checklist_submissions').select('*')
          .eq('id', id).eq('status', 'submitted')
        if (site) query.eq('location_id', site)
        const { data, error } = await query.single()
        if (error) throw error
        if (active) setState({ scope, row: data })
      } catch { if (active) setState({ scope }) }
    }
    load()
    return () => { active = false }
  }, [scope, id, site])
  const row = scope && state.scope === scope && state.row
  const location = locations.find(l => l.id === row?.location_id)
  return <main className="mx-auto max-w-5xl space-y-4 p-4 dark:text-tm-dark-text">
    <h1 className="text-xl font-bold">Submitted checklist</h1>
    {admin && <Link to="/checklists/messages" className="underline">Recent checklist messages</Link>}
    {row ? <ChecklistAccessForm focusMessage={focusMessage} admin={admin} backToChecklists key={scope} initial={row} user={user}
      locationLabel={location?.site_code} locationName={location?.name} onSaved={saved => setState({ scope, row: saved })}
      onClose={() => navigate('/checklists', { state: { checklistSelection: { site: row.location_id, date: row.period_date } } })} /> :
      scope && scope !== state.scope ? <p>Loading submission…</p> :
        <p>Submission unavailable. <Link className="underline" to="/checklists">Back to Checklists</Link></p>}
  </main>
}
