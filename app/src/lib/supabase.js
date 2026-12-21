import { delegatedFetch } from '../utils/impersonation'
import { viewFetch } from '../utils/managerViewPolicy'
import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL

// The new-style publishable key (sb_publishable_…) wins when it's configured; otherwise
// the legacy anon key keeps being used. Both are public by design (row-level security is
// what protects the data). Adding/removing the publishable variable is the switch.
export const supabasePublicKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY

export const authConfigured = Boolean(supabaseUrl && supabasePublicKey
  && supabaseUrl !== 'https://placeholder.supabase.co' && supabasePublicKey !== 'placeholder-key')

export const supabase = createClient(
  supabaseUrl || 'https://placeholder.supabase.co',
  supabasePublicKey || 'placeholder-key',
  { global: { fetch: delegatedFetch(viewFetch) } }
)
