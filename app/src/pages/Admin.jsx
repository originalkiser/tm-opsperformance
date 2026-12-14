import AppVersions from '../components/AppVersions'
import { InteractiveReportTable } from '../components/ReportTableLayout'
import { useState, useEffect, useRef } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import AdministrationDirectory from '../components/AdministrationDirectory'
import AdminCashOnHandPanel from '../components/AdminCashOnHandPanel'
import BudgetLabelsEditor from '../components/BudgetLabelsEditor'
import ChecklistAdmin from '../components/ChecklistAdmin'
import ManagementAuditQrCodes from '../components/ManagementAuditQrCodes'
import ChecklistQrAdmin from '../components/ChecklistQrAdmin'
import { adminCategories, availableAdminTools, scopedAdminSite } from '../utils/administration.js'
import { createEmployeeIfMissing, duplicateEmployeeGroups } from '../utils/employeeIdentity.js'
import { supabase, supabasePublicKey } from '../lib/supabase'
import { useDisplayAuth as useAuth } from '../contexts/AuthContext'
import NavBar from '../components/NavBar'
import TmLoader from '../components/TmLoader'
import HistoricalMtdStartingBalances from '../components/HistoricalMtdStartingBalances'
import { DEFAULT_THRESHOLDS } from '../utils/metricColors'
import { DEFAULT_STANDARD_HOURS, DEFAULT_WINTER_HOURS, TIMEZONE_OPTIONS } from '../utils/operatingHours'

// Account actions (create / reset password / change email / permanent delete) need
// Supabase's admin API, so they run in the admin-users edge function, which checks the
// caller's role. The service-role key never reaches the browser.
async function adminUsers(body) {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (!error && data?.ok !== false) return { data }
  let message = data?.error
  if (!message && error?.context?.json) {
    try { message = (await error.context.json())?.error } catch { /* body wasn't JSON */ }
  }
  return { error: message || error?.message || 'Request failed' }
}

function daysLeft(deletedAt) {
  const diff = 30 - Math.floor((Date.now() - new Date(deletedAt)) / 86400000)
  return Math.max(0, diff)
}

