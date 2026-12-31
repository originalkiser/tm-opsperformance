import { useMemo } from 'react'
import { useDisplayAuth } from '../contexts/AuthContext'
import NavBar from '../components/NavBar'
import ManagerScorecardReport from '../components/ManagerScorecardReport'
import ManagerScorecard from './ManagerScorecard'

export default function ManagerPerformance() {
  const { profile, locations, managerPreview, impersonating } = useDisplayAuth()
  const sites = useMemo(() => locations.filter(site => !site.exclude_from_reporting), [locations])
  if (profile.role === 'store') return <ManagerScorecard title="Manager Performance" />

  const available = profile.role === 'admin' && profile.is_active === true && !profile.deleted_at &&
    !managerPreview && !impersonating
  return <div className="min-h-screen bg-tm-cream dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar />
    <main className="mx-auto max-w-7xl space-y-4 p-3 sm:p-4">
      <h1 className="text-2xl font-bold">Manager Performance</h1>
      <ManagerScorecardReport key={profile.id} locations={sites} profile={profile} available={available} />
    </main>
  </div>
}
