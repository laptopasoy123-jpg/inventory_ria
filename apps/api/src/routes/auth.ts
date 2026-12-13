import { Hono } from 'hono'
import { zValidator } from '@hono/zod-validator'
import {
  authForgotSchema,
  authLoginSchema,
  authRegisterSchema,
  authResetLocalSchema,
  authSyncProfileSchema,
  authUserApprovalSchema,
} from '@inventaris/contracts'
import type { AppEnv } from '../types'

const MAX_MASTER_ACCOUNTS = 2
const LOCAL_AUTH_KEY = '_auth/users.json'

type ApprovalStatus = 'pending' | 'approved' | 'rejected'

interface LocalAuthUser {
  id: string
  email: string
  full_name: string
  role: 'admin' | 'officer'
  avatar_url: string | null
  password_salt: string
  password_hash: string
  active: boolean
  approval_status?: ApprovalStatus
  can_view_inventory?: boolean
  can_view_assets?: boolean
  approved_at?: string | null
  reset_token?: string | null
  reset_expires_at?: string | null
  created_at: string
  updated_at: string
}

interface LocalAuthStore {
  users: LocalAuthUser[]
  sessions: Record<string, { userId: string; createdAt: string }>
}

interface NormalizedProfile {
  id: string
  email: string
  fullName: string
  role: 'admin' | 'officer' | 'inspector'
  avatarUrl: string | null
  active: boolean
  approvalStatus: ApprovalStatus
  canViewInventory: boolean
  canViewAssets: boolean
  createdAt?: string
  approvedAt?: string | null
}

function normalizeLocalProfile(u: LocalAuthUser): NormalizedProfile {
  const isMaster = u.role === 'admin'
  return {
    id: u.id,
    email: u.email,
    fullName: u.full_name,
    role: u.role,
    avatarUrl: u.avatar_url,
    active: u.active !== false,
    approvalStatus: isMaster ? 'approved' : (u.approval_status || 'pending'),
    canViewInventory: isMaster ? true : u.can_view_inventory !== false,
    canViewAssets: isMaster ? true : u.can_view_assets !== false,
    createdAt: u.created_at,
    approvedAt: u.approved_at || null,
  }
}

function normalizeDbProfile(
  row: Record<string, unknown>,
  fallbackEmail = '',
  fallbackName = 'Pengguna',
  fallbackAvatar: string | null = null,
): NormalizedProfile {
  const role = (row.role as 'admin' | 'officer' | 'inspector') || 'officer'
  const isMaster = role === 'admin'
  const rawStatus = String(row.approval_status || '')
  const approvalStatus: ApprovalStatus = isMaster
    ? 'approved'
    : rawStatus === 'pending' || rawStatus === 'rejected' || rawStatus === 'approved'
      ? rawStatus
      : 'approved'
  return {
    id: String(row.id || ''),
    email: String(row.email || fallbackEmail || ''),
    fullName: String(row.full_name || fallbackName || 'Pengguna'),
    role,
    avatarUrl: (typeof row.avatar_url === 'string' && row.avatar_url) || fallbackAvatar,
    active: row.active !== false,
    approvalStatus,
    canViewInventory: isMaster ? true : row.can_view_inventory !== false,
    canViewAssets: isMaster ? true : row.can_view_assets !== false,
    createdAt: typeof row.created_at === 'string' ? row.created_at : undefined,
    approvedAt: typeof row.approved_at === 'string' ? row.approved_at : null,
  }
}