function AdminEditor({ tab, site }) {
  const { profile: currentProfile, locations: myLocations } = useAuth()
  const isAdmin   = currentProfile?.role === 'admin'

  const [locations,    setLocations]    = useState([])
  const [users,        setUsers]        = useState([])
  const [deletedUsers, setDeletedUsers] = useState([])
  const [selectedLocId, setSelectedLocId] = useState(tab === 'employees' ? site : '')
  const [employees,    setEmployees]    = useState([])
  const [newEmpName,   setNewEmpName]   = useState('')
  const [employeeError, setEmployeeError] = useState('')
  const [employeeSaving, setEmployeeSaving] = useState(false)
  const employeeSaveRef = useRef(false)
  const employeeReadRef = useRef(0)
  const [loading,      setLoading]      = useState(true)

  const [addEmail,  setAddEmail]  = useState('')
  const [addName,   setAddName]   = useState('')
  const [addStatus, setAddStatus] = useState(null)
  const [addError,  setAddError]  = useState('')

  const [resetResults,  setResetResults]  = useState({})
  const [showDeleted,   setShowDeleted]   = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(null)
  const [editingEmail,  setEditingEmail]  = useState({})
  const [emailStatus,   setEmailStatus]   = useState({})

  useEffect(() => {
    const tasks = [fetchLocations(), fetchUsers()]
    if (isAdmin) tasks.push(fetchDeletedUsers())
    Promise.all(tasks).then(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (selectedLocId) fetchEmployees()
    else setEmployees([])
  }, [selectedLocId])

  const fetchLocations = async () => {
    const { data } = await supabase.from('locations').select('*').order('site_code')
    setLocations(data || [])
  }

  const fetchUsers = async () => {
    const { data } = await supabase
      .from('user_profiles')
      .select('id, name, role, location_id, email, is_active, locations(name)')
      .is('deleted_at', null)
    setUsers(data || [])
  }

  const fetchDeletedUsers = async () => {
    const { data } = await supabase
      .from('user_profiles')
      .select('id, name, role, email, deleted_at')
      .not('deleted_at', 'is', null)
      .order('deleted_at', { ascending: false })
    setDeletedUsers(data || [])
  }


  const fetchEmployees = async () => {
    const request = ++employeeReadRef.current
    const { data } = await supabase
      .from('employees').select('*').eq('location_id', selectedLocId).order('name')
    if (request === employeeReadRef.current) setEmployees(data || [])
  }

  const updateUser = async (userId, updates) => {
    const { error } = await supabase.from('user_profiles').update(updates).eq('id', userId)
    if (error) window.alert(error.message)
    fetchUsers()
  }

  const deactivateUser = async (userId) => {
    const { error } = await supabase.from('user_profiles').update({ is_active: false }).eq('id', userId)
    if (error) window.alert(error.message)
    fetchUsers()
  }

  const reactivateUser = async (userId) => {
    const { error } = await supabase.from('user_profiles').update({ is_active: true }).eq('id', userId)
    if (error) window.alert(error.message)
    fetchUsers()
  }

  const softDeleteUser = async (userId) => {
    const { error } = await supabase.from('user_profiles')
      .update({ deleted_at: new Date().toISOString(), is_active: false })
      .eq('id', userId)
    if (error) window.alert(error.message)
    fetchUsers()
    if (isAdmin) fetchDeletedUsers()
  }

  const restoreUser = async (userId) => {
    const { error } = await supabase.from('user_profiles')
      .update({ deleted_at: null, is_active: true })
      .eq('id', userId)
    if (error) window.alert(error.message)
    fetchDeletedUsers()
    fetchUsers()
  }

  const permanentDeleteUser = async (userId) => {
    const { error } = await adminUsers({ action: 'delete', user_id: userId })
    if (error) { window.alert(`Couldn't delete this user: ${error}`); return }
    setDeletedUsers(prev => prev.filter(u => u.id !== userId))
    setConfirmDelete(null)
  }

  const changeUserEmail = async (userId) => {
    const newEmail = (editingEmail[userId] || '').trim()
    if (!newEmail) return
    setEmailStatus(p => ({ ...p, [userId]: 'saving' }))
    const { error } = await adminUsers({ action: 'change_email', user_id: userId, new_email: newEmail })
    if (!error) {
      fetchUsers()
      setEditingEmail(p => { const n = { ...p }; delete n[userId]; return n })
      setEmailStatus(p => ({ ...p, [userId]: 'done' }))
      setTimeout(() => setEmailStatus(p => { const n = { ...p }; delete n[userId]; return n }), 2000)
    } else {
      setEmailStatus(p => ({ ...p, [userId]: error }))
    }
  }

  const updateLocationFormula = async (locId, formula) => {
    await supabase.from('locations').update({ opportunities_formula: formula }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationMarket = async (locId, market) => {
    await supabase.from('locations').update({ market: market || null }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationThresholds = async (locId, thresholds) => {
    await supabase.from('locations').update({ metric_thresholds: thresholds }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationExclude = async (locId, exclude) => {
    await supabase.from('locations').update({ exclude_from_reporting: exclude }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationDowntimeEnabled = async (locId, enabled) => {
    await supabase.from('locations').update({ downtime_tracking_enabled: enabled }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationEmail = async (locId, email) => {
    await supabase.from('locations').update({ site_email: email || null }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationTimezone = async (locId, timezone) => {
    await supabase.from('locations').update({ timezone }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationHoursOverride = async (locId, override) => {
    await supabase.from('locations').update({ operating_hours_override: override }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationBudgetTracking = async (locId, enabled) => {
    await supabase.from('locations').update({ show_budget_tracking: enabled }).eq('id', locId)
    fetchLocations()
  }

  const updateLocationOwnershipTools = async (locId, enabled) => {
    await supabase.from('locations').update({ show_ownership_tools: enabled }).eq('id', locId)
    fetchLocations()
  }




  const addUser = async (e) => {
    e.preventDefault()
    setAddError('')
    setAddStatus('saving')
    const { data, error } = await adminUsers({ action: 'create', email: addEmail.trim(), name: addName.trim() })
    if (error) { setAddError(error); setAddStatus('error'); return }
    setTimeout(() => fetchUsers(), 1200)
    setAddStatus({ tempPw: data.temp_password })
    setAddEmail('')
    setAddName('')
  }

  const resetAddForm = () => { setAddStatus(null); setAddError('') }

  const resetPassword = async (userId, userEmail) => {
    const { data, error } = await adminUsers({ action: 'reset_password', user_id: userId })
    setResetResults(prev => ({
      ...prev,
      [userId]: error ? { error } : { tempPw: data.temp_password, email: userEmail },
    }))
  }

  const canResetUser = (u) => {
    if (isAdmin) return true
    return false
  }

  const addEmployee = async () => {
    const name = newEmpName.trim(), locationId = selectedLocId
    if (!name || !locationId || employeeSaveRef.current) return
    employeeSaveRef.current = true
    setEmployeeSaving(true)
    setEmployeeError('')
    try {
      const result = await createEmployeeIfMissing(supabase, locationId, name)
      if (!result.created) {
        setEmployeeError('This name already exists at this location, including inactive employees. Review the existing records; matching names do not confirm identity. Use distinct names for different people.')
        return
      }
      setNewEmpName('')
      fetchEmployees()
    } catch (error) {
      setEmployeeError(error.message || 'Could not add employee. Reload and try again.')
    } finally {
      employeeSaveRef.current = false
      setEmployeeSaving(false)
    }
  }

  const toggleEmployee = async (emp) => {
    await supabase.from('employees').update({ is_active: !emp.is_active }).eq('id', emp.id)
    fetchEmployees()
  }


  if (loading) return <div className="flex justify-center p-8"><TmLoader /></div>

  return (
    <div className="tm-shared-panel min-w-0 overflow-x-auto rounded-xl border p-4 sm:p-5">
          {/* ── Users ── */}
          {tab === 'users' && (
            <div>
              <p className="text-xs text-gray-500 dark:text-tm-dark-muted mb-3">
                {isAdmin
                  ? 'Manage roles, locations, passwords, and account status.'
                  : 'Reset passwords for users at your assigned locations.'}
              </p>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-gray-100 dark:bg-tm-dark-card text-gray-600 dark:text-tm-dark-muted text-xs uppercase tracking-wide font-brand">
                      <th className="px-3 py-2 text-left">Name / Email</th>
                      {isAdmin && <th className="px-3 py-2 text-left">Role</th>}
                      {isAdmin && <th className="px-3 py-2 text-left">Primary Location</th>}
                      <th className="px-3 py-2 text-left">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {users.map((u, i) => {
                      const isInactive = u.is_active === false
                      return (
                        <tr key={u.id} className={`${i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-row-alt'} ${isInactive ? 'opacity-60' : ''}`}>
                          <td className="px-3 py-2">
                            {/* Email editing */}
                            {isAdmin && editingEmail[u.id] !== undefined ? (
                              <div className="flex items-center gap-1 mb-1">
                                <input
                                  type="email"
                                  value={editingEmail[u.id]}
                                  onChange={e => setEditingEmail(p => ({ ...p, [u.id]: e.target.value }))}
                                  className="border border-tm-teal rounded px-2 py-0.5 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none w-44"
                                  onKeyDown={e => { if (e.key === 'Enter') changeUserEmail(u.id); if (e.key === 'Escape') setEditingEmail(p => { const n = {...p}; delete n[u.id]; return n }) }}
                                />
                                <button onClick={() => changeUserEmail(u.id)} disabled={emailStatus[u.id] === 'saving'}
                                  className="text-[10px] bg-tm-blue text-white px-1.5 py-0.5 rounded hover:bg-[#0E1D33] disabled:opacity-50">
                                  {emailStatus[u.id] === 'saving' ? '…' : '✓'}
                                </button>
                                <button onClick={() => setEditingEmail(p => { const n = {...p}; delete n[u.id]; return n })}
                                  className="text-[10px] text-gray-400 hover:text-red-500 px-1">✕</button>
                              </div>
                            ) : (
                              <div className="flex items-center gap-1">
                                <div className="font-medium text-gray-700 dark:text-tm-dark-text">{u.name || '—'}</div>
                                {isInactive && <span className="text-[10px] bg-yellow-100 text-yellow-700 px-1 rounded">Inactive</span>}
                              </div>
                            )}
                            <div className="flex items-center gap-1">
                              <div className="text-xs text-gray-400 dark:text-tm-dark-muted">{u.email || ''}</div>
                              {isAdmin && editingEmail[u.id] === undefined && (
                                <button
                                  onClick={() => setEditingEmail(p => ({ ...p, [u.id]: u.email || '' }))}
                                  title="Change email"
                                  className="text-gray-300 dark:text-tm-dark-muted hover:text-tm-teal transition-colors"
                                >
                                  <svg viewBox="0 0 16 16" fill="currentColor" className="w-3 h-3">
                                    <path d="M13.586 3.586a2 2 0 112.828 2.828l-.793.793-2.828-2.828.793-.793zM11.379 5.793L3 14.172V17h2.828l8.38-8.379-2.83-2.828z"/>
                                  </svg>
                                </button>
                              )}
                              {emailStatus[u.id] && emailStatus[u.id] !== 'saving' && emailStatus[u.id] !== 'done' && (
                                <span className="text-[10px] text-red-500">{emailStatus[u.id]}</span>
                              )}
                              {emailStatus[u.id] === 'done' && (
                                <span className="text-[10px] text-green-600">✓ Saved</span>
                              )}
                            </div>
                          </td>
                          {isAdmin && (
                            <td className="px-3 py-2">
                              <select
                                value={u.role}
                                onChange={e => updateUser(u.id, { role: e.target.value })}
                                className="border border-gray-300 dark:border-tm-dark-border rounded px-2 py-1 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal"
                              >
                                <option value="store">Store</option>
                                <option value="admin">Admin</option>
                              </select>
                            </td>
                          )}
                          {isAdmin && (
                            <td className="px-3 py-2">
                              <select
                                value={u.location_id || ''}
                                onChange={e => updateUser(u.id, { location_id: e.target.value || null })}
                                className="border border-gray-300 dark:border-tm-dark-border rounded px-2 py-1 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal"
                              >
                                <option value="">— None —</option>
                                {locations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
                              </select>
                            </td>
                          )}
                          <td className="px-3 py-2">
                            <div className="flex flex-wrap gap-1 items-start">
                              {canResetUser(u) && (
                                <div className="flex flex-col gap-1">
                                  <button
                                    onClick={() => resetPassword(u.id, u.email)}
                                    className="text-xs bg-yellow-100 text-yellow-700 hover:bg-yellow-200 px-2 py-0.5 rounded transition-colors"
                                  >
                                    Reset Pw
                                  </button>
                                  {resetResults[u.id] && (
                                    <div className="text-xs p-1.5 rounded bg-gray-50 dark:bg-tm-dark-card border border-gray-200 dark:border-tm-dark-border max-w-[180px]">
                                      {resetResults[u.id].error ? (
                                        <span className="text-red-600 dark:text-red-400">{resetResults[u.id].error}</span>
                                      ) : (
                                        <span className="font-mono font-bold text-tm-blue dark:text-tm-teal select-all">
                                          {resetResults[u.id].tempPw}
                                        </span>
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                              {isAdmin && (
                                <>
                                  <button
                                    onClick={() => isInactive ? reactivateUser(u.id) : deactivateUser(u.id)}
                                    className={`text-xs px-2 py-0.5 rounded transition-colors ${
                                      isInactive
                                        ? 'bg-green-100 text-green-700 hover:bg-green-200'
                                        : 'bg-gray-100 text-gray-500 hover:bg-gray-200 dark:bg-tm-dark-card dark:text-tm-dark-muted dark:hover:bg-tm-dark-border'
                                    }`}
                                  >
                                    {isInactive ? 'Reactivate' : 'Deactivate'}
                                  </button>
                                  <button
                                    onClick={() => { if (window.confirm(`Move ${u.name || u.email} to deleted users? They can be restored within 30 days.`)) softDeleteUser(u.id) }}
                                    className="text-xs px-2 py-0.5 rounded bg-red-50 text-red-500 hover:bg-red-100 transition-colors"
                                  >
                                    Delete
                                  </button>
                                </>
                              )}
                            </div>
                          </td>
                        </tr>
                      )
                    })}
                    {!users.length && (
                      <tr><td colSpan={isAdmin ? 4 : 2} className="px-3 py-6 text-center text-gray-400 dark:text-tm-dark-muted text-sm">
                        No active users.
                      </td></tr>
                    )}
                  </tbody>
                </table>
              </div>

              {/* Deleted Users */}
              {isAdmin && (
                <div className="mt-6 pt-4 border-t border-gray-100 dark:border-tm-dark-border">
                  <button
                    onClick={() => setShowDeleted(s => !s)}
                    className="flex items-center gap-2 text-sm font-brand font-semibold text-gray-500 dark:text-tm-dark-muted hover:text-red-500 transition-colors"
                  >
                    <svg viewBox="0 0 20 20" fill="currentColor" className={`w-4 h-4 transition-transform ${showDeleted ? '' : '-rotate-90'}`}>
                      <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.168l3.71-3.938a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z" clipRule="evenodd"/>
                    </svg>
                    Deleted Users ({deletedUsers.length})
                  </button>

                  {showDeleted && (
                    <div className="mt-3">
                      {deletedUsers.length === 0 ? (
                        <p className="text-xs text-gray-400 dark:text-tm-dark-muted py-2">No deleted users.</p>
                      ) : (
                        <table className="w-full text-sm mt-2">
                          <thead>
                            <tr className="bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-xs uppercase tracking-wide font-brand">
                              <th className="px-3 py-2 text-left">Name / Email</th>
                              <th className="px-3 py-2 text-left">Deletes In</th>
                              <th className="px-3 py-2 text-left">Actions</th>
                            </tr>
                          </thead>
                          <tbody>
                            {deletedUsers.map((u, i) => {
                              const days = daysLeft(u.deleted_at)
                              return (
                                <tr key={u.id} className={i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-row-alt'}>
                                  <td className="px-3 py-2">
                                    <div className="font-medium text-gray-600 dark:text-tm-dark-muted">{u.name || '—'}</div>
                                    <div className="text-xs text-gray-400 dark:text-tm-dark-muted">{u.email || ''}</div>
                                  </td>
                                  <td className="px-3 py-2">
                                    <span className={`text-xs font-semibold ${days <= 5 ? 'text-red-600 dark:text-red-400' : 'text-gray-500 dark:text-tm-dark-muted'}`}>
                                      {days}d
                                    </span>
                                  </td>
                                  <td className="px-3 py-2">
                                    <div className="flex gap-2 items-center">
                                      <button
                                        onClick={() => restoreUser(u.id)}
                                        className="text-xs bg-green-100 text-green-700 hover:bg-green-200 px-2 py-0.5 rounded transition-colors"
                                      >
                                        Restore
                                      </button>
                                      {confirmDelete === u.id ? (
                                        <div className="flex items-center gap-1">
                                          <span className="text-xs text-red-600 dark:text-red-400 font-semibold">Permanently delete?</span>
                                          <button
                                            onClick={() => permanentDeleteUser(u.id)}
                                            className="text-xs bg-red-600 text-white hover:bg-red-700 px-2 py-0.5 rounded transition-colors"
                                          >
                                            Yes, Delete Forever
                                          </button>
                                          <button
                                            onClick={() => setConfirmDelete(null)}
                                            className="text-xs text-gray-400 hover:text-gray-600 px-1"
                                          >
                                            Cancel
                                          </button>
                                        </div>
                                      ) : (
                                        <button
                                          onClick={() => setConfirmDelete(u.id)}
                                          className="text-xs bg-red-100 text-red-600 hover:bg-red-200 px-2 py-0.5 rounded transition-colors"
                                        >
                                          Perm. Delete
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                </tr>
                              )
                            })}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Add User ── */}
          {tab === 'add_user' && (
            <div className="max-w-md">
              <p className="text-sm text-gray-600 dark:text-tm-dark-muted mb-4">
                Create a new account. A temporary password will be generated — share it with the user so they can log in and update it.
              </p>

              {addStatus && typeof addStatus === 'object' ? (
                <div className="bg-green-50 dark:bg-green-900/20 border border-green-200 dark:border-green-900/40 rounded-lg p-4 mb-4">
                  <p className="text-green-700 dark:text-green-300 font-semibold text-sm mb-1">User created!</p>
                  <p className="text-gray-600 dark:text-tm-dark-muted text-xs mb-2">Temporary password to share:</p>
                  <div className="font-mono font-bold text-tm-blue dark:text-tm-teal text-xl tracking-wider select-all bg-white dark:bg-tm-dark-card border border-tm-teal/30 rounded px-3 py-2 inline-block">
                    {addStatus.tempPw}
                  </div>
                  <p className="text-gray-400 dark:text-tm-dark-muted text-xs mt-2">User can change it after logging in via Settings ⚙</p>
                  <button onClick={resetAddForm} className="mt-3 bg-tm-blue text-white px-4 py-2 rounded-md text-sm font-brand font-semibold hover:bg-[#0E1D33]">
                    Add Another User
                  </button>
                </div>
              ) : (
                <form onSubmit={addUser} className="space-y-3">
                  <div>
                    <label className="block text-xs font-brand font-semibold text-gray-600 dark:text-tm-dark-muted mb-1">Name</label>
                    <input type="text" value={addName} onChange={e => setAddName(e.target.value)}
                      placeholder="Full name"
                      className="w-full border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-2 text-sm bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal" />
                  </div>
                  <div>
                    <label className="block text-xs font-brand font-semibold text-gray-600 dark:text-tm-dark-muted mb-1">Email *</label>
                    <input type="email" required value={addEmail} onChange={e => setAddEmail(e.target.value)}
                      placeholder="user@example.com"
                      className="w-full border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-2 text-sm bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal" />
                  </div>
                  {addError && <p className="text-red-600 dark:text-red-400 text-sm">{addError}</p>}
                  <button type="submit" disabled={addStatus === 'saving'}
                    className="bg-tm-blue text-white px-4 py-2 rounded-md text-sm font-brand font-semibold hover:bg-[#0E1D33] transition-colors disabled:opacity-50">
                    {addStatus === 'saving' ? 'Creating…' : 'Create User'}
                  </button>
                </form>
              )}
            </div>
          )}

          {/* ── Employees ── */}
          {tab === 'employees' && (
            <div>
              <div className="flex gap-3 items-center mb-5">
                <select
                  value={selectedLocId}
                  disabled={employeeSaving}
                  onChange={e => { employeeReadRef.current++; setEmployees([]); setSelectedLocId(e.target.value); setEmployeeError('') }}
                  className="border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-1.5 text-sm bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal"
                >
                  <option value="">Select a location</option>
                  {(isAdmin ? locations : myLocations).map(l => (
                    <option key={l.id} value={l.id}>{l.name}</option>
                  ))}
                </select>
              </div>

              {selectedLocId && (
                <>
                  <div className="flex gap-2 mb-4">
                    <input
                      type="text"
                      placeholder="Employee name"
                      value={newEmpName}
                      onChange={e => setNewEmpName(e.target.value)}
                      onKeyDown={e => e.key === 'Enter' && addEmployee()}
                      className="border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-1.5 text-sm bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-2 focus:ring-tm-teal w-52"
                    />
                    <button onClick={addEmployee} disabled={employeeSaving}
                      className="bg-tm-blue text-white px-4 py-1.5 rounded-md text-sm font-brand font-medium hover:bg-[#0E1D33] transition-colors">
                      {employeeSaving ? 'Checking…' : 'Add'}
                    </button>
                  </div>
                  {employeeError && <p role="alert" className="text-sm text-red-700 dark:text-red-300 mb-3">{employeeError}</p>}
                  {duplicateEmployeeGroups(employees).map(group => <p key={group[0].id} role="status" className="text-xs text-amber-800 dark:text-amber-300 mb-3">
                    {group.length} records match “{group[0].name.trim()}” at this location. Confirm identity before planning consolidation. No records or historical logs have been merged.
                  </p>)}
                  <div className="space-y-1">
                    {employees.map(emp => (
                      <div key={emp.id} className="flex items-center gap-2 py-1.5 border-b border-gray-100 dark:border-tm-dark-border">
                        <span className={`flex-1 text-sm ${!emp.is_active ? 'line-through text-gray-400 dark:text-tm-dark-muted' : 'text-gray-700 dark:text-tm-dark-text'}`}>
                          {emp.name}
                        </span>
                        <button onClick={() => toggleEmployee(emp)}
                          className={`text-xs px-2 py-0.5 rounded transition-colors ${
                            emp.is_active
                              ? 'bg-yellow-100 text-yellow-700 hover:bg-yellow-200'
                              : 'bg-green-100 text-green-700 hover:bg-green-200'
                          }`}>
                          {emp.is_active ? 'Deactivate' : 'Reactivate'}
                        </button>
                      </div>
                    ))}
                    {!employees.length && (
                      <p className="text-sm text-gray-400 dark:text-tm-dark-muted py-3">No employees added yet.</p>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {/* ── Locations ── */}
          {tab === 'locations' && (
            <LocationsTab
              locations={locations}
              users={users}
              onUpdateFormula={updateLocationFormula}
              onUpdateMarket={updateLocationMarket}
              onUpdateThresholds={updateLocationThresholds}
              onUpdateExclude={updateLocationExclude}
              onUpdateDowntimeEnabled={updateLocationDowntimeEnabled}
              onUpdateEmail={updateLocationEmail}
              onUpdateTimezone={updateLocationTimezone}
              onUpdateHoursOverride={updateLocationHoursOverride}
              onUpdateBudgetTracking={updateLocationBudgetTracking}
              onUpdateOwnershipTools={updateLocationOwnershipTools}
            />
          )}

          {/* ── Downtime ── */}
          {isAdmin && tab === 'budget_tracking' && (
            <HistoricalMtdStartingBalances locations={locations.filter(location => location.show_budget_tracking)} initialLocationId={site} />
          )}

          {tab === 'downtime' && <DowntimeAdminTab locations={locations} />}
    </div>
  )
}

export default function Admin() {
  const { user, profile, locations = [], managerPreview } = useAuth()
  const [params, setParams] = useSearchParams()
  const [configurationAccess, setConfigurationAccess] = useState(null)
  const authorized = profile?.role === 'admin' && !managerPreview
  const capabilityUser = authorized && profile.is_active === true && !profile.deleted_at ? user?.id : null

  useEffect(() => {
    let current = true
    setConfigurationAccess(null)
    if (capabilityUser) supabase.rpc('configuration_capabilities').then(({ data, error }) => {
      if (current) setConfigurationAccess({ userId: capabilityUser, allowed: !error && data?.can_edit_templates === true })
    }).catch(() => {
      if (current) setConfigurationAccess({ userId: capabilityUser, allowed: false })
    })
    return () => { current = false }
  }, [capabilityUser])

  const canEditConfiguration = Boolean(capabilityUser && configurationAccess?.userId === capabilityUser && configurationAccess.allowed)
  const tools = availableAdminTools(canEditConfiguration)
  const requestedTool = params.get('tool')
  const tool = tools.find(item => item.id === requestedTool && !item.path && !item.tool)
  const category = adminCategories.find(group => group.id === (tool?.category || params.get('category')))
  const site = scopedAdminSite(locations, params.get('site'))
  const budgetLocations = locations.filter(location => location.show_budget_tracking)
  const returnTo = new URLSearchParams()
  if (category && requestedTool) returnTo.set('category', category.id)
  if (site) returnTo.set('site', site)
  const returnHref = returnTo.size ? `/admin?${returnTo}` : '/admin'

  function selectSite(locationId) {
    setParams(previous => {
      const next = new URLSearchParams(previous)
      if (locationId) next.set('site', locationId)
      else next.delete('site')
      return next
    }, { replace: true })
  }

  let content
  if (authorized && tool) {
    switch (tool.id) {
      case 'app-versions':
        content = <AppVersions />
        break
      case 'cash-on-hand':
        content = budgetLocations.length
          ? <AdminCashOnHandPanel locations={budgetLocations} selectedLocationId={scopedAdminSite(budgetLocations, site) || budgetLocations[0].id} onLocationChange={selectSite} />
          : <p>No sites have Budget Tracking enabled.</p>
        break
      case 'operating-hours':
        content = <OperatingHoursSection />
        break
      case 'budget-labels':
        content = <BudgetLabelsEditor />
        break
      case 'checklist-templates':
        content = <AdministrationTemplates />
        break
      case 'management-audit-qr':
        content = <ManagementAuditQrCodes />
        break
      case 'checklist-qr': {
        const location = locations.find(item => item.id === site) || locations[0]
        content = location ? <>
          <label htmlFor="admin-qr-site" className="tm-field-label">Location</label>
          <select id="admin-qr-site" className="tm-field mb-3 max-w-sm" value={location.id} onChange={event => selectSite(event.target.value)}>
            {locations.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <ChecklistQrAdmin key={location.id} location={location} />
        </> : <p>No locations are available.</p>
        break
      }
      case 'jotform':
        content = <JotFormSection />
        break
      default:
        content = <AdminEditor key={tool.id} tab={tool.id} site={site} />
    }
  }

  return <div className="min-h-screen bg-[var(--tm-canvas)] text-[var(--tm-text)]">
    <NavBar />
    <main data-update-safe-view data-update-watch={requestedTool ? true : undefined} className="mx-auto max-w-screen-xl space-y-4 px-4 py-5 sm:px-6">
      <header>
        {(requestedTool || category) && authorized && <Link to={returnHref} className="mb-2 inline-flex min-h-11 items-center text-sm font-semibold underline">
          {category && requestedTool ? `Back to ${category.label}` : 'Back to Administration'}
        </Link>}
        <h1 className="font-brand text-2xl font-bold sm:text-3xl">{authorized && (tool?.name || (!requestedTool && category?.label)) || 'Administration'}</h1>
        {tool && authorized && <p className="mt-1 text-sm text-[var(--tm-muted)]">{tool.scope} · {tool.description}</p>}
      </header>
      {!authorized ? <p role="alert">Administration requires Admin access outside Manager View.</p>
        : requestedTool ? content || <p role="status">{capabilityUser && configurationAccess?.userId !== capabilityUser
          ? 'Checking administration access…' : 'This administration tool is unavailable.'}</p>
        : <AdministrationDirectory tools={tools} category={category} site={site} />}
    </main>
  </div>
}

function AdministrationTemplates() {
  const [templates, setTemplates] = useState(null)
  const [error, setError] = useState('')
  const request = useRef(0)

  async function load() {
    const current = ++request.current
    setError('')
    try {
      const { data, error } = await supabase.from('checklist_templates').select('*')
      if (error) throw error
      const order = ['opening', 'midday', 'closing', 'weekly', 'weekly_pm']
      const position = key => order.includes(key) ? order.indexOf(key) : order.length
      if (current === request.current) setTemplates([...(data || [])].sort((a, b) => position(a.key) - position(b.key)))
    } catch (error) {
      if (current === request.current) setError(error.message || 'Checklist templates could not be loaded.')
    }
  }

  useEffect(() => {
    load()
    return () => { request.current++ }
  }, [])

  return <>
    {error && <div role="alert">{error} <button type="button" onClick={load} className="underline">Retry</button></div>}
    {templates ? <ChecklistAdmin templates={templates} reload={load} />
      : !error && <p role="status">Loading checklist templates…</p>}
  </>
}

// ── Locations tab ─────────────────────────────────────────────────────────────
function LocationsTab({ locations, users, onUpdateFormula, onUpdateMarket, onUpdateThresholds, onUpdateExclude, onUpdateDowntimeEnabled, onUpdateEmail, onUpdateTimezone, onUpdateHoursOverride, onUpdateBudgetTracking, onUpdateOwnershipTools }) {
  const [marketInputs,    setMarketInputs]    = useState({})
  const [addMgrOpen,      setAddMgrOpen]      = useState({})
  const [thresholdInputs, setThresholdInputs] = useState({})
  const [thresholdSaving, setThresholdSaving] = useState({})

  const dropdownRefs = useRef({})

  const existingMarkets = [...new Set(locations.map(l => l.market).filter(Boolean))].sort()

  // Close AM dropdown on outside click
  useEffect(() => {
    const handler = (e) => {
      setAddMgrOpen(prev => {
        const anyOpen = Object.values(prev).some(Boolean)
        if (!anyOpen) return prev
        const next = { ...prev }
        let changed = false
        Object.keys(next).forEach(locId => {
          if (next[locId] && dropdownRefs.current[locId] && !dropdownRefs.current[locId].contains(e.target)) {
            next[locId] = false
            changed = true
          }
        })
        return changed ? next : prev
      })
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const handleMarketBlur = (locId) => {
    const val = (marketInputs[locId] ?? locations.find(l => l.id === locId)?.market ?? '').trim()
    onUpdateMarket(locId, val)
  }

  const getPrimaryUsers = (locId) =>
    users.filter(u => u.location_id === locId && u.role === 'store')

  const getThresholds = (loc) => ({
    pmix_green:  loc.metric_thresholds?.pmix_green  ?? DEFAULT_THRESHOLDS.pmix_green,
    conv_red:    loc.metric_thresholds?.conv_red    ?? DEFAULT_THRESHOLDS.conv_red,
    conv_yellow: loc.metric_thresholds?.conv_yellow ?? DEFAULT_THRESHOLDS.conv_yellow,
  })

  const handleThresholdSave = async (loc) => {
    setThresholdSaving(p => ({ ...p, [loc.id]: true }))
    const current = getThresholds(loc)
    const inputs = thresholdInputs[loc.id] || {}
    const merged = {
      pmix_green:  parseFloat(inputs.pmix_green  ?? current.pmix_green),
      conv_red:    parseFloat(inputs.conv_red    ?? current.conv_red),
      conv_yellow: parseFloat(inputs.conv_yellow ?? current.conv_yellow),
    }
    await onUpdateThresholds(loc.id, merged)
    setThresholdInputs(p => { const n = {...p}; delete n[loc.id]; return n })
    setThresholdSaving(p => ({ ...p, [loc.id]: false }))
  }

  return (
    <div>
      <p className="text-xs text-gray-500 dark:text-tm-dark-muted mb-4">
        Configure each location's opportunities formula and area manager assignments.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <datalist id="market-list">
            {existingMarkets.map(m => <option key={m} value={m} />)}
          </datalist>
          <thead>
            <tr className="bg-gray-100 dark:bg-tm-dark-card text-gray-600 dark:text-tm-dark-muted text-xs uppercase tracking-wide font-brand">
              <th className="px-3 py-2 text-left">Location</th>
              <th className="px-3 py-2 text-left">Market</th>
              <th className="px-3 py-2 text-left">Opportunities Formula</th>
              <th className="px-3 py-2 text-center">Exclude from Reporting</th>
              <th className="px-3 py-2 text-center">Downtime Tracking</th>
              <th className="px-3 py-2 text-center">Budget Tracking</th>
              <th className="px-3 py-2 text-center">Ownership Tools</th>
              <th className="px-3 py-2 text-left">Time Zone</th>
              <th className="px-3 py-2 text-left">Hours Override</th>
              <th className="px-3 py-2 text-left">Site Email</th>
              <th className="px-3 py-2 text-left">Store User(s)</th>
            </tr>
          </thead>
          <tbody>
            {locations.map((loc, i) => {
              const primaryUsers  = getPrimaryUsers(loc.id)

              return (
                <tr key={loc.id} className={i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-row-alt'}>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 font-brand font-medium text-tm-blue dark:text-tm-teal whitespace-nowrap">
                    {loc.name}
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2">
                    <input
                      type="text"
                      list="market-list"
                      value={marketInputs[loc.id] ?? (loc.market || '')}
                      onChange={e => setMarketInputs(p => ({ ...p, [loc.id]: e.target.value }))}
                      onBlur={() => handleMarketBlur(loc.id)}
                      placeholder="e.g. North Atlanta"
                      className="border border-gray-300 dark:border-tm-dark-border rounded px-2 py-1 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal w-full max-w-[200px]"
                    />
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2">
                    <select
                      value={loc.opportunities_formula || 'detailed'}
                      onChange={e => onUpdateFormula(loc.id, e.target.value)}
                      className="border border-gray-300 dark:border-tm-dark-border rounded px-2 py-1 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal w-full max-w-[200px]"
                    >
                      <option value="simple">Simple — TW − MW</option>
                      <option value="detailed">Detailed — TW − MW + MS</option>
                    </select>
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center">
                    <button
                      role="switch"
                      aria-checked={!!loc.exclude_from_reporting}
                      onClick={() => onUpdateExclude(loc.id, !loc.exclude_from_reporting)}
                      title={loc.exclude_from_reporting
                        ? 'Excluded from reporting — click to include'
                        : 'Included in reporting — click to exclude'}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors align-middle ${
                        loc.exclude_from_reporting ? 'bg-red-500' : 'bg-gray-300 dark:bg-tm-dark-border'
                      }`}
                    >
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        loc.exclude_from_reporting ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`} />
                    </button>
                    {loc.exclude_from_reporting && (
                      <div className="text-[10px] text-red-500 font-brand font-semibold mt-0.5">Hidden</div>
                    )}
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center">
                    <button
                      role="switch"
                      aria-checked={!!loc.downtime_tracking_enabled}
                      onClick={() => onUpdateDowntimeEnabled(loc.id, !loc.downtime_tracking_enabled)}
                      title={loc.downtime_tracking_enabled ? 'Downtime tracking on — click to disable' : 'Downtime tracking off — click to enable'}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors align-middle ${
                        loc.downtime_tracking_enabled ? 'bg-tm-teal' : 'bg-gray-300 dark:bg-tm-dark-border'
                      }`}
                    >
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        loc.downtime_tracking_enabled ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`} />
                    </button>
                    {loc.downtime_tracking_enabled && (
                      <div className="text-[10px] text-tm-teal font-brand font-semibold mt-0.5">On</div>
                    )}
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center">
                    <button
                      role="switch"
                      aria-checked={!!loc.show_budget_tracking}
                      onClick={() => onUpdateBudgetTracking(loc.id, !loc.show_budget_tracking)}
                      title={loc.show_budget_tracking ? 'Budget Tracking visible — click to hide' : 'Budget Tracking hidden — click to show'}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors align-middle ${
                        loc.show_budget_tracking ? 'bg-tm-teal' : 'bg-gray-300 dark:bg-tm-dark-border'
                      }`}
                    >
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        loc.show_budget_tracking ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`} />
                    </button>
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2 text-center">
                    <button
                      role="switch"
                      aria-checked={!!loc.show_ownership_tools}
                      onClick={() => onUpdateOwnershipTools(loc.id, !loc.show_ownership_tools)}
                      title={loc.show_ownership_tools ? 'Ownership Log + Scorecard visible — click to hide' : 'Ownership Log + Scorecard hidden — click to show'}
                      className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors align-middle ${
                        loc.show_ownership_tools ? 'bg-tm-teal' : 'bg-gray-300 dark:bg-tm-dark-border'
                      }`}
                    >
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                        loc.show_ownership_tools ? 'translate-x-[18px]' : 'translate-x-[3px]'
                      }`} />
                    </button>
                    {loc.show_ownership_tools && (
                      <div className="text-[9px] text-gray-400 dark:text-tm-dark-muted mt-0.5">by 10am local</div>
                    )}
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2">
                    <select
                      value={loc.timezone || 'America/Chicago'}
                      onChange={e => onUpdateTimezone(loc.id, e.target.value)}
                      className="border border-gray-200 dark:border-tm-dark-border rounded px-2 py-1 text-xs bg-white dark:bg-tm-dark-surface text-gray-700 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal font-brand"
                    >
                      {TIMEZONE_OPTIONS.map(tz => (
                        <option key={tz.value} value={tz.value}>{tz.label}</option>
                      ))}
                    </select>
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2">
                    <HoursOverrideButton location={loc} onUpdate={onUpdateHoursOverride} />
                  </td>
                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2">
                    <input
                      type="email"
                      defaultValue={loc.site_email || ''}
                      onBlur={e => { if (e.target.value !== (loc.site_email || '')) onUpdateEmail(loc.id, e.target.value) }}
                      placeholder="site@example.com"
                      className="w-full border border-gray-200 dark:border-tm-dark-border rounded px-2 py-1 text-xs bg-white dark:bg-tm-dark-surface text-gray-700 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal font-brand"
                    />
                  </td>

                  <td className="border border-gray-200 dark:border-tm-dark-border px-3 py-2">
                    <div className="flex flex-wrap gap-1">
                      {primaryUsers.length ? primaryUsers.map(u => (
                        <span key={u.id} className="inline-flex items-center bg-gray-100 dark:bg-tm-dark-card text-gray-600 dark:text-tm-dark-muted text-xs px-2 py-0.5 rounded-full">
                          {u.name || u.email || '—'}
                        </span>
                      )) : (
                        <span className="text-xs text-gray-300 dark:text-tm-dark-muted italic">None assigned</span>
                      )}
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      <div className="mt-4 pt-2 border-t border-gray-100 dark:border-tm-dark-border text-xs text-gray-400 dark:text-tm-dark-muted space-y-1">
        <p><strong className="text-gray-500 dark:text-tm-dark-text">Simple (TW − MW):</strong> All non-member washes count as opportunities</p>
        <p><strong className="text-gray-500 dark:text-tm-dark-text">Detailed (TW − MW + MS):</strong> Add memberships sold back — true opportunities including sold memberships</p>
      </div>
      <div className="mt-4 pt-2 border-t border-gray-100 dark:border-tm-dark-border text-xs text-gray-400 dark:text-tm-dark-muted">
        <p><strong className="text-gray-500 dark:text-tm-dark-text">Downtime Tracking:</strong> When enabled for a site, staff can log and time downtime events from the daily log page. Configure reasons in the Downtime tab.</p>
      </div>
      <div className="mt-4 pt-2 border-t border-gray-100 dark:border-tm-dark-border text-xs text-gray-400 dark:text-tm-dark-muted space-y-1">
        <p><strong className="text-gray-500 dark:text-tm-dark-text">Budget Tracking:</strong> Adds Yesterday/MTD performance vs. monthly goals, revenue &amp; membership pace, and a site leaderboard to Reports.</p>
        <p><strong className="text-gray-500 dark:text-tm-dark-text">Ownership Tools:</strong> Adds the daily Ownership Log post and the monthly Ownership Scorecard. Both the Ownership Log and Budget Tracking daily entries are expected by 10am local time — the status shows orange starting at 6am and red after 10am until that day's entry is submitted.</p>
      </div>

      {/* ── Performance Thresholds ── */}
      <div className="mt-8 pt-6 border-t border-gray-200 dark:border-tm-dark-border">
        <h3 className="text-sm font-brand font-bold text-tm-blue dark:text-tm-teal mb-1 tracking-wide">Performance Thresholds</h3>
        <p className="text-xs text-gray-500 dark:text-tm-dark-muted mb-4">
          Set per-location color thresholds for P-Mix and Conversion. Defaults: P-Mix green ≥ 60%, Conversion red &lt; 7%, yellow 7–9.9%, green ≥ 10%.
        </p>
        <div className="space-y-3">
          {locations.map(loc => {
            const saved = getThresholds(loc)
            const inp   = thresholdInputs[loc.id] || {}
            const dirty = Object.keys(inp).some(k => String(inp[k]) !== String(saved[k]))

            const field = (key, label) => (
              <div className="flex flex-col gap-0.5">
                <label className="text-[10px] text-gray-400 dark:text-tm-dark-muted font-brand uppercase tracking-wide">{label}</label>
                <div className="flex items-center">
                  <input
                    type="number"
                    step="0.1"
                    min="0"
                    max="100"
                    value={inp[key] ?? saved[key]}
                    onChange={e => setThresholdInputs(p => ({ ...p, [loc.id]: { ...(p[loc.id] || {}), [key]: e.target.value } }))}
                    className="border border-gray-300 dark:border-tm-dark-border rounded px-2 py-1 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal w-16"
                  />
                  <span className="ml-0.5 text-xs text-gray-400">%</span>
                </div>
              </div>
            )

            return (
              <div key={loc.id} className="flex flex-wrap items-end gap-4 p-3 rounded-lg bg-gray-50 dark:bg-tm-dark-card border border-gray-100 dark:border-tm-dark-border">
                <div className="w-36 shrink-0">
                  <div className="text-xs font-brand font-semibold text-tm-blue dark:text-tm-teal">{loc.name}</div>
                </div>
                <div className="flex items-end gap-3 flex-wrap">
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-brand uppercase tracking-wide text-green-600 dark:text-green-400">P-Mix Green ≥</span>
                    {field('pmix_green', '')}
                  </div>
                  <div className="h-8 border-l border-gray-200 dark:border-tm-dark-border hidden sm:block" />
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-brand uppercase tracking-wide text-red-500">Conv Red &lt;</span>
                    {field('conv_red', '')}
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-brand uppercase tracking-wide text-yellow-600 dark:text-yellow-400">Conv Green ≥</span>
                    {field('conv_yellow', '')}
                  </div>
                  {dirty && (
                    <button
                      onClick={() => handleThresholdSave(loc)}
                      disabled={thresholdSaving[loc.id]}
                      className="text-xs bg-tm-blue text-white px-3 py-1.5 rounded hover:bg-[#0E1D33] transition-colors disabled:opacity-50 self-end"
                    >
                      {thresholdSaving[loc.id] ? 'Saving…' : 'Save'}
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

// ── JotForm Field Mapping ─────────────────────────────────────────────────────
const JOTFORM_SOURCE_FIELDS = [
  { key: 'location_name',            label: 'Site / Location Name' },
  { key: 'site_code',                label: 'Site Code' },
  { key: 'start_date',               label: 'Start Date' },
  { key: 'start_time',               label: 'Start Time' },
  { key: 'end_date',                 label: 'End Date' },
  { key: 'end_time',                 label: 'End Time' },
  { key: 'duration_hours',           label: 'Duration (Hours)' },
  { key: 'downtime_type',            label: 'Type of Downtime' },
  { key: 'reason',                   label: 'Reason' },
  { key: 'details',                  label: 'Details' },
  { key: 'resolution_notes',         label: 'Resolution' },
  { key: 'corrective_action_needed', label: 'Corrective Action Needed? (Yes/No)' },
  { key: 'corrective_action',        label: 'Corrective Action' },
  { key: 'multi_day',                label: 'Multi-Day? (Yes/No)' },
  { key: 'site_email',               label: 'Site Email' },
  { key: 'scope',                    label: 'Scope (Site / Lane / Vacuum)' },
]

// ── Operating Hours (global default schedule) ──────────────────────────────────

function HourRow({ label, value, onChange }) {
  const inputCls = 'border border-gray-300 dark:border-tm-dark-border rounded-md px-2 py-1 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal font-brand'
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs font-brand text-gray-500 dark:text-tm-dark-muted w-16 shrink-0">{label}</span>
      <input type="time" value={value?.open || ''} onChange={e => onChange({ ...value, open: e.target.value })} className={inputCls} />
      <span className="text-xs text-gray-400 dark:text-tm-dark-muted">to</span>
      <input type="time" value={value?.close || ''} onChange={e => onChange({ ...value, close: e.target.value })} className={inputCls} />
    </div>
  )
}

function ScheduleEditor({ title, schedule, onChange }) {
  return (
    <div className="bg-gray-50 dark:bg-tm-dark-surface rounded-lg p-3 border border-gray-100 dark:border-tm-dark-border space-y-2">
      <div className="text-xs font-brand font-bold text-gray-600 dark:text-tm-dark-text uppercase tracking-wide mb-1">{title}</div>
      <HourRow label="Mon–Sat" value={schedule.monSat} onChange={v => onChange({ ...schedule, monSat: v })} />
      <HourRow label="Sunday"  value={schedule.sun}    onChange={v => onChange({ ...schedule, sun: v })} />
    </div>
  )
}

function OperatingHoursSection() {
  const [standard, setStandard] = useState(DEFAULT_STANDARD_HOURS)
  const [winter,   setWinter]   = useState(DEFAULT_WINTER_HOURS)
  const [active,   setActive]   = useState('standard')
  const [loaded,   setLoaded]   = useState(false)
  const [savedOk,  setSavedOk]  = useState(false)
  const autoSaveTimer  = useRef(null)
  const initialLoadRef = useRef(true)

  useEffect(() => {
    supabase.from('app_settings').select('value').eq('key', 'operating_hours').maybeSingle()
      .then(({ data }) => {
        if (data?.value) {
          setStandard(data.value.standard || DEFAULT_STANDARD_HOURS)
          setWinter(data.value.winter     || DEFAULT_WINTER_HOURS)
          setActive(data.value.active     || 'standard')
        }
        setLoaded(true)
      })
  }, [])

  useEffect(() => {
    if (!loaded) return
    if (initialLoadRef.current) { initialLoadRef.current = false; return }
    clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(async () => {
      await supabase.from('app_settings').upsert(
        { key: 'operating_hours', value: { standard, winter, active }, updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      )
      setSavedOk(true)
      setTimeout(() => setSavedOk(false), 2000)
    }, 1200)
    return () => clearTimeout(autoSaveTimer.current)
  }, [standard, winter, active, loaded])

  if (!loaded) return null

  return (
    <div>
      <div className="flex items-center justify-between mb-1">
        <h3 className="text-sm font-brand font-bold text-tm-blue dark:text-tm-teal tracking-wide">Operating Hours</h3>
        {savedOk && <span className="text-[10px] text-green-600 dark:text-green-400 font-brand">Saved ✓</span>}
      </div>
      <p className="text-xs text-gray-400 dark:text-tm-dark-muted mb-4">
        Downtime duration reported across the app (dashboard, reports, exports, JotForm) only counts minutes that fall
        inside these hours. Locations convert correctly using their own Time Zone (set per-site in the Locations tab).
        A location can override these hours individually there too.
      </p>

      <div className="flex items-center gap-2 mb-4">
        <span className="text-xs font-brand font-semibold text-gray-500 dark:text-tm-dark-muted uppercase tracking-wide">Active Schedule:</span>
        {['standard', 'winter'].map(s => (
          <button key={s} type="button" onClick={() => setActive(s)}
            className={`px-3 py-1 rounded-full text-xs font-brand font-semibold capitalize transition-colors ${
              active === s ? 'bg-tm-blue text-white' : 'border border-gray-300 dark:border-tm-dark-border text-gray-500 dark:text-tm-dark-muted hover:border-tm-teal'
            }`}>
            {s}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ScheduleEditor title="Standard Hours" schedule={standard} onChange={setStandard} />
        <ScheduleEditor title="Winter Hours"   schedule={winter}   onChange={setWinter} />
      </div>
    </div>
  )
}

function HoursOverrideButton({ location, onUpdate }) {
  const [open, setOpen] = useState(false)
  const [standard, setStandard] = useState(location.operating_hours_override?.standard || DEFAULT_STANDARD_HOURS)
  const [winter,   setWinter]   = useState(location.operating_hours_override?.winter   || DEFAULT_WINTER_HOURS)
  const hasOverride = !!location.operating_hours_override
  const ref = useRef(null)

  useEffect(() => {
    if (!open) return
    const handler = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false) }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [open])

  const save = () => { onUpdate(location.id, { standard, winter }); setOpen(false) }
  const clear = () => {
    onUpdate(location.id, null)
    setStandard(DEFAULT_STANDARD_HOURS)
    setWinter(DEFAULT_WINTER_HOURS)
    setOpen(false)
  }

  return (
    <div className="relative" ref={ref}>
      <button
        onClick={() => setOpen(o => !o)}
        className={`text-xs px-2 py-1 rounded font-brand font-semibold transition-colors ${
          hasOverride ? 'bg-tm-teal/20 text-tm-blue dark:text-tm-teal' : 'bg-gray-100 dark:bg-tm-dark-card text-gray-400 dark:text-tm-dark-muted hover:text-tm-blue dark:hover:text-tm-teal'
        }`}
      >
        {hasOverride ? 'Custom' : 'Default'}
      </button>

      {open && (
        <div className="absolute z-50 top-full left-0 mt-1 w-80 bg-white dark:bg-tm-dark-card border border-gray-200 dark:border-tm-dark-border rounded-xl shadow-xl p-3 space-y-3">
          <div className="text-[10px] font-brand font-bold uppercase tracking-wide text-gray-400 dark:text-tm-dark-muted">
            Override for {location.name}
          </div>
          <ScheduleEditor title="Standard Hours" schedule={standard} onChange={setStandard} />
          <ScheduleEditor title="Winter Hours"   schedule={winter}   onChange={setWinter} />
          <div className="flex gap-2 pt-1">
            <button onClick={save} className="flex-1 py-1.5 rounded-lg bg-tm-teal text-tm-navy text-xs font-brand font-bold hover:brightness-110 transition-colors">
              Save Override
            </button>
            {hasOverride && (
              <button onClick={clear} className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-tm-dark-border text-gray-500 dark:text-tm-dark-muted text-xs font-brand hover:bg-gray-50 dark:hover:bg-tm-dark-surface transition-colors">
                Use Default
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function JotFormSection() {
  const [formId,    setFormId]    = useState('')
  const [apiKey,    setApiKey]    = useState('')
  const [showKey,   setShowKey]   = useState(false)
  // columns = [{name: 'Site', qid: '3'}, ...]  — manually defined by admin
  const [columns,   setColumns]   = useState([])
  const [mappings,  setMappings]  = useState({})
  const [newName,   setNewName]   = useState('')
  const [newQid,    setNewQid]    = useState('')
  const [saving,    setSaving]    = useState(false)
  const [savedOk,   setSavedOk]   = useState(false)
  const [loaded,    setLoaded]    = useState(false)
  const autoSaveTimer  = useRef(null)
  const initialLoadRef = useRef(true)   // true until first post-load effect fires

  useEffect(() => {
    supabase.from('app_settings').select('value').eq('key', 'jotform').maybeSingle()
      .then(({ data }) => {
        if (data?.value) {
          const v = data.value
          setFormId(v.form_id   || '')
          setApiKey(v.api_key   || '')
          setMappings(v.mappings || {})
          setColumns(v.columns  || [])
        }
        setLoaded(true)
      })
  }, [])

  // Auto-save 1.5s after any user-driven config change — never on initial load
  useEffect(() => {
    if (!loaded) return
    // Skip the save that fires immediately when data first loads
    if (initialLoadRef.current) { initialLoadRef.current = false; return }
    // Safety guard: never overwrite existing config with a completely empty payload
    if (!formId.trim() && !apiKey.trim() && !columns.length) return
    clearTimeout(autoSaveTimer.current)
    autoSaveTimer.current = setTimeout(async () => {
      await supabase.from('app_settings').upsert(
        { key: 'jotform', value: { form_id: formId.trim(), api_key: apiKey.trim(), columns, mappings }, updated_at: new Date().toISOString() },
        { onConflict: 'key' }
      )
      setSavedOk(true)
      setTimeout(() => setSavedOk(false), 2000)
    }, 1500)
    return () => clearTimeout(autoSaveTimer.current)
  }, [formId, apiKey, columns, mappings, loaded])

  const addColumn = () => {
    const name = newName.trim()
    const qid  = newQid.trim()
    if (!name || !qid) return
    if (columns.some(c => c.qid === qid)) return
    setColumns(prev => [...prev, { name, qid }])
    setNewName(''); setNewQid('')
  }

  const removeColumn = (qid) => {
    setColumns(prev => prev.filter(c => c.qid !== qid))
    setMappings(prev => {
      const next = { ...prev }
      delete next[qid]
      return next
    })
  }

  const saveConfig = async () => {
    setSaving(true)
    await supabase.from('app_settings').upsert(
      { key: 'jotform', value: { form_id: formId.trim(), api_key: apiKey.trim(), columns, mappings }, updated_at: new Date().toISOString() },
      { onConflict: 'key' }
    )
    setSaving(false); setSavedOk(true)
    setTimeout(() => setSavedOk(false), 2500)
  }

  const inputCls = 'border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-1.5 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal font-brand'

  if (!loaded) return null

  return (
    <div className="pt-6 border-t border-gray-200 dark:border-tm-dark-border">
      <h3 className="text-sm font-brand font-bold text-tm-blue dark:text-tm-teal mb-1 tracking-wide">JotForm Integration</h3>
      <p className="text-xs text-gray-500 dark:text-tm-dark-muted mb-4">
        When a downtime is resolved, a submission is automatically posted to your JotForm table. Add your JotForm columns below (including hidden fields), then map each OpsPerformance field to the matching column.
      </p>

      {/* Credentials */}
      <div className="grid sm:grid-cols-2 gap-3 mb-5">
        <div>
          <label className="block text-[10px] font-brand font-semibold uppercase tracking-wide text-gray-500 dark:text-tm-dark-muted mb-1">Form ID</label>
          <input type="text" value={formId} onChange={e => setFormId(e.target.value)} placeholder="e.g. 240000001" className={`w-full ${inputCls}`} />
          <p className="text-[10px] text-gray-400 dark:text-tm-dark-muted mt-0.5">From your JotForm URL: jotform.com/build/<strong>240000001</strong></p>
        </div>
        <div>
          <label className="block text-[10px] font-brand font-semibold uppercase tracking-wide text-gray-500 dark:text-tm-dark-muted mb-1">API Key</label>
          <div className="flex gap-1">
            <input type={showKey ? 'text' : 'password'} value={apiKey} onChange={e => setApiKey(e.target.value)} placeholder="Your JotForm API key" className={`flex-1 ${inputCls}`} />
            <button onClick={() => setShowKey(s => !s)} className="px-2 py-1 text-[10px] border border-gray-300 dark:border-tm-dark-border rounded-md font-brand text-gray-500 dark:text-tm-dark-muted hover:bg-gray-100 dark:hover:bg-tm-dark-surface transition-colors">
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>
          <p className="text-[10px] text-gray-400 dark:text-tm-dark-muted mt-0.5">JotForm → My Account → API</p>
        </div>
      </div>

      {/* JotForm Columns */}
      <div className="mb-5">
        <div className="text-[10px] font-brand font-bold uppercase tracking-wide text-gray-500 dark:text-tm-dark-muted mb-1">JotForm Columns</div>
        <p className="text-[11px] text-gray-400 dark:text-tm-dark-muted mb-3">
          Add each column from your JotForm table (including hidden fields). Find the Question ID in JotForm form builder → right-click a field → Properties, or via JotForm API.
        </p>
        {columns.length > 0 && (
          <div className="border border-gray-200 dark:border-tm-dark-border rounded-lg overflow-hidden mb-3">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-gray-100 dark:bg-tm-dark-card text-[10px] font-brand uppercase tracking-wide text-gray-500 dark:text-tm-dark-muted">
                  <th className="px-3 py-2 text-left">Column Name (as in JotForm Table)</th>
                  <th className="px-3 py-2 text-left w-24">Question ID</th>
                  <th className="px-3 py-2 w-12"></th>
                </tr>
              </thead>
              <tbody>
                {columns.map((col, i) => (
                  <tr key={col.qid} className={i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-row-alt'}>
                    <td className="px-3 py-1.5 font-brand text-gray-700 dark:text-tm-dark-text">{col.name}</td>
                    <td className="px-3 py-1.5 font-mono text-gray-500 dark:text-tm-dark-muted">{col.qid}</td>
                    <td className="px-3 py-1.5 text-right">
                      <button onClick={() => removeColumn(col.qid)} className="text-[10px] text-red-500 hover:text-red-700 font-brand transition-colors">Remove</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="flex gap-2 items-center">
          <input
            type="text"
            value={newName}
            onChange={e => setNewName(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addColumn()}
            placeholder="Column name (e.g. Site)"
            className={`flex-1 ${inputCls}`}
          />
          <input
            type="text"
            value={newQid}
            onChange={e => setNewQid(e.target.value)}
            onKeyDown={e => e.key === 'Enter' && addColumn()}
            placeholder="QID (e.g. 3)"
            className={`w-24 ${inputCls}`}
          />
          <button
            onClick={addColumn}
            disabled={!newName.trim() || !newQid.trim()}
            className="px-3 py-1.5 text-xs bg-tm-navy dark:bg-tm-dark-nav text-white font-brand rounded-md hover:brightness-110 transition-all disabled:opacity-40"
          >
            + Add
          </button>
        </div>
      </div>

      {/* Field Mapping — rows = JotForm columns, dropdown = OpsPerformance source field */}
      {columns.length > 0 && (
        <div className="mb-5">
          <div className="text-[10px] font-brand font-bold uppercase tracking-wide text-gray-500 dark:text-tm-dark-muted mb-2">Field Mapping</div>
          <div className="border border-gray-200 dark:border-tm-dark-border rounded-lg overflow-hidden">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-gray-100 dark:bg-tm-dark-card text-[10px] font-brand uppercase tracking-wide text-gray-500 dark:text-tm-dark-muted">
                  <th className="px-3 py-2 text-left w-1/2">JotForm Column</th>
                  <th className="px-3 py-2 text-left">← OpsPerformance Field</th>
                </tr>
              </thead>
              <tbody>
                {columns.map((col, i) => (
                  <tr key={col.qid} className={i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-row-alt'}>
                    <td className="px-3 py-1.5 font-brand text-gray-700 dark:text-tm-dark-text">{col.name}</td>
                    <td className="px-3 py-1.5">
                      <select
                        value={mappings[col.qid] || ''}
                        onChange={e => setMappings(m => ({ ...m, [col.qid]: e.target.value }))}
                        className={`w-full ${inputCls} py-1`}
                      >
                        <option value="">— not mapped —</option>
                        {JOTFORM_SOURCE_FIELDS.map(src => (
                          <option key={src.key} value={src.key}>{src.label}</option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <div className="flex items-center gap-3">
        <button
          onClick={saveConfig}
          disabled={saving || !formId.trim()}
          className="px-4 py-1.5 text-xs bg-tm-teal text-tm-navy font-brand font-semibold rounded-md hover:brightness-110 transition-all disabled:opacity-50"
        >
          {saving ? 'Saving…' : 'Save Integration Config'}
        </button>
        {savedOk && <span className="text-[11px] text-green-600 dark:text-green-400 font-brand">✓ Saved</span>}
      </div>
    </div>
  )
}

// ── Downtime Admin Tab ────────────────────────────────────────────────────────
function DowntimeAdminTab({ locations }) {
  const [selectedLocId, setSelectedLocId] = useState('')
  const [reasons,       setReasons]       = useState([])
  const [logs,          setLogs]          = useState([])
  const [newLabel,      setNewLabel]      = useState('')
  const [newType,       setNewType]       = useState('reason')
  const [loadingLogs,   setLoadingLogs]   = useState(false)
  const [showCancelled, setShowCancelled] = useState(false)
  const [showApiKey,  setShowApiKey]  = useState(false)
  const [copiedItem,  setCopiedItem]  = useState('')

  const sbUrl  = import.meta.env.VITE_SUPABASE_URL       || ''
  const sbAnon = supabasePublicKey || ''
  const maskedKey = sbAnon ? sbAnon.slice(0, 20) + '…' + sbAnon.slice(-6) : '(not set)'

  const copyText = (text, key) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedItem(key)
      setTimeout(() => setCopiedItem(''), 2000)
    })
  }

  const enabledLocations = locations.filter(l => l.downtime_tracking_enabled)

  useEffect(() => { fetchReasons() }, [])

  useEffect(() => {
    if (!selectedLocId) { setLogs([]); return }
    fetchLogs()
  }, [selectedLocId])

  const fetchReasons = async () => {
    try {
      const { data } = await supabase.from('downtime_reasons').select('*').order('sort_order')
      setReasons(data || [])
    } catch {}
  }

  const fetchLogs = async () => {
    setLoadingLogs(true)
    try {
      const { data } = await supabase
        .from('downtime_logs')
        .select('*')
        .eq('location_id', selectedLocId)
        .order('started_at', { ascending: false })
        .limit(200)
      setLogs(data || [])
    } catch {}
    setLoadingLogs(false)
  }

  const addReason = async () => {
    const label = newLabel.trim()
    if (!label) return
    const maxOrder = reasons.filter(r => r.type === newType).reduce((m, r) => Math.max(m, r.sort_order || 0), -1)
    await supabase.from('downtime_reasons').insert({ type: newType, label, sort_order: maxOrder + 1, is_active: true })
    setNewLabel('')
    fetchReasons()
  }

  const toggleReason = async (r) => {
    await supabase.from('downtime_reasons').update({ is_active: !r.is_active }).eq('id', r.id)
    fetchReasons()
  }

  const deleteReason = async (id) => {
    if (!window.confirm('Remove this reason?')) return
    await supabase.from('downtime_reasons').delete().eq('id', id)
    fetchReasons()
  }

  const restoreLog = async (log) => {
    await supabase.from('downtime_logs').update({
      status: 'active', cancelled_at: null, cancelled_by: null, updated_at: new Date().toISOString(),
    }).eq('id', log.id)
    fetchLogs()
  }

  const fmtDt = (iso) => {
    if (!iso) return '—'
    return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  }

  const fmtDuration = (start, end) => {
    if (!start || !end) return '—'
    const mins = Math.round((new Date(end) - new Date(start)) / 60000)
    if (mins < 60) return `${mins}m`
    const h = Math.floor(mins / 60); const m = mins % 60
    return m > 0 ? `${h}h ${m}m` : `${h}h`
  }

  const visibleLogs = showCancelled ? logs : logs.filter(l => l.status !== 'cancelled')
  const downReasons = reasons.filter(r => r.type === 'reason')

  const StatusBadge = ({ status }) => {
    if (status === 'resolved')  return <span className="text-[10px] bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400 px-2 py-0.5 rounded-full font-brand font-semibold">Resolved</span>
    if (status === 'active')    return <span className="text-[10px] bg-red-100 text-red-600 dark:bg-red-900/30 dark:text-red-400 px-2 py-0.5 rounded-full font-brand font-semibold">Active</span>
    if (status === 'cancelled') return <span className="text-[10px] bg-gray-100 text-gray-500 dark:bg-tm-dark-card dark:text-tm-dark-muted px-2 py-0.5 rounded-full font-brand font-semibold">Cancelled</span>
    return null
  }

  return (
    <div className="space-y-8">
      <p className="text-xs text-gray-500 dark:text-tm-dark-muted">
        Manage downtime reason categories, view logs, and restore cancelled events. Enable tracking per site in the Locations tab.
      </p>


      {/* Reason management */}
      <div className="pt-6 border-t border-gray-200 dark:border-tm-dark-border">
        <h3 className="text-sm font-brand font-bold text-tm-blue dark:text-tm-teal mb-3 tracking-wide">Reason Categories</h3>
        <p className="text-xs text-gray-400 dark:text-tm-dark-muted mb-4">These apply across all sites and appear in the downtime modal dropdowns.</p>
        <div className="flex gap-2 items-center mb-4 flex-wrap">
          <input type="text" placeholder="New reason label…" value={newLabel}
            onChange={e => setNewLabel(e.target.value)} onKeyDown={e => e.key === 'Enter' && addReason()}
            className="border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-1.5 text-xs bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal font-brand w-52" />
          <button onClick={addReason} className="bg-tm-blue text-white px-3 py-1.5 rounded-md text-xs font-brand font-medium hover:bg-[#0E1D33] transition-colors">Add</button>
        </div>
        <div>
          {downReasons.length === 0
            ? <p className="text-xs text-gray-400 dark:text-tm-dark-muted italic">None added yet.</p>
            : <div className="space-y-1">
                {downReasons.map(r => (
                  <div key={r.id} className="flex items-center gap-2 py-1 border-b border-gray-100 dark:border-tm-dark-border">
                    <span className={`flex-1 text-sm font-brand ${!r.is_active ? 'line-through text-gray-400 dark:text-tm-dark-muted' : 'text-gray-700 dark:text-tm-dark-text'}`}>{r.label}</span>
                    <button onClick={() => toggleReason(r)}
                      className={`text-[10px] px-2 py-0.5 rounded transition-colors ${r.is_active ? 'bg-yellow-100 text-yellow-700 hover:bg-yellow-200' : 'bg-green-100 text-green-700 hover:bg-green-200'}`}>
                      {r.is_active ? 'Deactivate' : 'Reactivate'}
                    </button>
                    <button onClick={() => deleteReason(r.id)}
                      className="text-[10px] px-2 py-0.5 rounded bg-red-100 text-red-600 hover:bg-red-200 transition-colors">Delete</button>
                  </div>
                ))}
              </div>
          }
        </div>
      </div>

      {/* Downtime log */}
      <div className="pt-6 border-t border-gray-200 dark:border-tm-dark-border">
        <h3 className="text-sm font-brand font-bold text-tm-blue dark:text-tm-teal mb-3 tracking-wide">Downtime Log</h3>
        <div className="flex gap-3 items-center mb-4 flex-wrap">
          <select value={selectedLocId} onChange={e => setSelectedLocId(e.target.value)}
            className="border border-gray-300 dark:border-tm-dark-border rounded-md px-3 py-1.5 text-sm bg-white dark:bg-tm-dark-card text-gray-800 dark:text-tm-dark-text focus:outline-none focus:ring-1 focus:ring-tm-teal font-brand">
            <option value="">Select a site…</option>
            {enabledLocations.map(l => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          {selectedLocId && (
            <label className="flex items-center gap-2 text-xs font-brand text-gray-500 dark:text-tm-dark-muted cursor-pointer select-none">
              <input type="checkbox" checked={showCancelled} onChange={e => setShowCancelled(e.target.checked)} className="rounded" />
              Show cancelled
            </label>
          )}
        </div>
        {enabledLocations.length === 0 && (
          <p className="text-xs text-amber-600 dark:text-amber-400 font-brand">No sites have downtime tracking enabled. Enable it per site in the Locations tab.</p>
        )}
        {selectedLocId && (
          loadingLogs ? (
            <p className="text-xs text-gray-400 dark:text-tm-dark-muted font-brand py-4">Loading…</p>
          ) : visibleLogs.length === 0 ? (
            <p className="text-xs text-gray-400 dark:text-tm-dark-muted font-brand py-4">No downtime events recorded.</p>
          ) : (
            <InteractiveReportTable id="admin-downtime-history" label="Downtime log" className="text-left text-sm" actionColumn defaultSort={{ col: 'started', dir: 'desc' }}
      columns={[
      { key: 'status', label: 'Status', type: 'text', value: log => log.status },
      { key: 'type', label: 'Type', type: 'text', value: log => log.downtime_type },
      { key: 'started', label: 'Started', type: 'number', value: log => Date.parse(log.started_at) },
      { key: 'ended', label: 'Ended', type: 'number', value: log => Date.parse(log.ended_at) },
      { key: 'duration', label: 'Duration', type: 'number', value: log => Date.parse(log.ended_at) - Date.parse(log.started_at) },
      { key: 'reason', label: 'Reason', type: 'text', value: log => log.reason },
      { key: 'details', label: 'Details', type: 'text', value: log => log.details },
      { key: 'resolution', label: 'Resolution Notes', type: 'text', value: log => log.resolution_notes },
      { key: 'action-needed', label: 'CA?', type: 'number', value: log => log.corrective_action_needed == null ? null : Number(log.corrective_action_needed) },
    ]} rows={visibleLogs} renderRow={(log, i) => <tr key={log.id} className={`${i % 2 === 0 ? 'bg-white dark:bg-tm-dark-surface' : 'bg-gray-50 dark:bg-tm-dark-row-alt'} ${log.status === 'cancelled' ? 'opacity-60' : ''}`}>
                      <td className="px-3 py-2"><StatusBadge status={log.status} /></td>
                      <td className="px-3 py-2 whitespace-nowrap text-gray-600 dark:text-tm-dark-text">{log.downtime_type || '—'}</td>
                      <td className="px-3 py-2 whitespace-nowrap text-gray-600 dark:text-tm-dark-text">{fmtDt(log.started_at)}</td>
                      <td className="px-3 py-2 whitespace-nowrap text-gray-600 dark:text-tm-dark-text">{fmtDt(log.ended_at)}</td>
                      <td className="px-3 py-2 font-semibold text-gray-700 dark:text-tm-dark-text whitespace-nowrap">{fmtDuration(log.started_at, log.ended_at)}</td>
                      <td className="px-3 py-2 text-gray-600 dark:text-tm-dark-text max-w-[120px] truncate" title={log.reason}>{log.reason || '—'}</td>
                      <td className="px-3 py-2 text-gray-500 dark:text-tm-dark-muted max-w-[140px] truncate" title={log.details}>{log.details || ''}</td>
                      <td className="px-3 py-2 text-gray-500 dark:text-tm-dark-muted max-w-[160px] truncate" title={log.resolution_notes}>{log.resolution_notes || ''}</td>
                      <td className="px-3 py-2 text-center">
                        {log.corrective_action_needed === true  && <span  className="text-amber-600 dark:text-amber-400 font-bold cursor-default" title={log.corrective_action || "Corrective action needed"}>✓</span>}
                        {log.corrective_action_needed === false && <span className="text-gray-400">—</span>}
                        {log.corrective_action_needed == null  && <span className="text-gray-300 dark:text-tm-dark-muted text-[10px]">n/a</span>}
                      </td>
                      <td className="px-3 py-2">
                        {log.status === 'cancelled' && (
                          <button onClick={() => restoreLog(log)}
                            className="text-[10px] bg-blue-100 text-blue-700 hover:bg-blue-200 dark:bg-blue-900/30 dark:text-blue-300 px-2 py-0.5 rounded transition-colors font-brand">
                            Restore
                          </button>
                        )}
                      </td>
                    </tr>} />
          )
        )}
      </div>

      {/* PowerBI / Data Lake guide */}
      <div className="pt-6 border-t border-gray-200 dark:border-tm-dark-border">
        <h3 className="text-sm font-brand font-bold text-tm-blue dark:text-tm-teal mb-2 tracking-wide">Data Connection — PowerBI / Data Lake</h3>
        <p className="text-xs text-gray-500 dark:text-tm-dark-muted mb-4">Use the credentials and snippets below to connect PowerBI or any data pipeline to the downtime log.</p>

        {/* Credentials card */}
        <div className="bg-gray-50 dark:bg-tm-dark-card border border-gray-200 dark:border-tm-dark-border rounded-lg divide-y divide-gray-200 dark:divide-tm-dark-border mb-4 overflow-hidden">

          {/* API Base URL */}
          <div className="px-4 py-3">
            <div className="flex items-center justify-between mb-1">
              <span className="font-brand font-bold text-[10px] uppercase tracking-wide text-gray-400 dark:text-tm-dark-muted">API Base URL</span>
              {sbUrl && (
                <button onClick={() => copyText(sbUrl, 'url')}
                  className="text-[10px] px-2 py-0.5 rounded bg-tm-blue/10 dark:bg-tm-blue/20 text-tm-blue dark:text-tm-sky hover:bg-tm-blue/20 font-brand transition-colors">
                  {copiedItem === 'url' ? '✓ Copied' : 'Copy'}
                </button>
              )}
            </div>
            <code className="text-xs font-mono text-gray-700 dark:text-tm-dark-text break-all">{sbUrl || '(not set)'}</code>
          </div>

          {/* Anon key */}
          <div className="px-4 py-3">
            <div className="flex items-center justify-between mb-1">
              <span className="font-brand font-bold text-[10px] uppercase tracking-wide text-gray-400 dark:text-tm-dark-muted">Anon API Key</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setShowApiKey(v => !v)}
                  className="text-[10px] font-brand font-semibold text-tm-teal hover:text-tm-blue dark:hover:text-tm-sky transition-colors">
                  {showApiKey ? 'Hide' : 'Show'}
                </button>
                {sbAnon && (
                  <button onClick={() => copyText(sbAnon, 'key')}
                    className="text-[10px] px-2 py-0.5 rounded bg-tm-blue/10 dark:bg-tm-blue/20 text-tm-blue dark:text-tm-sky hover:bg-tm-blue/20 font-brand transition-colors">
                    {copiedItem === 'key' ? '✓ Copied' : 'Copy'}
                  </button>
                )}
              </div>
            </div>
            <code className="text-xs font-mono text-gray-700 dark:text-tm-dark-text break-all select-all">
              {showApiKey ? sbAnon || '(not set)' : maskedKey}
            </code>
            <p className="text-[10px] text-gray-400 dark:text-tm-dark-muted font-brand mt-1">
              Use for both <code>apikey</code> and <code>Authorization: Bearer</code> headers. Read-only access enforced by RLS.
            </p>
          </div>

          {/* Full endpoint */}
          {(() => {
            const endpoint = `${sbUrl}/rest/v1/downtime_logs?select=*,locations(name,site_code)&order=started_at.desc`
            return (
              <div className="px-4 py-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-brand font-bold text-[10px] uppercase tracking-wide text-gray-400 dark:text-tm-dark-muted">Full Endpoint URL</span>
                  {sbUrl && (
                    <button onClick={() => copyText(endpoint, 'endpoint')}
                      className="text-[10px] px-2 py-0.5 rounded bg-tm-blue/10 dark:bg-tm-blue/20 text-tm-blue dark:text-tm-sky hover:bg-tm-blue/20 font-brand transition-colors">
                      {copiedItem === 'endpoint' ? '✓ Copied' : 'Copy'}
                    </button>
                  )}
                </div>
                <code className="text-xs font-mono text-gray-700 dark:text-tm-dark-text break-all">{endpoint}</code>
              </div>
            )
          })()}

          {/* Headers */}
          {(() => {
            const key = showApiKey ? sbAnon : '{SUPABASE_ANON_KEY}'
            const headersText = `apikey: ${sbAnon}\nAuthorization: Bearer ${sbAnon}`
            return (
              <div className="px-4 py-3">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-brand font-bold text-[10px] uppercase tracking-wide text-gray-400 dark:text-tm-dark-muted">Required Headers</span>
                  {sbAnon && (
                    <button onClick={() => copyText(headersText, 'headers')}
                      className="text-[10px] px-2 py-0.5 rounded bg-tm-blue/10 dark:bg-tm-blue/20 text-tm-blue dark:text-tm-sky hover:bg-tm-blue/20 font-brand transition-colors">
                      {copiedItem === 'headers' ? '✓ Copied' : 'Copy'}
                    </button>
                  )}
                </div>
                <div className="text-xs font-mono text-gray-700 dark:text-tm-dark-text">
                  <div>apikey: {key}</div>
                  <div>Authorization: Bearer {key}</div>
                </div>
              </div>
            )
          })()}
        </div>

        {/* Power Query M */}
        {(() => {
          const pqm = `let
  url  = "${sbUrl}/rest/v1/downtime_logs"
       & "?select=id,location_id,started_at,ended_at,downtime_type,reason"
       & ",details,resolution_notes,corrective_action_needed,corrective_action"
       & ",status,created_at,locations(name,site_code)&order=started_at.desc",
  hdrs = [apikey="${sbAnon}",
          Authorization="Bearer ${sbAnon}"],
  src  = Json.Document(Web.Contents(url,[Headers=hdrs])),
  tbl  = Table.FromList(src,Splitter.SplitByNothing()),
  exp1 = Table.ExpandRecordColumn(tbl,"Column1",
           {"id","location_id","started_at","ended_at","downtime_type","reason",
            "details","resolution_notes","corrective_action_needed","corrective_action",
            "status","created_at","locations"}),
  exp2 = Table.ExpandRecordColumn(exp1,"locations",
           {"name","site_code"},{"location_name","site_code"})
in exp2`
          return (
            <div className="bg-gray-50 dark:bg-tm-dark-card border border-gray-200 dark:border-tm-dark-border rounded-lg overflow-hidden">
              <div className="flex items-center justify-between px-4 py-2 border-b border-gray-200 dark:border-tm-dark-border">
                <span className="font-brand font-bold text-[10px] uppercase tracking-wide text-gray-400 dark:text-tm-dark-muted">Power Query M — paste into PowerBI</span>
                <button onClick={() => copyText(pqm, 'pqm')}
                  className="text-[10px] px-2 py-0.5 rounded bg-tm-blue/10 dark:bg-tm-blue/20 text-tm-blue dark:text-tm-sky hover:bg-tm-blue/20 font-brand transition-colors">
                  {copiedItem === 'pqm' ? '✓ Copied' : 'Copy'}
                </button>
              </div>
              <pre className="px-4 py-3 text-[10px] font-mono text-gray-700 dark:text-tm-dark-text whitespace-pre-wrap leading-relaxed overflow-x-auto">
                {showApiKey ? pqm : pqm.replace(new RegExp(sbAnon.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g'), maskedKey)}
              </pre>
            </div>
          )
        })()}
      </div>

    </div>
  )
}
