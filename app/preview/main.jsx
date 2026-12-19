import { useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter, Routes, Route, useNavigate } from 'react-router-dom'
import { DarkModeContext } from '../src/contexts/DarkModeContext'
import { useDarkMode } from '../src/hooks/useDarkMode'
import { BriefingProvider } from '../src/leadership/BriefingAlerts'
import Login from '../src/pages/Login'
import Insights from '../src/pages/Insights'
import NavBar from '../src/components/NavBar'
import { PreviewAccount } from './account'
import { setPreviewRole, sites } from './data'
import LoginPreview, { previewLabels } from './LoginPreview'
import Unavailable from './Unavailable'
import ReviewPreview from './ReviewPreview'
import '../src/index.css'
import '../src/styles/compactReports.css'

function DashboardPreview() {
  const [role, setRole] = useState(null)
  const navigate = useNavigate()
  const account = useMemo(() => {
    if (!role) return null
    const store = role === 'store'
    const user = { id: 'sample-' + role }
    return {
      user, profile: { ...user, name: role === 'area' ? 'Lisa Avery' : 'Chris Morgan',
        is_active: true, role: store ? 'store' : 'admin', location_id: store ? sites[0].id : null },
      locations: store ? sites.slice(0, 1) : sites, maintenance: true,
      signOut() { setPreviewRole(null); setRole(null); navigate('/login', { replace: true }) },
    }
  }, [role, navigate])
  function enter(role) {
    setPreviewRole(role)
    setRole(role)
    navigate('/insights', { replace: true })
  }
  if (!account) return <Login preview={<LoginPreview onPreview={enter} />} />
  return <PreviewAccount.Provider key={role} value={account}>
    <BriefingProvider>
      <div className="tm-app-shell">
        <aside style={{ textAlign: 'center', color: '#eaf9fc', background: '#12324b', padding: '.3rem', fontSize: '.8rem' }}>
          Sample data · {previewLabels[role]} preview
        </aside>
        <Routes>
          <Route path="/insights" element={<Insights />} />
          <Route path="/am-entry/leadership/compliance" element={<><NavBar /><ReviewPreview /></>} />
          <Route path="*" element={<><NavBar /><Unavailable /></>} />
        </Routes>
      </div>
    </BriefingProvider>
  </PreviewAccount.Provider>
}

function Preview() {
  return <DarkModeContext.Provider value={useDarkMode()}>
    <HashRouter><DashboardPreview /></HashRouter>
  </DarkModeContext.Provider>
}

createRoot(document.getElementById('root')).render(<Preview />)
