import { createContext, useContext, useLayoutEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { recordPage, workspacePage } from '../utils/pageHistory.js'

const History = createContext(null)

export function PageHistory({ children }) {
  const history = useRef({ pages: [] })
  return <History.Provider value={history.current}>{children}</History.Provider>
}

export default function PreviousPage({ entry, reports, workspace }) {
  const history = useContext(History)
  const route = useLocation()
  const [previous, setPrevious] = useState(null)
  useLayoutEffect(() => {
    const page = workspacePage(route, entry, reports, workspace)
    setPrevious(history && page ? recordPage(history, page) : null)
  }, [history, route, entry?.tab, reports?.selected, workspace?.date])

  const props = { className: 'tm-previous', title: 'Previous Page', 'aria-label': 'Previous Page' }
  const content = <>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 12H4m7-7-7 7 7 7" />
    </svg>
    <span>Previous Page</span>
  </>
  if (!previous || workspace?.locked) return <button {...props} type="button" disabled>{content}</button>

  // Use the same controls as the sidebar for views that share a route.
  const choose = route.pathname === previous.to.pathname &&
    (previous.state.entryTab ? entry?.choose : previous.state.report ? reports?.choose : null)
  if (choose) return <button {...props} type="button" onClick={() => {
    history.returning = previous
    choose(previous.state.entryTab || previous.state.report)
  }}>{content}</button>

  // A real internal link keeps the checklist and Daily Log leave guards active.
  return <Link {...props} to={previous.to} state={previous.state} replace onClick={event => {
    if (!event.defaultPrevented && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.button === 0)
      history.returning = previous
  }}>{content}</Link>
}
