import TrademarkLogo from '../components/TrademarkLogo'
import { useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { managementAudits } from '../utils/managementAudits.js'
import { authConfigured, supabase } from '../lib/supabase'
import '../styles/login.css'

function WashWaves() {
  return <svg viewBox="0 0 612 196" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4">
    {Array.from({ length: 15 }, (_, i) => (
      <path key={i} opacity={1 - i * 0.048}
        d={`M1 ${92 + i * 6} C102 ${-42 + i * 8} 195 ${-10 + i * 7} 297 ${73 + i * 4}
          S513 ${209 + i * 1.6} 611 ${3 + i * 6.5}`} />
    ))}
  </svg>
}

function signInError(error) {
  if (error?.name === 'AuthRetryableFetchError' || /failed to fetch|load failed|networkerror/i.test(error?.message)) {
    return 'TM Ops could not reach the sign-in service. Check your connection and try again.'
  }
  return error?.message || 'Sign-in could not be completed. Please try again.'
}

export default function Login({ preview }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()
  const { state } = useLocation()
  const auditReturn = managementAudits.find(audit => audit.path === state?.auditReturn)?.path

  const handleSubmit = async event => {
    event.preventDefault()
    if (!authConfigured || loading) return
    setLoading(true)
    setError('')
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password })
      if (error) setError(signInError(error))
      else navigate(auditReturn || '/insights', { replace: true })
    } catch (error) {
      setError(signInError(error))
    } finally {
      setLoading(false)
    }
  }

  return (
    <main data-update-safe-view={!email && !password && !loading || undefined} data-update-block={loading || undefined} className="tm-signin">
      <div className="tm-signin-hero">
        <div>
          <p>Trademark Car Wash <span>/</span> Operations</p>
          <p>One clear view<br />of every shift.</p>
          <WashWaves />
        </div>
      </div>
      <div className="tm-signin-side">
        <section className="tm-signin-card" aria-labelledby="login-heading">
          <div className="tm-signin-brand"><TrademarkLogo size="sm" />TM Ops Performance</div>
          <h1 id="login-heading">Welcome back</h1>
          {!authConfigured ? (
            <div className="tm-signin-preview">
              {preview || <p role="status">Sign-in is unavailable on this build. Open TM Ops to sign in to your account.</p>}
              <a href="https://ops.tmcw.app/">Sign in to TM Ops</a>
            </div>
          ) : <form onSubmit={handleSubmit} aria-busy={loading}>
            <div>
              <label htmlFor="login-email" className="tm-field-label">Email</label>
              <input id="login-email" name="email" type="email" required autoComplete="email" autoCapitalize="none"
                className="tm-field" value={email} onChange={event => setEmail(event.target.value)} />
            </div>
            <div>
              <label htmlFor="login-password" className="tm-field-label">Password</label>
              <div className="tm-signin-password">
                <input id="login-password" name="password" type={visible ? 'text' : 'password'} required
                  autoComplete="current-password" className="tm-field" value={password} onChange={event => setPassword(event.target.value)} />
                <button type="button" aria-label={visible ? 'Hide password' : 'Show password'}
                  aria-controls="login-password" onClick={() => setVisible(!visible)}>
                  <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
                    <path d="M2 12Q12 -3 22 12Q12 27 2 12Z" />
                    <circle cx="12" cy="12" r="3" />
                    {visible && <path d="M3 3L21 21" />}
                  </svg>
                </button>
              </div>
            </div>
            {error && <p role="alert" className="tm-form-error">{error}</p>}
            <button type="submit" disabled={loading} className="tm-primary">
              {loading ? 'Signing in…' : <>Sign in <span aria-hidden="true">→</span></>}
            </button>
          </form>}
        </section>
      </div>
    </main>
  )
}