async function hashPassword(password: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${password}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

function randomHex(bytes = 24): string {
  const arr = new Uint8Array(bytes)
  crypto.getRandomValues(arr)
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function readLocalAuth(bucket: R2Bucket): Promise<LocalAuthStore> {
  const obj = await bucket.get(LOCAL_AUTH_KEY)
  if (!obj) return { users: [], sessions: {} }
  try {
    const parsed = (await obj.json()) as Partial<LocalAuthStore>
    return {
      users: Array.isArray(parsed.users) ? parsed.users : [],
      sessions: parsed.sessions && typeof parsed.sessions === 'object' ? parsed.sessions : {},
    }
  } catch {
    return { users: [], sessions: {} }
  }
}

async function writeLocalAuth(bucket: R2Bucket, store: LocalAuthStore): Promise<void> {
  await bucket.put(LOCAL_AUTH_KEY, JSON.stringify(store), {
    httpMetadata: { contentType: 'application/json' },
  })
}

function formatQuota(used: number) {
  const safeUsed = Math.max(0, Number(used || 0))
  return {
    used: safeUsed,
    limit: MAX_MASTER_ACCOUNTS,
    remaining: Math.max(0, MAX_MASTER_ACCOUNTS - safeUsed),
    isFull: safeUsed >= MAX_MASTER_ACCOUNTS,
  }
}

async function countMasters(c: { get: (k: 'db' | 'mode') => any; env: AppEnv['Bindings'] }) {
  const db = c.get('db')
  if (db) {
    const { count, error } = await db
      .from('profiles')
      .select('id', { count: 'exact', head: true })
      .eq('role', 'admin')
      .eq('active', true)
    if (error) {
      const { data } = await db.auth.admin.listUsers({ page: 1, perPage: 200 })
      const users = data?.users ?? []
      return users.filter((u: { user_metadata?: { role?: string } }) => u.user_metadata?.role === 'admin').length
    }
    return count ?? 0
  }
  const store = await readLocalAuth(c.env.ATTACHMENTS)
  return store.users.filter((u) => u.role === 'admin' && u.active).length
}

function getBearerToken(header?: string | null): string {
  if (!header) return ''
  const m = /^Bearer\s+(.+)$/i.exec(header.trim())
  return m?.[1]?.trim() || ''
}

function safePublishableKey(env: AppEnv['Bindings']): string {
  const key = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || '').trim()
  if (!key || key.startsWith('sb_secret_')) return ''
  return key
}

async function resolveCurrentProfile(c: {
  get: (k: 'db' | 'mode') => any
  req: { header: (name: string) => string | undefined }
  env: AppEnv['Bindings']
}): Promise<NormalizedProfile | null> {
  const token = getBearerToken(c.req.header('Authorization'))
  if (!token) return null

  const db = c.get('db')
  if (!db) {
    const store = await readLocalAuth(c.env.ATTACHMENTS)
    const session = store.sessions[token]
    const user = session ? store.users.find((u) => u.id === session.userId && u.active) : null
    return user ? normalizeLocalProfile(user) : null
  }

  const { data: userRes, error } = await db.auth.getUser(token)
  if (error || !userRes?.user) return null
  const { data: profile } = await db
    .from('profiles')
    .select('*')
    .eq('id', userRes.user.id)
    .maybeSingle()
  if (!profile) return null
  const meta = (userRes.user.user_metadata || {}) as Record<string, unknown>
  return normalizeDbProfile(
    profile as Record<string, unknown>,
    userRes.user.email || '',
    String(meta.full_name || meta.name || userRes.user.email || 'Pengguna'),
    (typeof meta.avatar_url === 'string' ? meta.avatar_url : null) ||
      (typeof meta.picture === 'string' ? meta.picture : null),
  )
}

export const authRoutes = new Hono<AppEnv>()

// Public auth configuration + live Master quota (never exposes secret keys)
authRoutes.get('/config', async (c) => {
  const used = await countMasters(c)
  const mode = c.get('mode')
  const supabaseUrl = mode === 'supabase' ? (c.env.SUPABASE_URL || '').trim() : ''
  const supabasePublishableKey = mode === 'supabase' ? safePublishableKey(c.env) : ''
  return c.json({
    data: {
      mode,
      supabaseUrl,
      supabasePublishableKey,
      googleEnabled: Boolean(supabaseUrl && supabasePublishableKey),
      masterQuota: formatQuota(used),
    },
  })
})

authRoutes.get('/master-quota', async (c) => {
  const used = await countMasters(c)
  return c.json({ data: formatQuota(used), mode: c.get('mode') })
})

// Check whether an email already exists as a registered account before allowing login
authRoutes.post('/check-account', zValidator('json', authForgotSchema), async (c) => {
  const email = c.req.valid('json').email.trim().toLowerCase()
  const db = c.get('db')
  if (db) {
    const { data: byEmail } = await db
      .from('profiles')
      .select('id, active')
      .ilike('email', email)
      .maybeSingle()
    if (byEmail) {
      return c.json({ data: { exists: true, active: byEmail.active !== false } })
    }
    const { data: usersPage } = await db.auth.admin.listUsers({ page: 1, perPage: 500 })
    const matched = (usersPage?.users ?? []).find((u) => (u.email || '').toLowerCase() === email)
    if (!matched) {
      return c.json({ data: { exists: false, active: false } })
    }
    const { data: prof } = await db
      .from('profiles')
      .select('id, active')
      .eq('id', matched.id)
      .maybeSingle()
    return c.json({ data: { exists: Boolean(prof), active: prof?.active !== false } })
  }

  const store = await readLocalAuth(c.env.ATTACHMENTS)
  const found = store.users.find((u) => u.email.toLowerCase() === email)
  return c.json({ data: { exists: Boolean(found), active: Boolean(found?.active) } })
})

// Register account: Master (max 2, auto-approved) vs Staff (pending Master approval checkbox)
authRoutes.post('/register', zValidator('json', authRegisterSchema), async (c) => {
  const input = c.req.valid('json')
  const desiredRole: 'admin' | 'officer' = input.accountType === 'master' ? 'admin' : 'officer'
  const initialApproval: ApprovalStatus = desiredRole === 'admin' ? 'approved' : 'pending'
  const usedMasters = await countMasters(c)

  if (desiredRole === 'admin' && usedMasters >= MAX_MASTER_ACCOUNTS) {
    return c.json(
      {
        message: 'Pendaftaran akun Master sudah penuh. Silakan daftar sebagai Staff.',
        quota: formatQuota(usedMasters),
      },
      409,
    )
  }

  const db = c.get('db')
  const nowIso = new Date().toISOString()

  if (db) {
    const { data: created, error: createErr } = await db.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
      user_metadata: {
        full_name: input.fullName,
        role: desiredRole,
      },
    })

    if (createErr || !created.user) {
      const raw = createErr?.message || 'Gagal mendaftarkan akun'
      const friendly = /already.*registered|exists|duplicate/i.test(raw)
        ? 'Email ini sudah terdaftar. Silakan masuk atau gunakan Lupa Kata Sandi.'
        : raw
      return c.json({ message: friendly }, /already|exists|duplicate/i.test(raw) ? 409 : 400)
    }

    if (desiredRole === 'admin') {
      const recheck = await countMasters(c)
      const { data: existingSelf } = await db
        .from('profiles')
        .select('id, role')
        .eq('id', created.user.id)
        .maybeSingle()
      const alreadyCountedSelf = existingSelf?.role === 'admin'
      if ((!alreadyCountedSelf && recheck >= MAX_MASTER_ACCOUNTS) || (alreadyCountedSelf && recheck > MAX_MASTER_ACCOUNTS)) {
        await db.auth.admin.deleteUser(created.user.id)
        return c.json(
          {
            message: 'Pendaftaran akun Master sudah penuh. Silakan daftar sebagai Staff.',
            quota: formatQuota(MAX_MASTER_ACCOUNTS),
          },
          409,
        )
      }
    }

    const { error: profErr } = await db.from('profiles').upsert(
      {
        id: created.user.id,
        full_name: input.fullName,
        role: desiredRole,
        active: true,
        updated_at: nowIso,
      },
      { onConflict: 'id' },
    )

    if (profErr && /kuota|master|maksimal 2/i.test(profErr.message || '')) {
      await db.auth.admin.deleteUser(created.user.id)
      return c.json({ message: 'Pendaftaran akun Master sudah penuh. Silakan daftar sebagai Staff.' }, 409)
    }

    // Set email & approval columns (requires SETUP_ASSET_AND_AUTH.sql / 202612140003 migration)
    await db
      .from('profiles')
      .update({
        email: input.email,
        approval_status: initialApproval,
        can_view_inventory: true,
        can_view_assets: true,
        approved_at: initialApproval === 'approved' ? nowIso : null,
        updated_at: nowIso,
      })
      .eq('id', created.user.id)
      .then(() => {})

    const updatedMasters = await countMasters(c)
    return c.json(
      {
        data: {
          id: created.user.id,
          email: input.email,
          fullName: input.fullName,
          role: desiredRole,
          approvalStatus: initialApproval,
          canViewInventory: true,
          canViewAssets: true,
          quota: formatQuota(updatedMasters),
        },
        message:
          desiredRole === 'admin'
            ? 'Akun Master berhasil didaftarkan.'
            : 'Pendaftaran berhasil. Menunggu persetujuan (ceklis) dari Master.',
      },
      201,
    )
  }

  // Local R2 fallback mode
  const store = await readLocalAuth(c.env.ATTACHMENTS)
  if (store.users.some((u) => u.email.toLowerCase() === input.email.toLowerCase())) {
    return c.json({ message: 'Email ini sudah terdaftar. Silakan masuk atau gunakan Lupa Kata Sandi.' }, 409)
  }

  const salt = randomHex(16)
  const hash = await hashPassword(input.password, salt)
  const user: LocalAuthUser = {
    id: crypto.randomUUID(),
    email: input.email,
    full_name: input.fullName,
    role: desiredRole,
    avatar_url: null,
    password_salt: salt,
    password_hash: hash,
    active: true,
    approval_status: initialApproval,
    can_view_inventory: true,
    can_view_assets: true,
    approved_at: initialApproval === 'approved' ? nowIso : null,
    created_at: nowIso,
    updated_at: nowIso,
  }
  const token = `local_${randomHex(32)}`
  store.users.push(user)
  store.sessions[token] = { userId: user.id, createdAt: nowIso }
  await writeLocalAuth(c.env.ATTACHMENTS, store)

  const updatedMasters = store.users.filter((u) => u.role === 'admin' && u.active).length
  return c.json(
    {
      data: {
        ...normalizeLocalProfile(user),
        token,
        quota: formatQuota(updatedMasters),
      },
      message:
        desiredRole === 'admin'
          ? 'Akun Master berhasil didaftarkan.'
          : 'Pendaftaran berhasil. Menunggu persetujuan (ceklis) dari Master.',
    },
    201,
  )
})

