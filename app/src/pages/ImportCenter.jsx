import { PayrollImport, usePayrollAccess } from '../components/WeeklyPayroll'
import { useMemo, useState } from 'react'
import { NavLink } from 'react-router-dom'
import NavBar from '../components/NavBar'
import BudgetTargetsTable from '../components/BudgetTargetsTable'
import EditAuditLog from '../components/EditAuditLog'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import useOfficialDvtAccess from '../hooks/useOfficialDvtAccess'
import OfficialDvtImport from './OfficialDvtImport'
import PosImportCenter from './PosImportCenter'
import OnlineCancellationImport from './OnlineCancellationImport'

const tabs = [
  { to: '/import-center/weekly-payroll', label: 'Weekly Payroll' },
  { to: '/pos-import-center', label: 'POS Reports' },
  { to: '/import-center/official-dvt', label: 'Official DVT' },
  { to: '/import-center/online-cancellations', label: 'Online Cancellation Requests' },
  { to: '/import-center/monthly-budget', label: 'Monthly Budget & Goals' },
]

export default function ImportCenter({ payroll = false, monthlyBudget = false, officialDvt = false, onlineCancellations = false } = {}) {
  const { profile, locations, managerPreview } = useAuth()
  const authorized = profile?.role === 'admin' && profile.is_active === true && !profile.deleted_at && !managerPreview
  const payrollAccess = usePayrollAccess(authorized ? profile.id : null) === 'super'
  const dvtAccess = useOfficialDvtAccess(authorized ? profile.id : null)
  const budgetLocations = useMemo(() => locations.filter(location => !location.exclude_from_reporting && location.show_budget_tracking), [locations])
  const [auditRefresh, setAuditRefresh] = useState(0)

  return <div className="min-h-screen bg-tm-cream text-tm-navy dark:bg-tm-dark-bg dark:text-tm-dark-text">
    <NavBar />
    <main data-update-safe-view className="mx-auto max-w-screen-2xl report-toolbar space-y-2 p-2 sm:p-3">
      <h1 className="text-2xl font-bold">Import Center</h1>
      {authorized ? <>
        <nav aria-label="Import Center" className="flex flex-wrap gap-2">
          {tabs.filter(({ label }) => label === 'Weekly Payroll' ? payrollAccess : label !== 'Official DVT' || dvtAccess).map(({ to, label }) => <NavLink key={to} to={to} end
            className="inline-flex min-h-11 items-center rounded-md border border-current px-3 text-sm font-semibold aria-[current=page]:bg-tm-teal aria-[current=page]:text-tm-navy">
            {label}
          </NavLink>)}
        </nav>
        {payroll ? (payrollAccess ? <PayrollImport key={profile.id} locations={locations} /> : <p>Super Admin access required.</p>) : onlineCancellations ? <OnlineCancellationImport locations={locations} accountId={profile.id} /> : officialDvt ? (dvtAccess ? <OfficialDvtImport /> : <p role="status">Official DVT requires Super Admin access.</p>) : monthlyBudget ? <>
          <section aria-label="Monthly Budget & Goals" className="rounded-xl border bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card">
            <BudgetTargetsTable locations={budgetLocations} profile={profile} onSaved={() => setAuditRefresh(previous => previous + 1)} />
          </section>
          <section className="rounded-xl border bg-white p-4 dark:border-tm-dark-border dark:bg-tm-dark-card">
            <h2 className="mb-3 font-bold">Recent edits</h2>
            <EditAuditLog locations={budgetLocations} refreshKey={auditRefresh} />
          </section>
        </> : <PosImportCenter />}
      </> : <p role="alert">Active Admin access is required.</p>}
    </main>
  </div>
}
