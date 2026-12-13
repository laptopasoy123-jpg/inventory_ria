import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ApiError, api, invalidateApiCache, setApiAuthTokenProvider } from '@/lib/api'
import { ensureSupabaseClient, getSupabaseClient } from '@/lib/supabase'

export interface AuthProfile {
  id: string
  email: string
  fullName: string
  role: 'admin' | 'officer' | 'inspector'
  avatarUrl: string | null
  active?: boolean
  approvalStatus: 'pending' | 'approved' | 'rejected'
  canViewInventory: boolean
  canViewAssets: boolean
}

export interface MasterQuota {
  used: number
  limit: number
  remaining: number
  isFull: boolean
}

const LOCAL_TOKEN_KEY = 'inventra_local_token'
const GOOGLE_ROLE_INTENT_KEY = 'inventra_google_role_intent'
const GOOGLE_AUTH_INTENT_KEY = 'inventra_google_auth_intent'

export const useAuthStore = defineStore('auth', () => {
  const initialized = ref(false)
  const booting = ref(true)
  const bootProgress = ref(8)
  const bootStatus = ref('Menyiapkan aplikasi...')

  const mode = ref<'supabase' | 'local'>('supabase')
  const googleEnabled = ref(false)
  const user = ref<AuthProfile | null>(null)
  const accessToken = ref('')
  const passwordRecovery = ref(false)
  const masterQuotaNotice = ref('')
  const redirectError = ref('')
  const suggestRegister = ref(false)
  const suggestedEmail = ref('')
  const suggestedName = ref('')
  const pendingUsersCount = ref(0)
  const quota = ref<MasterQuota>({ used: 0, limit: 2, remaining: 2, isFull: false })

  let initPromise: Promise<void> | null = null
  let authListenerBound = false

  setApiAuthTokenProvider(() => accessToken.value)

  const isAuthenticated = computed(() => Boolean(user.value && accessToken.value))
  const isMaster = computed(() => user.value?.role === 'admin')
  const isApproved = computed(() => isMaster.value || user.value?.approvalStatus === 'approved')
  const isPendingApproval = computed(() => !isMaster.value && user.value?.approvalStatus === 'pending')
  const isRejected = computed(() => !isMaster.value && user.value?.approvalStatus === 'rejected')
  const userInitials = computed(() => {
    const name = (user.value?.fullName || user.value?.email || 'IN').trim()
    const parts = name.split(/\s+/).filter(Boolean)
    if (parts.length >= 2) return `${parts[0]![0]}${parts[1]![0]}`.toUpperCase()
    return name.slice(0, 2).toUpperCase()
  })
  const roleLabel = computed(() => {
    if (user.value?.role === 'admin') return 'Master'
    if (user.value?.role === 'inspector') return 'Inspector'
    return 'Staff'
  })

  async function refreshMe() {
    if (!accessToken.value) return null
    try {
      const res = await api<{ data: { profile: AuthProfile; quota: MasterQuota } }>('/api/auth/me', {
        headers: { Authorization: `Bearer ${accessToken.value}` },
      })
      user.value = res.data.profile
      quota.value = res.data.quota
      return res.data.profile
    } catch {
      return null
    }
  }

  async function refreshPendingCount() {
    if (!isMaster.value || !accessToken.value) {
      pendingUsersCount.value = 0
      return 0
    }
    try {
      const res = await api<{ data: { stats: { pending: number } } }>('/api/auth/users')
      pendingUsersCount.value = res.data.stats.pending || 0
      return pendingUsersCount.value
    } catch {
      return pendingUsersCount.value
    }
  }

  async function refreshQuota() {
    try {
      const res = await api<{ data: MasterQuota; mode?: 'supabase' | 'local' }>('/api/auth/master-quota')
      quota.value = res.data
      if (res.mode) mode.value = res.mode
    } catch {
      // Keep last known quota on transient network error
    }
  }

  async function syncSupabaseSession(
    token: string,
    intent: 'login' | 'register' = 'login',
    desiredAccountType?: 'master' | 'staff',
    meta?: { email?: string; fullName?: string; avatarUrl?: string | null },
  ) {
    accessToken.value = token
    const res = await api<{
      data: { profile: AuthProfile; quota: MasterQuota; masterQuotaBlocked?: boolean }
    }>('/api/auth/sync-profile', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify({
        intent,
        ...(desiredAccountType ? { desiredAccountType } : {}),
        ...(meta?.email ? { email: meta.email } : {}),
        ...(meta?.fullName ? { fullName: meta.fullName } : {}),
        ...(meta?.avatarUrl ? { avatarUrl: meta.avatarUrl } : {}),
      }),
    })
    user.value = res.data.profile
    quota.value = res.data.quota
    if (res.data.masterQuotaBlocked) {
      masterQuotaNotice.value =
        'Pendaftaran akun Master sudah penuh. Akun Google Anda masuk sebagai Staff.'
    }
    return res.data
  }

  function bindSupabaseListener() {
    const client = getSupabaseClient()
    if (!client || authListenerBound) return
    authListenerBound = true
    client.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') {
        passwordRecovery.value = true
      }
      if (event === 'SIGNED_OUT') {
        user.value = null
        accessToken.value = ''
        passwordRecovery.value = false
        invalidateApiCache()
      } else if (session?.access_token) {
        accessToken.value = session.access_token
      }
    })
  }

  async function init() {
    if (initialized.value) return
    if (initPromise) return initPromise

    initPromise = (async () => {
      booting.value = true
      bootProgress.value = 18
      bootStatus.value = 'Menghubungkan layanan autentikasi...'

      try {
        const cfg = await api<{
          data: {
            mode: 'supabase' | 'local'
            supabaseUrl: string
            supabasePublishableKey: string
            googleEnabled: boolean
            masterQuota: MasterQuota
          }
        }>('/api/auth/config')

        mode.value = cfg.data.mode
        quota.value = cfg.data.masterQuota
        const sb = ensureSupabaseClient(cfg.data.supabaseUrl, cfg.data.supabasePublishableKey)
        googleEnabled.value = Boolean(sb)
      } catch {
        // Fallback to build-time env client if API unreachable briefly
        googleEnabled.value = Boolean(getSupabaseClient())
      }

      bootProgress.value = 52
      bootStatus.value = 'Memeriksa sesi pengguna...'

      const sb = getSupabaseClient()
      if (sb) {
        bindSupabaseListener()
        if (typeof window !== 'undefined' && window.location.hash.includes('type=recovery')) {
          passwordRecovery.value = true
        }
        try {
          const { data } = await sb.auth.getSession()
          const session = data.session
          if (session?.access_token) {
            bootProgress.value = 78
            bootStatus.value = 'Menyinkronkan profil akun...'
            const pendingRole =
              typeof sessionStorage !== 'undefined'
                ? (sessionStorage.getItem(GOOGLE_ROLE_INTENT_KEY) as 'master' | 'staff' | null)
                : null
            const pendingIntent =
              typeof sessionStorage !== 'undefined'
                ? (sessionStorage.getItem(GOOGLE_AUTH_INTENT_KEY) as 'login' | 'register' | null)
                : null
            if (typeof sessionStorage !== 'undefined') {
              sessionStorage.removeItem(GOOGLE_ROLE_INTENT_KEY)
              sessionStorage.removeItem(GOOGLE_AUTH_INTENT_KEY)
            }
            const uMeta = (session.user?.user_metadata || {}) as Record<string, unknown>
            const email = session.user?.email || ''
            const fullName = String(uMeta.full_name || uMeta.name || '').trim()
            try {
              await syncSupabaseSession(session.access_token, pendingIntent || 'login', pendingRole || undefined, {
                email: email || undefined,
                fullName: fullName || undefined,
                avatarUrl:
                  (typeof uMeta.avatar_url === 'string' ? uMeta.avatar_url : null) ||
                  (typeof uMeta.picture === 'string' ? uMeta.picture : null),
              })
            } catch (syncErr) {
              // Unregistered Google user attempted Login (404) or Master full (409) -> clear session & prompt to register
              await sb.auth.signOut().catch(() => {})
              user.value = null
              accessToken.value = ''
              redirectError.value =
                syncErr instanceof Error
                  ? syncErr.message
                  : 'Akun tidak ditemukan di database. Silakan daftar akun terlebih dahulu.'
              if (syncErr instanceof ApiError && syncErr.status === 404) {
                suggestRegister.value = true
                suggestedEmail.value = email
                suggestedName.value = fullName
              }
            }
          }
        } catch {
          user.value = null
          accessToken.value = ''
        }
      }

      if (!user.value) {
        // Check local mode token if no Supabase session active
        const savedToken = typeof localStorage !== 'undefined' ? localStorage.getItem(LOCAL_TOKEN_KEY) || '' : ''
        if (savedToken) {
          bootProgress.value = 78
          bootStatus.value = 'Memverifikasi sesi...'
          accessToken.value = savedToken
          try {
            const res = await api<{ data: { profile: AuthProfile; quota: MasterQuota } }>('/api/auth/me', {
              headers: { Authorization: `Bearer ${savedToken}` },
            })
            user.value = res.data.profile
            quota.value = res.data.quota
          } catch {
            accessToken.value = ''
            user.value = null
            if (typeof localStorage !== 'undefined') localStorage.removeItem(LOCAL_TOKEN_KEY)
          }
        }
      }

      bootProgress.value = 100
      bootStatus.value = 'Siap'
      initialized.value = true

      // Brief smooth settle so the DaySheet.id progress bar visibly completes to 100%
      await new Promise((r) => setTimeout(r, 240))
      booting.value = false
    })()

    return initPromise
  }

  async function signInWithPassword(email: string, password: string) {
    const cleanEmail = email.trim().toLowerCase()
    const sb = getSupabaseClient()
    suggestRegister.value = false

    if (sb && mode.value === 'supabase') {
      // Check first if account exists in database so unregistered users get a clear message
      try {
        const check = await api<{ data: { exists: boolean; active: boolean } }>('/api/auth/check-account', {
          method: 'POST',
          body: JSON.stringify({ email: cleanEmail }),
        })
        if (!check.data.exists) {
          suggestRegister.value = true
          suggestedEmail.value = cleanEmail
          throw new Error('Akun tidak ditemukan di database. Silakan daftar akun terlebih dahulu.')
        }
        if (!check.data.active) {
          throw new Error('Akun ini sedang nonaktif. Hubungi Master.')
        }
      } catch (checkErr) {
        if (checkErr instanceof Error && /tidak ditemukan|nonaktif/i.test(checkErr.message)) {
          throw checkErr
        }
      }

      const { data, error } = await sb.auth.signInWithPassword({ email: cleanEmail, password })
      if (error || !data.session?.access_token) {
        const msg = error?.message || 'Kata sandi tidak sesuai.'
        if (/invalid login credentials/i.test(msg)) {
          throw new Error('Kata sandi tidak sesuai.')
        }
        throw new Error(msg)
      }
      await syncSupabaseSession(data.session.access_token, 'login')
      return user.value
    }

    try {
      const res = await api<{
        data: { token: string; user: AuthProfile; quota: MasterQuota }
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: cleanEmail, password }),
      })
      accessToken.value = res.data.token
      user.value = res.data.user
      quota.value = res.data.quota
      if (typeof localStorage !== 'undefined') localStorage.setItem(LOCAL_TOKEN_KEY, res.data.token)
      return user.value
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        suggestRegister.value = true
        suggestedEmail.value = cleanEmail
      }
      throw err
    }
  }

  async function signInWithGoogle(intent: 'login' | 'register' = 'login', desiredRole: 'master' | 'staff' = 'staff') {
    const sb = getSupabaseClient()
    if (!sb) {
      throw new Error(
        'Login Google memerlukan konfigurasi Supabase (SUPABASE_URL & SUPABASE_PUBLISHABLE_KEY) serta Google Provider aktif di Supabase Dashboard.',
      )
    }
    if (intent === 'register' && desiredRole === 'master' && quota.value.isFull) {
      throw new Error('Pendaftaran akun Master sudah penuh. Silakan pilih peran Staff.')
    }
    if (typeof sessionStorage !== 'undefined') {
      sessionStorage.setItem(GOOGLE_AUTH_INTENT_KEY, intent)
      sessionStorage.setItem(GOOGLE_ROLE_INTENT_KEY, desiredRole)
    }
    const redirectTo = `${window.location.origin}/login`
    const { error } = await sb.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo,
        queryParams: { access_type: 'offline', prompt: 'select_account' },
      },
    })
    if (error) throw new Error(error.message || 'Gagal memulai login dengan Google.')
  }

  async function registerAccount(payload: {
    fullName: string
    email: string
    password: string
    accountType: 'master' | 'staff'
  }) {
    const res = await api<{
      data: {
        id: string
        email: string
        fullName: string
        role: 'admin' | 'officer'
        approvalStatus?: 'pending' | 'approved' | 'rejected'
        canViewInventory?: boolean
        canViewAssets?: boolean
        token?: string
        quota: MasterQuota
      }
      message?: string
    }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    })

    quota.value = res.data.quota

    // Auto sign-in immediately after registration
    if (mode.value === 'local' && res.data.token) {
      accessToken.value = res.data.token
      user.value = {
        id: res.data.id,
        email: res.data.email,
        fullName: res.data.fullName,
        role: res.data.role,
        avatarUrl: null,
        approvalStatus: res.data.approvalStatus || (res.data.role === 'admin' ? 'approved' : 'pending'),
        canViewInventory: res.data.canViewInventory !== false,
        canViewAssets: res.data.canViewAssets !== false,
      }
      if (typeof localStorage !== 'undefined') localStorage.setItem(LOCAL_TOKEN_KEY, res.data.token)
    } else {
      await signInWithPassword(payload.email, payload.password)
    }
    return res
  }

  async function requestPasswordReset(email: string): Promise<{ mode: 'supabase' | 'local'; localToken?: string; message: string }> {
    const cleanEmail = email.trim().toLowerCase()
    const sb = getSupabaseClient()
    if (sb && mode.value === 'supabase') {
      const { error } = await sb.auth.resetPasswordForEmail(cleanEmail, {
        redirectTo: `${window.location.origin}/login?mode=reset`,
      })
      if (error) throw new Error(error.message || 'Gagal mengirim tautan reset kata sandi.')
      return {
        mode: 'supabase',
        message: `Tautan atur ulang kata sandi telah dikirim ke ${cleanEmail}. Periksa inbox atau folder spam Anda.`,
      }
    }

    const res = await api<{ data: { resetToken: string }; message?: string }>('/api/auth/local-forgot', {
      method: 'POST',
      body: JSON.stringify({ email: cleanEmail }),
    })
    return {
      mode: 'local',
      localToken: res.data.resetToken,
      message: res.message || 'Token reset kata sandi berhasil dibuat.',
    }
  }

  async function resetPassword(newPassword: string, localToken?: string) {
    const sb = getSupabaseClient()
    if (sb && mode.value === 'supabase') {
      const { error } = await sb.auth.updateUser({ password: newPassword })
      if (error) throw new Error(error.message || 'Gagal memperbarui kata sandi.')
      passwordRecovery.value = false
      return
    }
    if (!localToken) throw new Error('Token reset kata sandi tidak ditemukan.')
    await api('/api/auth/local-reset', {
      method: 'POST',
      body: JSON.stringify({ token: localToken, password: newPassword }),
    })
    passwordRecovery.value = false
  }

  async function signOut() {
    const sb = getSupabaseClient()
    if (sb) {
      await sb.auth.signOut().catch(() => {})
    }
    if (accessToken.value) {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {})
    }
    user.value = null
    accessToken.value = ''
    passwordRecovery.value = false
    masterQuotaNotice.value = ''
    if (typeof localStorage !== 'undefined') localStorage.removeItem(LOCAL_TOKEN_KEY)
    invalidateApiCache()
    await refreshQuota()
  }

  return {
    initialized,
    booting,
    bootProgress,
    bootStatus,
    mode,
    googleEnabled,
    user,
    accessToken,
    passwordRecovery,
    masterQuotaNotice,
    redirectError,
    suggestRegister,
    suggestedEmail,
    suggestedName,
    quota,
    isAuthenticated,
    isMaster,
    isApproved,
    isPendingApproval,
    isRejected,
    pendingUsersCount,
    userInitials,
    roleLabel,
    init,
    refreshMe,
    refreshPendingCount,
    refreshQuota,
    signInWithPassword,
    signInWithGoogle,
    registerAccount,
    requestPasswordReset,
    resetPassword,
    signOut,
  }
})