// Local mode login endpoint
authRoutes.post('/login', zValidator('json', authLoginSchema), async (c) => {
  if (c.get('mode') === 'supabase') {
    return c.json({ message: 'Gunakan Supabase Auth client untuk login di mode cloud.' }, 400)
  }
  const input = c.req.valid('json')
  const store = await readLocalAuth(c.env.ATTACHMENTS)
  const user = store.users.find((u) => u.email.toLowerCase() === input.email.toLowerCase())
  if (!user) {
    return c.json(
      {
        code: 'ACCOUNT_NOT_FOUND',
        message: 'Akun tidak ditemukan di database. Silakan daftar akun terlebih dahulu.',
      },
      404,
    )
  }
  if (!user.active) {
    return c.json({ message: 'Akun ini sedang nonaktif. Hubungi Master.' }, 403)
  }
  const hash = await hashPassword(input.password, user.password_salt)
  if (hash !== user.password_hash) {
    return c.json({ message: 'Kata sandi tidak sesuai.' }, 401)
  }
  const token = `local_${randomHex(32)}`
  store.sessions[token] = { userId: user.id, createdAt: new Date().toISOString() }
  await writeLocalAuth(c.env.ATTACHMENTS, store)

  const usedMasters = store.users.filter((u) => u.role === 'admin' && u.active).length
  return c.json({
    data: {
      token,
      user: normalizeLocalProfile(user),
      quota: formatQuota(usedMasters),
    },
  })
})

