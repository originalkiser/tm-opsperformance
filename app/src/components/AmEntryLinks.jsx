import { useLayoutEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useComplianceAccess } from '../hooks/useComplianceAccess'
import { sections, sectionPath, reviewPath, workspacePath, sectionFor } from '../leadership/amNavigation.js'

export default function AmEntryLinks({ workspace, access, close }) {
  const { pathname, search, state } = useLocation()
  const permissions = useComplianceAccess(!access)
  const selected = pathname === '/am-entry' ? 'entry' : pathname === reviewPath ? 'review'
    : pathname === workspacePath ? workspace?.tab ?? sectionFor(search) : null
  const links = [['entry', 'Manager Scorecard'], ...Object.entries(sections)]
  const visible = (access ?? permissions).visible
  const group = useRef(null)
  useLayoutEffect(() => {
    if (visible) group.current?.scrollIntoView({ block: 'nearest' })
  }, [visible])
  if (visible) links.push(['review', 'Area Manager Daily Market Review'])
  const weekDate = workspace?.date ?? state?.weekDate
  return <div ref={group} id="am-entry-sections" className="tm-am-links" role="group" aria-label="Leadership sections">
    {links.map(([id, label]) => {
      const current = id === selected ? 'page' : undefined
      if (workspace?.locked) return <span key={id} className="tm-rail-link" aria-current={current} aria-disabled="true">{label}</span>
      return <Link key={id} className="tm-rail-link" aria-current={current}
        to={id === 'entry' ? '/am-entry' : id === 'review' ? reviewPath : sectionPath(id)} state={{ weekDate }} onClick={close}>{label}</Link>
    })}
    {workspace?.locked && <p className="px-2 py-1 text-xs">Finish your current task to switch sections.</p>}
  </div>
}
