import { Outlet } from 'react-router-dom'
import NavBar from './NavBar'
import '../styles/reportsColors.css'

export default function SiteEntryLayout() {
  return <div className="tm-site-entry-shell min-h-screen bg-tm-cream dark:bg-tm-dark-bg">
    <NavBar />
    <div className="tm-site-entry-content min-w-0"><Outlet /></div>
  </div>
}