authRoutes.post('/local-forgot', zValidator('json', authForgotSchema), async (c) => {
  if (c.get('mode') === 'supabase') {
    return c.json({ message: 'Gunakan resetPasswordForEmail Supabase.' }, 400)
  }
  const input = c.req.valid('json')
  const store = await readLocalAuth(c.env.ATTACHMENTS)
  const user = store.users.find((u) => u.email.toLowerCase() === input.email.toLowerCase())
  if (!user) {
    return c.json({ message: 'Email tidak ditemukan di daftar akun lokal.' }, 404)
  }
  const resetToken = randomHex(18)
  user.reset_token = resetToken
  user.reset_expires_at = new Date(Date.now() + 30 * 60_000).toISOString()
  user.updated_at = new Date().toISOString()
  await writeLocalAuth(c.env.ATTACHMENTS, store)
  return c.json({
    data: { resetToken },
    message: 'Token reset kata sandi dibuat (mode lokal). Silakan atur kata sandi baru.',
  })
})

authRoutes.post('/local-reset', zValidator('json', authResetLocalSchema), async (c) => {
  if (c.get('mode') === 'supabase') {
    return c.json({ message: 'Gunakan updateUser Supabase.' }, 400)
  }
  const input = c.req.valid('json')
  const store = await readLocalAuth(c.env.ATTACHMENTS)
  const user = store.users.find(
    (u) => u.reset_token === input.token && u.reset_expires_at && new Date(u.reset_expires_at).getTime() > Date.now(),
  )
  if (!user) {
    return c.json({ message: 'Tautan atau token reset sudah kedaluwarsa.' }, 400)
  }
  const salt = randomHex(16)
  user.password_salt = salt
  user.password_hash = await hashPassword(input.password, salt)
  user.reset_token = null
  user.reset_expires_at = null
  user.updated_at = new Date().toISOString()
  await writeLocalAuth(c.env.ATTACHMENTS, store)
  return c.json({ message: 'Kata sandi berhasil diperbarui. Silakan masuk dengan kata sandi baru.' })
})

