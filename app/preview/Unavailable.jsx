import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'

export default function Unavailable({ onClose }) {
  const dialog = useRef(null)
  useEffect(() => {
    const panel = dialog.current
    panel?.showModal()
    return () => panel?.close()
  }, [])
  const notice = <>
    <h1 className="text-xl font-bold" id="preview-unavailable">Available in TM Ops</h1>
    <p className="my-4">This sample includes the dashboard only. Sign in to TM Ops to use this feature.</p>
    {onClose ? <button className="tm-primary" onClick={onClose}>Close</button> :
      <Link to="/insights" className="tm-primary">Back to dashboard</Link>}
  </>
  return onClose
    ? <dialog ref={dialog} aria-labelledby="preview-unavailable" onCancel={onClose}
        className="tm-shared-panel mx-auto max-w-sm rounded-xl p-6 backdrop:bg-black/40">{notice}</dialog>
    : <main className="mx-auto max-w-lg p-6">{notice}</main>
}
