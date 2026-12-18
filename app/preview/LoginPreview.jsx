import { useState } from 'react'

export default function LoginPreview({ onPreview }) {
  const [sampleRole, setSampleRole] = useState('admin')
  return <>
    <p>Explore TM Ops with sample data. No email or password is needed.</p>
    <div>
      <label htmlFor="sample-role" className="tm-field-label">Preview as</label>
      <select id="sample-role" className="tm-field" value={sampleRole} onChange={event => setSampleRole(event.target.value)}>
        <option value="admin">Administrator</option>
        <option value="store">General Manager</option>
      </select>
    </div>
    <button type="button" className="tm-primary" onClick={() => onPreview(sampleRole)}>
      Explore sample dashboard <span aria-hidden="true">→</span>
    </button>
  </>
}