// Sync profile after Supabase Email or Google OAuth sign-in
authRoutes.post('/sync-profile', zValidator('json', authSyncProfileSchema), async (c) => {
  const token = getBearerToken(c.req.header('Authorization'))
  if (!token) return c.json({ message: 'Sesi tidak ditemukan' }, 401)

  const input = c.req.valid('json')
  const intent = input.intent || 'login'
  const db = c.get('db')
  const nowIso = new Date().toISOString()

  if (!db) {
    const store = await readLocalAuth(c.env.ATTACHMENTS)
    const session = store.sessions[token]
    let user = session ? store.users.find((u) => u.id === session.userId && u.active) : null

    if (!user && !token.startsWith('local_') && input.email) {
      const cleanEmail = input.email.trim().toLowerCase()
      user = store.users.find((u) => u.email.toLowerCase() === cleanEmail && u.active) || null

      if (!user) {
        if (intent === 'login') {
          return c.json(
            {
              code: 'ACCOUNT_NOT_FOUND',
              message: 'Akun tidak ditemukan di database. Silakan daftar akun terlebih dahulu.',
            },
            404,
          )
        }
        const currentMasters = store.users.filter((u) => u.role === 'admin' && u.active).length
        let role: 'admin' | 'officer' = 'officer'
        if (input.desiredAccountType === 'master') {
          if (currentMasters >= MAX_MASTER_ACCOUNTS) {
            return c.json(
              {
                code: 'MASTER_FULL',
                message: 'Pendaftaran akun Master sudah penuh. Silakan pilih peran Staff.',
                quota: formatQuota(currentMasters),
              },
              409,
            )
          }
          role = 'admin'
        }
        const initialApproval: ApprovalStatus = role === 'admin' ? 'approved' : 'pending'
        user = {
          id: crypto.randomUUID(),
          email: cleanEmail,
          full_name: input.fullName?.trim() || cleanEmail.split('@')[0] || 'Pengguna',
          role,
          avatar_url: input.avatarUrl || null,
          password_salt: randomHex(16),
          password_hash: randomHex(32),
          active: true,
          approval_status: initialApproval,
          can_view_inventory: true,
          can_view_assets: true,
          approved_at: initialApproval === 'approved' ? nowIso : null,
          created_at: nowIso,
          updated_at: nowIso,
        }
        store.users.push(user)
      } else {
        if (input.avatarUrl) user.avatar_url = input.avatarUrl
        if (input.fullName?.trim()) user.full_name = input.fullName.trim()
        user.updated_at = nowIso
      }
      store.sessions[token] = { userId: user.id, createdAt: nowIso }
      await writeLocalAuth(c.env.ATTACHMENTS, store)
    }

    if (!user) {
      return c.json(
        {
          code: 'ACCOUNT_NOT_FOUND',
          message: 'Akun tidak ditemukan di database. Silakan daftar akun terlebih dahulu.',
        },
        404,
      )
    }
    const used = store.users.filter((u) => u.role === 'admin' && u.active).length
    return c.json({
      data: {
        profile: normalizeLocalProfile(user),
        quota: formatQuota(used),
        masterQuotaBlocked: false,
      },
    })
  }

  const { data: userRes, error: authErr } = await db.auth.getUser(token)
  if (authErr || !userRes?.user) {
    return c.json({ message: 'Sesi login tidak valid atau kedaluwarsa' }, 401)
  }

  const authUser = userRes.user
  const meta = (authUser.user_metadata || {}) as Record<string, unknown>
  const resolvedName =
    input.fullName?.trim() ||
    String(meta.full_name || meta.name || '').trim() ||
    (authUser.email ? authUser.email.split('@')[0] : 'Pengguna')
  const resolvedAvatar =
    input.avatarUrl ||
    (typeof meta.avatar_url === 'string' ? meta.avatar_url : null) ||
    (typeof meta.picture === 'string' ? meta.picture : null)

  let { data: existing } = await db
    .from('profiles')
    .select('*')
    .eq('id', authUser.id)
    .maybeSingle()

  const isBrandNewAuthUser =
    Boolean(authUser.created_at) && Date.now() - new Date(authUser.created_at).getTime() < 5 * 60_000

  if (!existing) {
    if (intent === 'login') {
      if (isBrandNewAuthUser) {
        await db.auth.admin.deleteUser(authUser.id).catch(() => {})
      }
      return c.json(
        {
          code: 'ACCOUNT_NOT_FOUND',
          message: 'Akun tidak ditemukan di database. Silakan daftar akun terlebih dahulu.',
        },
        404,
      )
    }

    const wantsMaster = input.desiredAccountType === 'master'
    let role: 'admin' | 'officer' = 'officer'
    if (wantsMaster) {
      const currentMasters = await countMasters(c)
      if (currentMasters >= MAX_MASTER_ACCOUNTS) {
        if (isBrandNewAuthUser) {
          await db.auth.admin.deleteUser(authUser.id).catch(() => {})
        }
        return c.json(
          {
            code: 'MASTER_FULL',
            message: 'Pendaftaran akun Master sudah penuh. Silakan pilih peran Staff.',
            quota: formatQuota(currentMasters),
          },
          409,
        )
      }
      role = 'admin'
    }

    const initialApproval: ApprovalStatus = role === 'admin' ? 'approved' : 'pending'
    const { data: inserted, error: insErr } = await db
      .from('profiles')
      .insert({
        id: authUser.id,
        full_name: resolvedName,
        role,
        active: true,
      })
      .select('*')
      .single()

    if (insErr) {
      if (/kuota|master|maksimal 2/i.test(insErr.message || '')) {
        if (isBrandNewAuthUser) {
          await db.auth.admin.deleteUser(authUser.id).catch(() => {})
        }
        return c.json(
          {
            code: 'MASTER_FULL',
            message: 'Pendaftaran akun Master sudah penuh. Silakan pilih peran Staff.',
          },
          409,
        )
      }
      return c.json({ message: insErr.message || 'Gagal mendaftarkan profil akun.' }, 500)
    }

    existing = inserted
    await db
      .from('profiles')
      .update({
        email: authUser.email || null,
        avatar_url: resolvedAvatar,
        approval_status: initialApproval,
        can_view_inventory: true,
        can_view_assets: true,
        approved_at: initialApproval === 'approved' ? nowIso : null,
        updated_at: nowIso,
      })
      .eq('id', authUser.id)
      .then(() => {})

    const { data: refreshed } = await db.from('profiles').select('*').eq('id', authUser.id).maybeSingle()
    if (refreshed) existing = refreshed
  } else if (existing.active === false) {
    return c.json({ message: 'Akun ini sedang nonaktif. Hubungi Master.' }, 403)
  } else {
    await db
      .from('profiles')
      .update({
        email: authUser.email || existing.email || null,
        avatar_url: resolvedAvatar || existing.avatar_url || null,
        updated_at: nowIso,
      })
      .eq('id', authUser.id)
      .then(() => {})
  }

  const finalMasters = await countMasters(c)
  return c.json({
    data: {
      profile: normalizeDbProfile(
        existing as Record<string, unknown>,
        authUser.email || '',
        resolvedName,
        resolvedAvatar,
      ),
      quota: formatQuota(finalMasters),
      masterQuotaBlocked: false,
    },
  })
})

