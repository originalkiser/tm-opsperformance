import { lazy, Suspense } from 'react'
import { Link } from 'react-router-dom'
import NavBar from '../components/NavBar'
import { useDisplayAuth } from '../contexts/AuthContext'
import { guideRoles } from '../guides/guideModel'

const Guide = lazy(() => import('../guides/UserGuide'))

export default function HelpTraining() {
  const { profile, managerPreview } = useDisplayAuth()
  const roles = guideRoles(profile, managerPreview)
  return <div className="min-h-screen bg-tm-cream text-slate-900 dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar />
    <main className="mx-auto max-w-screen-xl space-y-5 p-4 sm:p-6">
      <Link to="/resources" className="inline-flex min-h-11 items-center text-sm font-semibold text-tm-blue underline dark:text-tm-teal">Back to Resources</Link>
      <h1 className="font-brand text-3xl font-bold">Help &amp; Training</h1>
      {roles.length ? <Suspense fallback={<p role="status">Loading guides…</p>}>
        <Guide key={roles.join(':')} roles={roles} />
      </Suspense> : <p role="alert">Help &amp; Training is available to active Admin and Store accounts.</p>}
    </main>
  </div>
}
