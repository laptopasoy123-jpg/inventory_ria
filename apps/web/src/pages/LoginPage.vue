<script setup lang="ts">
import { computed, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowLeft,
  Boxes,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Landmark,
  Lock,
  Mail,
  ShieldCheck,
  User,
  UserPlus,
} from '@lucide/vue'
import { useToast } from '@/composables/useToast'
import { attachmentUrl } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { useMasterStore } from '@/stores/master'

type AuthView = 'login' | 'register' | 'forgot' | 'reset'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const auth = useAuthStore()
const master = useMasterStore()

const currentYear = new Date().getFullYear()
const view = ref<AuthView>('login')
const submitting = ref(false)
const googleLoading = ref(false)
const progressPercent = ref(0)
const formError = ref('')
const formSuccess = ref('')
const showPassword = ref(false)
const showConfirmPassword = ref(false)
const localResetToken = ref('')

const loginForm = reactive({
  email: '',
  password: '',
})

const registerForm = reactive({
  fullName: '',
  email: '',
  password: '',
  confirmPassword: '',
  accountType: 'staff' as 'master' | 'staff',
})

const forgotForm = reactive({
  email: '',
})

const resetForm = reactive({
  password: '',
  confirmPassword: '',
})

const masterFull = computed(() => auth.quota.isFull)
const passwordsMismatch = computed(
  () =>
    Boolean(registerForm.confirmPassword) &&
    registerForm.password !== registerForm.confirmPassword,
)
const resetPasswordsMismatch = computed(
  () =>
    Boolean(resetForm.confirmPassword) &&
    resetForm.password !== resetForm.confirmPassword,
)

let progressTimer: number | null = null
function startActionBar() {
  progressPercent.value = 22
  if (progressTimer) window.clearInterval(progressTimer)
  progressTimer = window.setInterval(() => {
    if (progressPercent.value < 88) {
      progressPercent.value = Math.min(88, progressPercent.value + 9)
    }
  }, 160)
}
function stopActionBar(complete = false) {
  if (progressTimer) {
    window.clearInterval(progressTimer)
    progressTimer = null
  }
  if (complete) {
    progressPercent.value = 100
    window.setTimeout(() => {
      progressPercent.value = 0
    }, 260)
  } else {
    progressPercent.value = 0
  }
}

function switchView(next: AuthView) {
  view.value = next
  formError.value = ''
  formSuccess.value = ''
  showPassword.value = false
  showConfirmPassword.value = false
  if (next === 'register') {
    auth.suggestRegister = false
    void auth.refreshQuota()
  }
}

function goToRegisterPrefilled() {
  if (auth.suggestedEmail) registerForm.email = auth.suggestedEmail
  else if (loginForm.email) registerForm.email = loginForm.email
  if (auth.suggestedName) registerForm.fullName = auth.suggestedName
  auth.suggestRegister = false
  auth.suggestedEmail = ''
  auth.suggestedName = ''
  switchView('register')
}

function selectRegisterRole(role: 'master' | 'staff') {
  formError.value = ''
  registerForm.accountType = role
}

watch(
  () => auth.passwordRecovery,
  (isRec) => {
    if (isRec) view.value = 'reset'
  },
  { immediate: true },
)

onMounted(async () => {
  void master.refresh(true).catch(() => {})
  await auth.init()
  await auth.refreshQuota()

  if (auth.masterQuotaNotice) {
    toast.error(auth.masterQuotaNotice, 'Pendaftaran Master')
    auth.masterQuotaNotice = ''
  }

  if (auth.redirectError) {
    formError.value = auth.redirectError
    auth.redirectError = ''
  }

  if (route.query.mode === 'reset' || auth.passwordRecovery) {
    view.value = 'reset'
    return
  }

  if (auth.isAuthenticated) {
    if (!auth.isMaster) {
      void router.replace({ name: 'user-portal' })
      return
    }
    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') ? route.query.redirect : '/'
    void router.replace(redirect)
  }
})