authRoutes.get('/me', async (c) => {
  const profile = await resolveCurrentProfile(c)
  if (!profile) return c.json({ message: 'Sesi tidak valid' }, 401)
  const used = await countMasters(c)
  return c.json({
    data: {
      profile,
      quota: formatQuota(used),
    },
  })
})

// ============================================================
// MASTER-ONLY: Daftar & Persetujuan (Ceklis) Akun Staff / User
// ============================================================
authRoutes.get('/users', async (c) => {
  const actor = await resolveCurrentProfile(c)
  if (!actor) return c.json({ message: 'Sesi tidak valid' }, 401)
  if (actor.role !== 'admin') return c.json({ message: 'Hanya akun Master yang dapat mengelola persetujuan pengguna.' }, 403)

  const db = c.get('db')
  let users: NormalizedProfile[] = []

  if (db) {
    const [{ data: profiles, error: pErr }, { data: authUsersPage }] = await Promise.all([
      db.from('profiles').select('*').order('created_at', { ascending: false }),
      db.auth.admin.listUsers({ page: 1, perPage: 500 }),
    ])
    if (pErr) return c.json({ message: pErr.message || 'Gagal memuat daftar pengguna' }, 500)

    const authMap = new Map<string, { email: string; avatarUrl: string | null }>()
    for (const u of authUsersPage?.users ?? []) {
      const m = (u.user_metadata || {}) as Record<string, unknown>
      authMap.set(u.id, {
        email: u.email || '',
        avatarUrl:
          (typeof m.avatar_url === 'string' ? m.avatar_url : null) ||
          (typeof m.picture === 'string' ? m.picture : null),
      })
    }

    users = (profiles ?? []).map((p) => {
      const info = authMap.get(String(p.id))
      return normalizeDbProfile(
        p as Record<string, unknown>,
        info?.email || '',
        'Pengguna',
        info?.avatarUrl || null,
      )
    })
  } else {
    const store = await readLocalAuth(c.env.ATTACHMENTS)
    users = [...store.users]
      .sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))
      .map(normalizeLocalProfile)
  }

  const staff = users.filter((u) => u.role !== 'admin')
  return c.json({
    data: {
      users,
      stats: {
        total: users.length,
        masters: users.filter((u) => u.role === 'admin').length,
        staff: staff.length,
        pending: staff.filter((u) => u.approvalStatus === 'pending').length,
        approved: staff.filter((u) => u.approvalStatus === 'approved').length,
        rejected: staff.filter((u) => u.approvalStatus === 'rejected').length,
      },
    },
  })
})

