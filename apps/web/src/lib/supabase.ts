import { createClient, type SupabaseClient } from '@supabase/supabase-js'

function safeClientKey(raw?: string | null): string {
  const key = (raw || '').trim()
  if (!key || key.startsWith('sb_secret_') || key.includes('your-key')) return ''
  return key
}

const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim()
const envKey = safeClientKey(
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY,
)

let activeUrl = envUrl && !envUrl.includes('your-project') ? envUrl : ''
let activeKey = envKey
let client: SupabaseClient | null =
  activeUrl && activeKey
    ? createClient(activeUrl, activeKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
        },
      })
    : null

export function hasSupabaseClient(): boolean {
  return Boolean(client)
}

export function getSupabaseClient(): SupabaseClient | null {
  return client
}

export function ensureSupabaseClient(url?: string | null, publishableKey?: string | null): SupabaseClient | null {
  if (client) return client
  const cleanUrl = (url || '').trim()
  const cleanKey = safeClientKey(publishableKey)
  if (!cleanUrl || !cleanKey || cleanUrl.includes('your-project')) return null
  activeUrl = cleanUrl
  activeKey = cleanKey
  client = createClient(activeUrl, activeKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  })
  return client
}