async function handleLogin() {
  formError.value = ''
  formSuccess.value = ''
  submitting.value = true
  startActionBar()
  try {
    await auth.signInWithPassword(loginForm.email, loginForm.password)
    stopActionBar(true)
    toast.success(`Selamat datang, ${auth.user?.fullName || loginForm.email}`, 'Berhasil Masuk')
    if (!auth.isMaster) {
      await router.replace({ name: 'user-portal' })
      return
    }
    const redirect = typeof route.query.redirect === 'string' && route.query.redirect.startsWith('/') ? route.query.redirect : '/'
    await router.replace(redirect)
  } catch (err) {
    stopActionBar(false)
    formError.value = err instanceof Error ? err.message : 'Gagal masuk ke sistem.'
  } finally {
    submitting.value = false
  }
}

async function handleGoogleAuth(intent: 'login' | 'register' = 'login', role: 'master' | 'staff' = 'staff') {
  formError.value = ''
  formSuccess.value = ''
  if (intent === 'register' && role === 'master' && masterFull.value) {
    formError.value = 'Pendaftaran akun Master sudah penuh. Silakan pilih peran Staff.'
    return
  }
  googleLoading.value = true
  startActionBar()
  try {
    await auth.signInWithGoogle(intent, role)
  } catch (err) {
    stopActionBar(false)
    googleLoading.value = false
    formError.value = err instanceof Error ? err.message : 'Gagal terhubung ke akun Google.'
  }
}

async function handleRegister() {
  formError.value = ''
  formSuccess.value = ''

  if (registerForm.accountType === 'master' && masterFull.value) {
    formError.value = 'Pendaftaran akun Master sudah penuh. Silakan pilih peran Staff.'
    return
  }
  if (registerForm.password.length < 8) {
    formError.value = 'Kata sandi minimal 8 karakter.'
    return
  }
  if (registerForm.password !== registerForm.confirmPassword) {
    formError.value = 'Konfirmasi kata sandi tidak cocok.'
    return
  }

  submitting.value = true
  startActionBar()
  try {
    const res = await auth.registerAccount({
      fullName: registerForm.fullName.trim(),
      email: registerForm.email.trim().toLowerCase(),
      password: registerForm.password,
      accountType: registerForm.accountType,
    })
    stopActionBar(true)
    toast.success(res.message || 'Akun berhasil didaftarkan', 'Pendaftaran Berhasil')
    await router.replace(auth.isMaster ? '/' : { name: 'user-portal' })
  } catch (err) {
    stopActionBar(false)
    await auth.refreshQuota()
    formError.value = err instanceof Error ? err.message : 'Gagal mendaftarkan akun.'
  } finally {
    submitting.value = false
  }
}

async function handleForgotPassword() {
  formError.value = ''
  formSuccess.value = ''
  submitting.value = true
  startActionBar()
  try {
    const res = await auth.requestPasswordReset(forgotForm.email)
    stopActionBar(true)
    if (res.mode === 'local' && res.localToken) {
      localResetToken.value = res.localToken
      view.value = 'reset'
      formSuccess.value = res.message
    } else {
      formSuccess.value = res.message
    }
  } catch (err) {
    stopActionBar(false)
    formError.value = err instanceof Error ? err.message : 'Gagal memproses lupa kata sandi.'
  } finally {
    submitting.value = false
  }
}

