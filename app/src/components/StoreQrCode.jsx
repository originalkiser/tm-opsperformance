import { useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { supabase } from '../lib/supabase'
import { checklistGuestUrl } from '../utils/checklistAccess'

// Render with key={location.id} so a code never carries over to another store.
export default function StoreQrCode({ location, disabled = false }) {
  const [image, setImage] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  async function show() {
    if (busy) return
    setBusy(true); setError('')
    try {
      const { data, error } = await supabase.rpc('store_checklist_qr', { p_location: location.id })
      if (error) throw error
      if (data?.active === false) throw new Error('QR access is off for this store. Ask an Admin to create its QR code.')
      if (!/^[a-f0-9]{64}$/.test(data?.token || '')) throw new Error('The store QR code could not be loaded. Try again.')
      const code = await QRCode.toDataURL(checklistGuestUrl(window.location, data.token), { errorCorrectionLevel: 'M', width: 640, margin: 4, color: { dark: '#10233fff', light: '#ffffffff' } })
      if (alive.current) setImage(code)
    } catch (error) { if (alive.current) setError(error.message) }
    finally { if (alive.current) setBusy(false) }
  }
  return <section aria-label="Store checklist QR code" className="space-y-3">
    <button type="button" aria-expanded={!!image} disabled={busy || disabled} className="min-h-12 rounded border px-4 font-semibold disabled:opacity-60" onClick={() => image ? setImage('') : show()}>
      {busy ? 'Loading QR code…' : image ? 'Hide store QR code' : 'Show store QR code'}
    </button>
    {disabled && <p className="text-sm">Switch to Admin View to show the QR code.</p>}
    {error && <p role="alert" className="text-red-600 dark:text-red-300">{error}</p>}
    {image && <div className="space-y-2 rounded-xl border bg-white p-4 text-center dark:bg-tm-dark-surface">
      <h2 className="text-lg font-bold">{location.site_code} · Store Checklists</h2>
      <img src={image} alt={`${location.site_code} store checklist QR code`} className="mx-auto w-80 max-w-full bg-white" />
      <p className="text-sm">Scan with a phone to open all seven checklists. No login needed, so only share it with staff at this store. Printed codes still work.</p>
    </div>}
  </section>
}
