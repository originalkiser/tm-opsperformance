import { useLocation, useNavigate } from 'react-router-dom'

export default function ReturnToActionCenter() {
  const location = useLocation()
  const navigate = useNavigate()
  if (!location.state?.fromActionCenter || location.pathname === '/action-center') return null
  return <div className="border-b border-teal-300 bg-teal-50 px-4 py-2 text-tm-navy dark:border-tm-teal/40 dark:bg-tm-dark-surface dark:text-tm-dark-text">
    <div className="mx-auto flex max-w-screen-xl items-center justify-between gap-2">
      <button type="button"
        onClick={() => navigate('/action-center', { state: { fromActionCenterReturn: true } })}
        className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-tm-navy bg-white px-3 py-1.5 text-sm font-semibold text-tm-navy hover:bg-slate-50 dark:border-tm-teal dark:bg-tm-dark-card dark:text-tm-teal">
        ← Return to Action Center
      </button>
    </div>
  </div>
}
