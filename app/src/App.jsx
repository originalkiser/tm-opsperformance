import { PageHistory } from './components/PreviousPage'
import ChecklistMessages from './pages/ChecklistMessages'
import ChecklistNotification from './pages/ChecklistNotification'
import { BriefingProvider } from './leadership/BriefingAlerts'
import { UpdateContext } from './contexts/UpdateContext'
import { useEffect } from 'react'
import { BUILD_ID } from './utils/applicationUpdate'
import { mergeSettings } from './utils/appVersions'
import { supabase } from './lib/supabase'
import { managementAudits } from './utils/managementAudits.js'
import NavBar from './components/NavBar'
import SiteEntryLayout from './components/SiteEntryLayout'
import LocationRepair from './components/LocationRepair'
import { HashRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { AuthProvider, useAuth } from './contexts/AuthContext'
import { DarkModeContext } from './contexts/DarkModeContext'
import { useDarkMode } from './hooks/useDarkMode'
import Login from './pages/Login'
import Maintenance from './pages/Maintenance'
import Dashboard from './pages/Dashboard'
import Admin from './pages/Admin'
import Employees from './pages/Employees'
import WeeklyLaborPlanner from './pages/WeeklyLaborPlanner'
import Insights from './pages/Insights'
import Reports from './pages/Reports'
import CustomerReviews from './pages/CustomerReviews'
import ImportCenter from './pages/ImportCenter'
import DailyPosImport from './pages/DailyPosImport'
import SalesReconciliation from './pages/SalesReconciliation'
import ManagerPerformance from './pages/ManagerPerformance'
import ManagerScorecard from './pages/ManagerScorecard'
import ActionCenter from './pages/ActionCenter'
import AmEntry from './pages/AmEntry'
import LeadershipWorkspace from './pages/LeadershipWorkspace'
import { AreaManagerCompliancePage } from './pages/AreaManagerCompliance'
import ManagerChecklists from './pages/ManagerChecklists'
import ChecklistCompliance from './pages/ChecklistCompliance'
import Resources from './pages/Resources'
import HelpTraining from './pages/HelpTraining'
import GuestChecklists from './pages/GuestChecklists'
import UpdateBanner from './components/UpdateBanner'
import DailyLogSaveNotice from './components/DailyLogSaveNotice'
import TargetsBanner from './components/TargetsBanner'
import TmLoader from './components/TmLoader'
import { useVersionCheck } from './hooks/useVersionCheck'

function ProtectedRoute({ children, auditReturn }) {
  const { user, profile, loading, locationError } = useAuth()
  if (locationError || (user && (loading || !profile))) return <div className="min-h-screen bg-tm-cream dark:bg-tm-dark-bg">
    <NavBar />
    <div className="mx-auto max-w-xl p-4"><LocationRepair /></div>
  </div>
  if (loading) {
    return (
      <div className="flex h-screen items-center justify-center bg-tm-cream dark:bg-tm-dark-bg">
        <TmLoader />
      </div>
    )
  }
  if (user && profile && !['admin','store'].includes(profile.role)) return <div><NavBar /><p role="alert">This account role is not supported. Ask an Admin to review your account.</p></div>
  return user ? children : <Navigate to="/login" replace state={auditReturn ? { auditReturn } : undefined} />
}

function AdminRoute({ children }) {
  const { profile } = useAuth()
  if (!profile) return null
  return profile.role === 'admin' ? children : <Navigate to="/" replace />
}

function ManagerRoute({ children }) {
  const { profile, managerPreview } = useAuth()
  if (!profile) return null
  return profile.role === 'admin' && !managerPreview ? children : <Navigate to="/" replace />
}

function ReportsRoute() {
  const { profile, managerPreview } = useAuth()
  const allowed = !managerPreview && (profile?.role === 'admin'
    || (profile?.role === 'store' && profile.is_active === true && !profile.deleted_at))
  return allowed ? <Reports /> : <Navigate to="/" replace />
}

function VersionWatcher({ children }) {
  const { pathname } = useLocation()
  const { user, profile, loading, locationError, repairingLocation, managerPreview, impersonating } = useAuth()
  const update = useVersionCheck(pathname, !loading && !locationError && !repairingLocation &&
    (pathname === '/login' || !!user && !!profile))
  const account = !impersonating && !managerPreview && user?.id === profile?.id && profile?.is_active && !profile.deleted_at ? user?.id : null
  useEffect(() => {
    if (!account || !BUILD_ID || import.meta.env.DEV) return
    const report = () => {
      if (!document.hidden) mergeSettings(supabase, account, { appBuild: BUILD_ID }).catch(() => {
        // A failed check-in must never interrupt data entry. Retry on the next foreground check.
      })
    }
    report()
    document.addEventListener('visibilitychange', report)
    const timer = setInterval(report, 600_000)
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', report) }
  }, [account])
  return <UpdateContext.Provider value={update}><UpdateBanner {...update} />{children}</UpdateContext.Provider>
}

// Guest checklists are outside AuthProvider. Never start an account session here.
function GuestUpdates() {
  const update = useVersionCheck('/guest-checklists', true)
  return <><UpdateBanner {...update} /><GuestChecklists /></>
}

function ViewPages({ children }) {
  const { user, profile, managerPreview, previewSiteId } = useAuth()
  const scope = managerPreview ? `preview:${previewSiteId}` : 'normal'
  return <div key={scope}>
    <PageHistory key={JSON.stringify([user?.id, profile?.role, profile?.location_id])}>{children}</PageHistory>
  </div>
}

function AccountApp() {
  return (
      <AuthProvider>
        <VersionWatcher><BriefingProvider>

          <div className="tm-app-shell">
          <TargetsBanner />
          <DailyLogSaveNotice />
          <ViewPages><Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<ProtectedRoute><SiteEntryLayout /></ProtectedRoute>}>
              <Route path="/" element={<Dashboard embedded />} />
              <Route path="/employees" element={<Employees embedded />} />
              <Route path="/weekly-labor-planner" element={<WeeklyLaborPlanner embedded />} />
              <Route path="/checklists/messages" element={<ChecklistMessages />} />
              <Route path="/checklists/review/:id" element={<ChecklistNotification />} />
              <Route path="/checklists" element={<ManagerChecklists embedded />} />
            </Route>
            <Route path="/manager-performance" element={<ProtectedRoute><ManagerPerformance /></ProtectedRoute>} />
            <Route path="/manager-scorecard" element={<ProtectedRoute><ManagerScorecard /></ProtectedRoute>} />
            <Route
              path="/insights"
              element={<ProtectedRoute><Insights /></ProtectedRoute>}
            />
            <Route path="/action-center" element={<ProtectedRoute><ActionCenter /></ProtectedRoute>} />
            <Route
              path="/reports"
              element={<ProtectedRoute><ReportsRoute /></ProtectedRoute>}
            />
            <Route
              path="/admin"
              element={<ProtectedRoute><ManagerRoute><Admin /></ManagerRoute></ProtectedRoute>}
            />
            <Route
              path="/am-entry"
              element={<ProtectedRoute><ManagerRoute><AmEntry /></ManagerRoute></ProtectedRoute>}
            />
            <Route path="/admin/area-manager-compliance" element={<ProtectedRoute><ManagerRoute><AreaManagerCompliancePage administration /></ManagerRoute></ProtectedRoute>} />
            <Route path="/reports/compliance/area-manager" element={<ProtectedRoute><AreaManagerCompliancePage report /></ProtectedRoute>} />
            <Route path="/am-entry/leadership/compliance" element={<ProtectedRoute><AreaManagerCompliancePage /></ProtectedRoute>} />
            <Route path="/maintenance" element={<ProtectedRoute><Maintenance /></ProtectedRoute>} />
            <Route path="/am-entry/leadership" element={<ProtectedRoute><LeadershipWorkspace /></ProtectedRoute>} />
            <Route path="/pos-performance" element={<ProtectedRoute><Navigate to="/reports" replace state={{ report: 'sites' }} /></ProtectedRoute>} />
            <Route path="/pos-import-center" element={<ProtectedRoute><ManagerRoute><ImportCenter /></ManagerRoute></ProtectedRoute>} />
            <Route path="/import-center/online-cancellations" element={<ProtectedRoute><ManagerRoute><ImportCenter onlineCancellations /></ManagerRoute></ProtectedRoute>} />
            <Route path="/import-center/weekly-payroll" element={<ProtectedRoute><ManagerRoute><ImportCenter payroll /></ManagerRoute></ProtectedRoute>} />
            <Route path="/import-center/monthly-budget" element={<ProtectedRoute><ManagerRoute><ImportCenter monthlyBudget /></ManagerRoute></ProtectedRoute>} />
            <Route path="/import-center/official-dvt" element={<ProtectedRoute><ManagerRoute><ImportCenter officialDvt /></ManagerRoute></ProtectedRoute>} />
            <Route path="/daily-pos-import" element={<ProtectedRoute><ManagerRoute><DailyPosImport /></ManagerRoute></ProtectedRoute>} />
            <Route path="/sales-reconciliation" element={<ProtectedRoute><ManagerRoute><SalesReconciliation /></ManagerRoute></ProtectedRoute>} />
            {managementAudits.map(audit => <Route key={audit.key} path={audit.path}
              element={<ProtectedRoute auditReturn={audit.path}><ManagerChecklists key={audit.key} audit={audit} /></ProtectedRoute>} />)}
            <Route path="/checklist-compliance" element={<ProtectedRoute><ChecklistCompliance /></ProtectedRoute>} />
            <Route path="/customer-reviews" element={<ProtectedRoute><CustomerReviews /></ProtectedRoute>} />
            <Route path="/resources" element={<ProtectedRoute><Resources /></ProtectedRoute>} />
            <Route path="/resources/help" element={<ProtectedRoute><HelpTraining /></ProtectedRoute>} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes></ViewPages>
          </div>

        </BriefingProvider></VersionWatcher>
      </AuthProvider>

  )
}

export default function App() {
  const appearance = useDarkMode()
  return <DarkModeContext.Provider value={appearance}>
    <HashRouter><Routes>
      <Route path="/guest-checklists" element={<GuestUpdates />} />
      <Route path="/*" element={<AccountApp />} />
    </Routes></HashRouter>
  </DarkModeContext.Provider>
}
