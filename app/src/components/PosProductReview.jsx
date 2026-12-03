import { useState } from 'react'
import { membershipProductTiers } from '../utils/posMembership.js'

const activities = { new: 'New signup', regular: 'Reactivation', grace: 'Grace reactivation', cancel: 'Cancellation', decline: 'Decline', unresolved: 'Unresolved' }

function ProductRow({ product, quantities, disabled, classify }) {
  const [tier, setTier] = useState('')
  return <li className="flex flex-wrap items-center gap-2">
    <span className="mr-auto"><strong>{product}</strong> · {Object.entries(quantities).map(([key, count]) => `${activities[key]} ${count}`).join(', ')}</span>
    {!!classify && <>
      <select aria-label={`Tier for ${product}`} className="rounded border p-1 dark:bg-tm-dark-card" value={tier}
        disabled={disabled} onChange={event => setTier(event.target.value)}>
        <option value="">Choose tier</option>
        {membershipProductTiers.map(value => <option key={value} value={value}>{value === 'non-tier' ? 'Non-Tier' : value[0].toUpperCase() + value.slice(1)}</option>)}
      </select>
      <button type="button" className="rounded border px-2 py-1 font-semibold disabled:opacity-50"
        disabled={disabled || !tier} onClick={() => classify(product, tier)}>Save classification</button>
    </>}
  </li>
}

export default function PosProductReview({ products, disabled, classify }) {
  if (!products?.length) return null
  return <details open className="rounded border p-2 dark:border-tm-dark-border">
    <summary className="cursor-pointer font-semibold">{products.length} unclassified POS {products.length === 1 ? 'product' : 'products'}</summary>
    <p className="my-2 text-xs">Unclassified activity can be saved. Unclassified products do not earn new-sale credit or count toward P-Mix unless an existing approved exception applies.</p>
    <ul className="space-y-2">{products.map(item => <ProductRow key={item.product} {...item} disabled={disabled} classify={classify} />)}</ul>
  </details>
}