authRoutes.patch('/users/:id', zValidator('json', authUserApprovalSchema), async (c) => {
  const actor = await resolveCurrentProfile(c)
  if (!actor) return c.json({ message: 'Sesi tidak valid' }, 401)
  if (actor.role !== 'admin') return c.json({ message: 'Hanya Master yang dapat mengubah persetujuan pengguna.' }, 403)

  const targetId = c.req.param('id')
  const input = c.req.valid('json')
  if (targetId === actor.id && (input.approvalStatus === 'rejected' || input.active === false)) {
    return c.json({ message: 'Anda tidak dapat menonaktifkan akun Master Anda sendiri.' }, 400)
  }

  const nowIso = new Date().toISOString()
  const db = c.get('db')

  if (db) {
    const patch: Record<string, unknown> = { updated_at: nowIso }
    if (input.approvalStatus !== undefined) {
      patch.approval_status = input.approvalStatus
      patch.approved_at = input.approvalStatus === 'approved' ? nowIso : null
      patch.approved_by = input.approvalStatus === 'approved' ? actor.id : null
    }
    if (input.canViewInventory !== undefined) patch.can_view_inventory = input.canViewInventory
    if (input.canViewAssets !== undefined) patch.can_view_assets = input.canViewAssets
    if (input.active !== undefined) patch.active = input.active

    const { data, error } = await db
      .from('profiles')
      .update(patch)
      .eq('id', targetId)
      .select('*')
      .single()
    if (error) {
      return c.json(
        { message: error.message || 'Gagal memperbarui izin pengguna. Pastikan SQL SETUP_ASSET_AND_AUTH.sql sudah dijalankan.' },
        500,
      )
    }
    return c.json({
      data: normalizeDbProfile(data as Record<string, unknown>),
      message: 'Status & izin akses pengguna berhasil diperbarui.',
    })
  }

  const store = await readLocalAuth(c.env.ATTACHMENTS)
  const target = store.users.find((u) => u.id === targetId)
  if (!target) return c.json({ message: 'Pengguna tidak ditemukan.' }, 404)

  if (input.approvalStatus !== undefined) {
    target.approval_status = input.approvalStatus
    target.approved_at = input.approvalStatus === 'approved' ? nowIso : null
  }
  if (input.canViewInventory !== undefined) target.can_view_inventory = input.canViewInventory
  if (input.canViewAssets !== undefined) target.can_view_assets = input.canViewAssets
  if (input.active !== undefined) target.active = input.active
  target.updated_at = nowIso
  await writeLocalAuth(c.env.ATTACHMENTS, store)

  return c.json({
    data: normalizeLocalProfile(target),
    message: 'Status & izin akses pengguna berhasil diperbarui.',
  })
})

