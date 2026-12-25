import { useState } from 'react'
import { EntryControls } from '../hooks/useEntryLocation'
import { Outlet } from 'react-router-dom'
import NavBar from './NavBar'
import '../styles/reportsColors.css'

export default function SiteEntryLayout() {
  const [controls, publish] = useState(null)
  return <div className="tm-site-entry-shell min-h-screen bg-tm-cream dark:bg-tm-dark-bg">
    <NavBar entry={controls} />
    <div className="tm-site-entry-content min-w-0"><EntryControls.Provider value={publish}><Outlet /></EntryControls.Provider></div>
  </div>
}