async function handleResetPassword() {
  formError.value = ''
  formSuccess.value = ''
  if (resetForm.password.length < 8) {
    formError.value = 'Kata sandi baru minimal 8 karakter.'
    return
  }
  if (resetForm.password !== resetForm.confirmPassword) {
    formError.value = 'Konfirmasi kata sandi baru tidak cocok.'
    return
  }
  submitting.value = true
  startActionBar()
  try {
    await auth.resetPassword(resetForm.password, localResetToken.value || undefined)
    stopActionBar(true)
    toast.success('Kata sandi berhasil diperbarui.', 'Kata Sandi Diubah')
    localResetToken.value = ''
    resetForm.password = ''
    resetForm.confirmPassword = ''
    if (auth.isAuthenticated) {
      await router.replace('/')
    } else {
      view.value = 'login'
      formSuccess.value = 'Kata sandi baru tersimpan. Silakan masuk dengan kata sandi baru Anda.'
    }
  } catch (err) {
    stopActionBar(false)
    formError.value = err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.'
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <div class="auth-shell">
    <!-- Left Architectural Brand Panel (Foldline Obsidian) -->
    <aside class="auth-showcase">
      <div class="auth-showcase-top">
        <div class="auth-daysheet-mark">
          <span class="auth-daysheet-logo-box" :class="{ 'is-initials': !master.company.logoKey }">
            <img
              v-if="master.company.logoKey"
              :src="attachmentUrl(master.company.logoKey)"
              :alt="master.company.name"
              width="34"
              height="34"
              fetchpriority="high"
            />
            <span v-else class="auth-logo-initials">{{ master.companyInitials }}</span>
          </span>
          <div>
            <strong>{{ master.company.name }}</strong>
            <small>{{ master.company.tagline }}</small>
          </div>
        </div>
      </div>

      <div class="auth-showcase-body">
        <p class="auth-mono-kicker">INVENTORY &amp; ASSET CONTROL</p>
        <h1>Satu sistem presisi untuk stok APD dan aset perusahaan.</h1>
        <p class="auth-showcase-lead">
          Masuk dengan akun Google atau email kerja Anda untuk mengelola pengadaan, mutasi stok,
          penomoran kode aset otomatis, dan laporan PDF.
        </p>

        <ul class="auth-feature-list">
          <li>
            <span class="auth-feature-icon"><Boxes :size="16" /></span>
            <div>
              <strong>Kontrol Stok APD Real-Time</strong>
              <small>Barang masuk, keluar, pengembalian, dan stok opname tercatat rapi.</small>
            </div>
          </li>
          <li>
            <span class="auth-feature-icon"><Landmark :size="16" /></span>
            <div>
              <strong>Kode Aset Otomatis per Kategori</strong>
              <small>Urutan kode per huruf kategori, foto aset, dan rekap aset keluar.</small>
            </div>
          </li>
          <li>
            <span class="auth-feature-icon"><FileText :size="16" /></span>
            <div>
              <strong>Laporan PDF &amp; CSV Siap Cetak</strong>
              <small>Unduh rekap lengkap beserta foto barang dan tanda tangan persetujuan.</small>
            </div>
          </li>
        </ul>
      </div>

      <div class="auth-showcase-foot">
        <span>© {{ currentYear }} daysheet.id</span>
        <span>Inventory &amp; Asset Control</span>
      </div>
    </aside>

    <!-- Right Authentication Surface -->
    <main class="auth-main">
      <div class="auth-card">
        <!-- Determinate Action Loading Bar with DaySheet.id indicator -->
        <div v-if="progressPercent > 0" class="auth-action-bar" role="progressbar" :aria-valuenow="progressPercent" aria-valuemin="0" aria-valuemax="100">
          <div class="auth-action-bar-fill" :style="{ width: `${progressPercent}%` }" />
        </div>

        <div class="auth-mobile-brand">
          <span class="auth-mobile-logo-box" :class="{ 'is-initials': !master.company.logoKey }">
            <img
              v-if="master.company.logoKey"
              :src="attachmentUrl(master.company.logoKey)"
              :alt="master.company.name"
              width="28"
              height="28"
            />
            <span v-else class="auth-logo-initials sm">{{ master.companyInitials }}</span>
          </span>
          <div>
            <strong>{{ master.company.name }}</strong>
            <span>{{ master.company.tagline }}</span>
          </div>
        </div>

        <!-- Mode Switcher for Login / Register -->
        <div v-if="view === 'login' || view === 'register'" class="auth-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            :aria-selected="view === 'login'"
            :class="{ active: view === 'login' }"
            @click="switchView('login')"
          >
            Masuk
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="view === 'register'"
            :class="{ active: view === 'register' }"
            @click="switchView('register')"
          >
            Daftar Akun
          </button>
        </div>

        <button
          v-else
          type="button"
          class="auth-back-link"
          @click="switchView('login')"
        >
          <ArrowLeft :size="15" /> Kembali ke Masuk
        </button>

        <!-- Dynamic Heading -->
        <header class="auth-card-head">
          <h2 v-if="view === 'login'">Masuk ke Inventra</h2>
          <h2 v-else-if="view === 'register'">Buat Akun Baru</h2>
          <h2 v-else-if="view === 'forgot'">Lupa Kata Sandi</h2>
          <h2 v-else>Atur Ulang Kata Sandi</h2>

          <p v-if="view === 'login'">Gunakan akun Google atau email &amp; kata sandi Anda.</p>
          <p v-else-if="view === 'register'">Pilih peran akun dan lengkapi data pendaftaran.</p>
          <p v-else-if="view === 'forgot'">
            Masukkan email akun Anda untuk menerima tautan pengaturan ulang kata sandi.
          </p>
          <p v-else>Masukkan kata sandi baru minimal 8 karakter untuk mengamankan akun Anda.</p>
        </header>

        <!-- Feedback Alerts -->
        <div v-if="formError" class="auth-alert error" role="alert">
          <AlertTriangle :size="16" />
          <div class="auth-alert-body">
            <span>{{ formError }}</span>
            <button
              v-if="auth.suggestRegister && view === 'login'"
              type="button"
              class="auth-alert-cta"
              @click="goToRegisterPrefilled"
            >
              Buat Akun Sekarang
            </button>
          </div>
        </div>

        <div v-if="formSuccess" class="auth-alert success" role="status">
          <CheckCircle2 :size="16" />
          <span>{{ formSuccess }}</span>
        </div>

        <!-- VIEW 1: LOGIN -->
        <div v-if="view === 'login'" class="auth-view-body">
          <button
            type="button"
            class="auth-google-btn"
            :disabled="googleLoading || submitting"
            @click="handleGoogleAuth('login', 'staff')"
          >
            <svg class="google-g-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.29v3.09A12 12 0 0 0 12 24z" />
              <path fill="#FBBC05" d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.99-3.09z" />
              <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.09c.95-2.84 3.6-4.95 6.72-4.95z" />
            </svg>
            <span>{{ googleLoading ? 'Menghubungkan ke Google...' : 'Lanjutkan dengan Google' }}</span>
          </button>

          <div class="auth-divider"><span>atau masuk dengan email</span></div>

          <form class="auth-form" @submit.prevent="handleLogin">
            <label class="auth-field">
              <span>Email</span>
              <div class="auth-input-wrap">
                <Mail :size="16" class="auth-input-icon" />
                <input
                  v-model="loginForm.email"
                  type="email"
                  required
                  autocomplete="email"
                  placeholder="nama@perusahaan.co.id"
                />
              </div>
            </label>

            <div class="auth-field">
              <div class="auth-field-row">
                <label for="login-password">Kata Sandi</label>
                <button type="button" class="auth-text-link" @click="switchView('forgot')">
                  Lupa kata sandi?
                </button>
              </div>
              <div class="auth-input-wrap">
                <Lock :size="16" class="auth-input-icon" />
                <input
                  id="login-password"
                  v-model="loginForm.password"
                  :type="showPassword ? 'text' : 'password'"
                  required
                  autocomplete="current-password"
                  placeholder="Masukkan kata sandi"
                />
                <button
                  type="button"
                  class="auth-eye-btn"
                  :aria-label="showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'"
                  @click="showPassword = !showPassword"
                >
                  <EyeOff v-if="showPassword" :size="16" />
                  <Eye v-else :size="16" />
                </button>
              </div>
            </div>

            <button type="submit" class="primary-button auth-submit-btn" :disabled="submitting || googleLoading">
              {{ submitting ? 'Memverifikasi...' : 'Masuk ke Sistem' }}
            </button>
          </form>
        </div>

        <!-- VIEW 2: REGISTER -->
        <div v-else-if="view === 'register'" class="auth-view-body">
          <div class="auth-field">
            <span>Peran Akun</span>
            <div class="auth-role-grid">
              <button
                type="button"
                class="auth-role-card compact"
                :class="{ selected: registerForm.accountType === 'staff' }"
                @click="selectRegisterRole('staff')"
              >
                <div class="auth-role-top">
                  <User :size="16" />
                  <strong>Staff</strong>
                </div>
              </button>

              <button
                type="button"
                class="auth-role-card compact"
                :class="{ selected: registerForm.accountType === 'master' }"
                @click="selectRegisterRole('master')"
              >
                <div class="auth-role-top">
                  <ShieldCheck :size="16" />
                  <strong>Master</strong>
                </div>
              </button>
            </div>
          </div>

          <button
            type="button"
            class="auth-google-btn"
            :disabled="googleLoading || submitting"
            @click="handleGoogleAuth('register', registerForm.accountType)"
          >
            <svg class="google-g-svg" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
              <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.55-.2-2.27H12v4.3h6.45a5.52 5.52 0 0 1-2.39 3.62v3h3.87c2.26-2.08 3.56-5.15 3.56-8.65z" />
              <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.29v3.09A12 12 0 0 0 12 24z" />
              <path fill="#FBBC05" d="M5.28 14.29A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.29V6.62H1.29A12 12 0 0 0 0 12c0 1.94.46 3.77 1.29 5.38l3.99-3.09z" />
              <path fill="#EA4335" d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.29 6.62l3.99 3.09c.95-2.84 3.6-4.95 6.72-4.95z" />
            </svg>
            <span>
              {{
                googleLoading
                  ? 'Menghubungkan ke Google...'
                  : `Daftar dengan Google (${registerForm.accountType === 'master' ? 'Master' : 'Staff'})`
              }}
            </span>
          </button>

          <div class="auth-divider"><span>atau daftar dengan email</span></div>

          <form class="auth-form" @submit.prevent="handleRegister">
            <label class="auth-field">
              <span>Nama Lengkap</span>
              <div class="auth-input-wrap">
                <User :size="16" class="auth-input-icon" />
                <input
                  v-model="registerForm.fullName"
                  type="text"
                  required
                  minlength="2"
                  autocomplete="name"
                  placeholder="Nama lengkap Anda"
                />
              </div>
            </label>

            <label class="auth-field">
              <span>Email</span>
              <div class="auth-input-wrap">
                <Mail :size="16" class="auth-input-icon" />
                <input
                  v-model="registerForm.email"
                  type="email"
                  required
                  autocomplete="email"
                  placeholder="nama@perusahaan.co.id"
                />
              </div>
            </label>

            <div class="auth-form-row-2">
              <label class="auth-field">
                <span>Kata Sandi</span>
                <div class="auth-input-wrap">
                  <Lock :size="16" class="auth-input-icon" />
                  <input
                    v-model="registerForm.password"
                    :type="showPassword ? 'text' : 'password'"
                    required
                    minlength="8"
                    autocomplete="new-password"
                    placeholder="Min. 8 karakter"
                  />
                  <button
                    type="button"
                    class="auth-eye-btn"
                    :aria-label="showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'"
                    @click="showPassword = !showPassword"
                  >
                    <EyeOff v-if="showPassword" :size="15" />
                    <Eye v-else :size="15" />
                  </button>
                </div>
              </label>

              <label class="auth-field">
                <span>Konfirmasi</span>
                <div class="auth-input-wrap">
                  <Lock :size="16" class="auth-input-icon" />
                  <input
                    v-model="registerForm.confirmPassword"
                    :type="showConfirmPassword ? 'text' : 'password'"
                    required
                    minlength="8"
                    autocomplete="new-password"
                    placeholder="Ulangi sandi"
                  />
                  <button
                    type="button"
                    class="auth-eye-btn"
                    :aria-label="showConfirmPassword ? 'Sembunyikan konfirmasi' : 'Lihat konfirmasi'"
                    @click="showConfirmPassword = !showConfirmPassword"
                  >
                    <EyeOff v-if="showConfirmPassword" :size="15" />
                    <Eye v-else :size="15" />
                  </button>
                </div>
              </label>
            </div>
            <small v-if="passwordsMismatch" class="auth-role-note">Konfirmasi kata sandi belum cocok.</small>

            <button
              type="submit"
              class="primary-button auth-submit-btn"
              :disabled="submitting || googleLoading || passwordsMismatch"
            >
              <UserPlus :size="16" />
              {{
                submitting
                  ? 'Mendaftarkan Akun...'
                  : `Daftar sebagai ${registerForm.accountType === 'master' ? 'Master' : 'Staff'}`
              }}
            </button>
          </form>
        </div>

        <!-- VIEW 3: FORGOT PASSWORD -->
        <div v-else-if="view === 'forgot'" class="auth-view-body">
          <form class="auth-form" @submit.prevent="handleForgotPassword">
            <label class="auth-field">
              <span>Email Terdaftar</span>
              <div class="auth-input-wrap">
                <Mail :size="16" class="auth-input-icon" />
                <input
                  v-model="forgotForm.email"
                  type="email"
                  required
                  autocomplete="email"
                  placeholder="nama@perusahaan.co.id"
                />
              </div>
            </label>

            <button type="submit" class="primary-button auth-submit-btn" :disabled="submitting">
              <KeyRound :size="16" />
              {{ submitting ? 'Mengirim Tautan...' : 'Kirim Tautan Reset Kata Sandi' }}
            </button>
          </form>
        </div>

        <!-- VIEW 4: RESET PASSWORD -->
        <div v-else class="auth-view-body">
          <form class="auth-form" @submit.prevent="handleResetPassword">
            <label class="auth-field">
              <span>Kata Sandi Baru</span>
              <div class="auth-input-wrap">
                <Lock :size="16" class="auth-input-icon" />
                <input
                  v-model="resetForm.password"
                  :type="showPassword ? 'text' : 'password'"
                  required
                  minlength="8"
                  autocomplete="new-password"
                  placeholder="Minimal 8 karakter"
                />
                <button
                  type="button"
                  class="auth-eye-btn"
                  :aria-label="showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'"
                  @click="showPassword = !showPassword"
                >
                  <EyeOff v-if="showPassword" :size="15" />
                  <Eye v-else :size="15" />
                </button>
              </div>
            </label>

            <label class="auth-field">
              <span>Konfirmasi Kata Sandi Baru</span>
              <div class="auth-input-wrap">
                <Lock :size="16" class="auth-input-icon" />
                <input
                  v-model="resetForm.confirmPassword"
                  :type="showConfirmPassword ? 'text' : 'password'"
                  required
                  minlength="8"
                  autocomplete="new-password"
                  placeholder="Ulangi kata sandi baru"
                />
                <button
                  type="button"
                  class="auth-eye-btn"
                  :aria-label="showConfirmPassword ? 'Sembunyikan konfirmasi' : 'Lihat konfirmasi'"
                  @click="showConfirmPassword = !showConfirmPassword"
                >
                  <EyeOff v-if="showConfirmPassword" :size="15" />
                  <Eye v-else :size="15" />
                </button>
              </div>
            </label>
            <small v-if="resetPasswordsMismatch" class="auth-role-note">Konfirmasi kata sandi baru belum cocok.</small>

            <button
              type="submit"
              class="primary-button auth-submit-btn"
              :disabled="submitting || resetPasswordsMismatch"
            >
              <KeyRound :size="16" />
              {{ submitting ? 'Menyimpan...' : 'Simpan Kata Sandi Baru' }}
            </button>
          </form>
        </div>

        <footer class="auth-card-foot">
          <a href="https://daysheet.id" target="_blank" rel="noopener noreferrer">
            <img src="/daysheet-logo.png" alt="DaySheet.id" width="16" height="16" />
            <span>© {{ currentYear }} <strong>daysheet.id</strong></span>
          </a>
          <span class="auth-mode-tag">{{ auth.mode === 'supabase' ? 'Cloud Auth' : 'Local Auth' }}</span>
        </footer>
      </div>
    </main>
  </div>
</template>