authRoutes.delete('/users/:id', async (c) => {
  const actor = await resolveCurrentProfile(c)
  if (!actor) return c.json({ message: 'Sesi tidak valid' }, 401)
  if (actor.role !== 'admin') return c.json({ message: 'Hanya Master yang dapat menghapus akun pengguna.' }, 403)

  const targetId = c.req.param('id')
  if (targetId === actor.id) {
    return c.json({ message: 'Anda tidak dapat menghapus akun Anda sendiri.' }, 400)
  }

  const db = c.get('db')
  if (db) {
    const { data: target } = await db.from('profiles').select('id, role').eq('id', targetId).maybeSingle()
    if (target?.role === 'admin') {
      return c.json({ message: 'Akun Master tidak dapat dihapus dari daftar ini.' }, 400)
    }
    await db.from('profiles').delete().eq('id', targetId)
    await db.auth.admin.deleteUser(targetId).catch(() => {})
    return c.json({ message: 'Akun pengguna berhasil dihapus.' })
  }

  const store = await readLocalAuth(c.env.ATTACHMENTS)
  const target = store.users.find((u) => u.id === targetId)
  if (!target) return c.json({ message: 'Pengguna tidak ditemukan.' }, 404)
  if (target.role === 'admin') return c.json({ message: 'Akun Master tidak dapat dihapus.' }, 400)
  store.users = store.users.filter((u) => u.id !== targetId)
  for (const [tok, sess] of Object.entries(store.sessions)) {
    if (sess.userId === targetId) delete store.sessions[tok]
  }
  await writeLocalAuth(c.env.ATTACHMENTS, store)
  return c.json({ message: 'Akun pengguna berhasil dihapus.' })
})

authRoutes.post('/logout', async (c) => {
  const token = getBearerToken(c.req.header('Authorization'))
  if (token && token.startsWith('local_') && !c.get('db')) {
    const store = await readLocalAuth(c.env.ATTACHMENTS)
    if (store.sessions[token]) {
      delete store.sessions[token]
      await writeLocalAuth(c.env.ATTACHMENTS, store)
    }
  }
  return c.json({ message: 'Berhasil keluar' })
})
