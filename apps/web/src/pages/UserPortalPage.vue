<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowLeft,
  Boxes,
  CheckCircle2,
  Clock,
  Eye,
  Landmark,
  LogOut,
  MapPin,
  RefreshCw,
  Search,
  ShieldAlert,
  User,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import { useToast } from '@/composables/useToast'
import { api, attachmentUrl, formatDate, formatNumber, invalidateApiCache, variantLabel } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'
import { useMasterStore } from '@/stores/master'

interface AssetRecord {
  id: string
  category_id: string
  code: string
  name: string
  brand_type: string | null
  pic: string
  location: string
  entry_date: string
  photo_key?: string | null
  notes: string | null
  status: 'active' | 'missing' | 'sold' | 'disposed' | 'other_out'
  exit_date: string | null
  exit_type: 'sold' | 'disposed' | 'other_out' | null
  asset_categories?: { id: string; prefix: string; name: string } | null
}

interface AssetSummaryPayload {
  categories: Array<{ id: string; prefix: string; name: string }>
  locations: Array<{ id: string; name: string }>
  assets: AssetRecord[]
  stats: {
    total: number
    active: number
    exited: number
    byLocation: Array<{ location: string; total: number; active: number; exited: number }>
  }
}

interface InventoryRow {
  variant_id: string
  code: string
  name: string
  size: string
  unit: string
  category_name: string
  photo_key?: string | null
  minimum_stock: number
  stock_new: number
  stock_used_good: number
  stock_quarantine: number
  stock_damaged: number
  total_available: number
  stock_status: 'safe' | 'low' | 'out'
}

const router = useRouter()
const toast = useToast()
const auth = useAuthStore()
const master = useMasterStore()

const currentYear = new Date().getFullYear()
const checkingStatus = ref(false)
const loadingData = ref(false)
const loadError = ref('')

const canViewAssets = computed(() => auth.isMaster || Boolean(auth.user?.canViewAssets))
const canViewInventory = computed(() => auth.isMaster || Boolean(auth.user?.canViewInventory))

const activeView = ref<'assets' | 'inventory'>('assets')

// Asset viewer state
const assetSummary = ref<AssetSummaryPayload>({
  categories: [],
  locations: [],
  assets: [],
  stats: { total: 0, active: 0, exited: 0, byLocation: [] },
})
const assetSearch = ref('')
const assetCategory = ref('all')
const assetLocation = ref('all')
const assetStatus = ref('all')
const assetPage = ref(1)
const detailAsset = ref<AssetRecord | null>(null)
const showAssetDetail = ref(false)

// Inventory viewer state
const inventoryRows = ref<InventoryRow[]>([])
const invSearch = ref('')
const invCategory = ref('all')
const invStatus = ref('all')
const invPage = ref(1)

const PAGE_SIZE = 12

watch([canViewAssets, canViewInventory], () => {
  if (activeView.value === 'assets' && !canViewAssets.value && canViewInventory.value) {
    activeView.value = 'inventory'
  } else if (activeView.value === 'inventory' && !canViewInventory.value && canViewAssets.value) {
    activeView.value = 'assets'
  }
}, { immediate: true })

watch([assetSearch, assetCategory, assetLocation, assetStatus], () => {
  assetPage.value = 1
})
watch([invSearch, invCategory, invStatus], () => {
  invPage.value = 1
})

const assetCategoryOptions = computed(() => [
  { value: 'all', label: 'Semua Kategori' },
  ...assetSummary.value.categories.map((c) => ({ value: c.id, label: `${c.prefix} — ${c.name}` })),
])

const assetLocationOptions = computed(() => {
  const set = new Set<string>(assetSummary.value.locations.map((l) => l.name))
  for (const a of assetSummary.value.assets) if (a.location) set.add(a.location)
  return [
    { value: 'all', label: 'Semua Lokasi' },
    ...[...set].sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name })),
  ]
})

const assetStatusOptions = [
  { value: 'all', label: 'Semua Status' },
  { value: 'active', label: 'Aktif / Tersedia' },
  { value: 'sold', label: 'Dijual' },
  { value: 'disposed', label: 'Dimusnahkan' },
  { value: 'other_out', label: 'Keluar Lainnya' },
]

const filteredAssets = computed(() => {
  const q = assetSearch.value.trim().toLowerCase()
  return assetSummary.value.assets.filter((a) => {
    if (assetCategory.value !== 'all' && a.category_id !== assetCategory.value) return false
    if (assetLocation.value !== 'all' && a.location !== assetLocation.value) return false
    if (assetStatus.value !== 'all' && a.status !== assetStatus.value) return false
    if (!q) return true
    return (
      a.code.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      (a.brand_type || '').toLowerCase().includes(q) ||
      a.location.toLowerCase().includes(q) ||
      a.pic.toLowerCase().includes(q)
    )
  })
})

const pagedAssets = computed(() => {
  const start = (assetPage.value - 1) * PAGE_SIZE
  return filteredAssets.value.slice(start, start + PAGE_SIZE)
})

const invCategoryOptions = computed(() => {
  const cats = Array.from(new Set(inventoryRows.value.map((r) => r.category_name).filter(Boolean))).sort()
  return [
    { value: 'all', label: 'Semua Kategori' },
    ...cats.map((c) => ({ value: c, label: c })),
  ]
})

const invStatusOptions = [
  { value: 'all', label: 'Semua Status Stok' },
  { value: 'safe', label: 'Aman / Tersedia' },
  { value: 'low', label: 'Stok Menipis' },
  { value: 'out', label: 'Stok Habis' },
]

const filteredInventory = computed(() => {
  const q = invSearch.value.trim().toLowerCase()
  return inventoryRows.value.filter((r) => {
    if (invCategory.value !== 'all' && r.category_name !== invCategory.value) return false
    if (invStatus.value !== 'all' && r.stock_status !== invStatus.value) return false
    if (!q) return true
    return (
      r.code.toLowerCase().includes(q) ||
      r.name.toLowerCase().includes(q) ||
      (r.size || '').toLowerCase().includes(q) ||
      (r.category_name || '').toLowerCase().includes(q)
    )
  })
})

const pagedInventory = computed(() => {
  const start = (invPage.value - 1) * PAGE_SIZE
  return filteredInventory.value.slice(start, start + PAGE_SIZE)
})

const invStats = computed(() => {
  const totalItems = inventoryRows.value.length
  const totalQty = inventoryRows.value.reduce((s, r) => s + Number(r.total_available || 0), 0)
  const lowCount = inventoryRows.value.filter((r) => r.stock_status === 'low').length
  const outCount = inventoryRows.value.filter((r) => r.stock_status === 'out').length
  return { totalItems, totalQty, lowCount, outCount }
})

function assetStatusLabel(s: string) {
  const map: Record<string, string> = {
    active: 'Aktif',
    sold: 'Dijual',
    disposed: 'Dimusnahkan',
    other_out: 'Keluar Lain',
  }
  return map[s] || s
}

function assetCategoryName(a: AssetRecord) {
  if (a.asset_categories) return `${a.asset_categories.prefix} · ${a.asset_categories.name}`
  const found = assetSummary.value.categories.find((c) => c.id === a.category_id)
  return found ? `${found.prefix} · ${found.name}` : '—'
}

async function loadPortalData(force = false) {
  if (!auth.isApproved) return
  if (force) {
    invalidateApiCache('/api/assets')
    invalidateApiCache('/api/inventory')
  }
  loadingData.value = true
  loadError.value = ''
  try {
    const tasks: Array<Promise<void>> = []
    if (canViewAssets.value) {
      tasks.push(
        api<{ data: AssetSummaryPayload }>('/api/assets/summary').then((res) => {
          assetSummary.value = res.data
        }),
      )
    }
    if (canViewInventory.value) {
      tasks.push(
        api<{ data: InventoryRow[] }>('/api/inventory?page=1&limit=200&search=').then((res) => {
          inventoryRows.value = res.data || []
        }),
      )
    }
    await Promise.all(tasks)
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Gagal memuat data Inventra'
  } finally {
    loadingData.value = false
  }
}

async function checkApprovalNow() {
  checkingStatus.value = true
  try {
    const prof = await auth.refreshMe()
    if (prof && (prof.role === 'admin' || prof.approvalStatus === 'approved')) {
      toast.success('Akun Anda sudah disetujui Master. Memuat data...', 'Akses Dibuka')
      await loadPortalData(true)
    } else if (prof?.approvalStatus === 'rejected') {
      toast.error('Pendaftaran akun Anda belum disetujui Master.')
    } else {
      toast.info('Akun masih menunggu ceklis persetujuan dari Master.')
    }
  } finally {
    checkingStatus.value = false
  }
}

async function handleSignOut() {
  await auth.signOut()
  await router.replace({ name: 'login' })
}

onMounted(async () => {
  await Promise.all([auth.refreshMe(), master.refresh().catch(() => {})])
  if (auth.isApproved) {
    await loadPortalData()
  }
})
</script>

<template>
  <div class="portal-shell">
    <header class="portal-topbar">
      <div class="portal-brand">
        <span class="portal-logo-box" :class="{ 'has-logo': Boolean(master.company.logoKey) }">
          <img
            v-if="master.company.logoKey"
            :src="attachmentUrl(master.company.logoKey)"
            :alt="master.company.name"
            width="36"
            height="36"
          />
          <strong v-else class="portal-logo-initials">{{ master.companyInitials }}</strong>
        </span>
        <div>
          <strong>INVENTRA</strong>
          <span>{{ master.company.name }} · Portal Informasi Inventory &amp; Aset</span>
        </div>
      </div>

      <div class="portal-actions">
        <button
          v-if="auth.isMaster"
          type="button"
          class="secondary-button xs"
          @click="router.push({ name: 'dashboard' })"
        >
          <ArrowLeft :size="14" /> Dashboard Master
        </button>

        <div class="portal-user-chip">
          <span class="portal-avatar">
            <img v-if="auth.user?.avatarUrl" :src="auth.user.avatarUrl" :alt="auth.user.fullName" width="26" height="26" referrerpolicy="no-referrer" />
            <template v-else>{{ auth.userInitials }}</template>
          </span>
          <div class="portal-user-meta">
            <strong>{{ auth.user?.fullName || 'Pengguna' }}</strong>
            <small>{{ auth.roleLabel }}</small>
          </div>
        </div>

        <button type="button" class="secondary-button xs" @click="handleSignOut">
          <LogOut :size="14" /> Keluar
        </button>
      </div>
    </header>

    <main class="portal-main">
      <!-- STATE 1: PENDING OR REJECTED MASTER APPROVAL -->
      <section v-if="!auth.isApproved" class="portal-gate-wrap">
        <div class="portal-gate-card">
          <div class="portal-gate-icon" :class="auth.isRejected ? 'rejected' : 'pending'">
            <ShieldAlert v-if="auth.isRejected" :size="26" />
            <Clock v-else :size="26" />
          </div>

          <p class="portal-gate-kicker">
            {{ auth.isRejected ? 'AKSES BELUM DISETUJUI' : 'MENUNGGU PERSETUJUAN MASTER' }}
          </p>
          <h1>
            {{
              auth.isRejected
                ? 'Pendaftaran akun Anda belum disetujui.'
                : 'Akun Anda sedang menunggu ceklis dari Master.'
            }}
          </h1>
          <p class="portal-gate-desc">
            <template v-if="auth.isRejected">
              Hubungi Master pengelola Inventra untuk mengaktifkan kembali akses lihat data Inventory &amp; Aset Anda.
            </template>
            <template v-else>
              Pendaftaran atas nama <strong>{{ auth.user?.fullName }}</strong> ({{ auth.user?.email }}) sudah tercatat di
              halaman Master. Begitu Master mencentang persetujuan, daftar Inventory APD dan lokasi Aset akan langsung tampil di sini.
            </template>
          </p>

          <div class="portal-gate-actions">
            <button type="button" class="primary-button" :disabled="checkingStatus" @click="checkApprovalNow">
              <RefreshCw :size="15" :class="{ spinning: checkingStatus }" />
              {{ checkingStatus ? 'Memeriksa...' : 'Cek Status Persetujuan' }}
            </button>
            <button type="button" class="secondary-button" @click="handleSignOut">
              <LogOut :size="15" /> Keluar
            </button>
          </div>
        </div>
      </section>

      <!-- STATE 2: APPROVED READ-ONLY INVENTORY & ASSET VIEWER -->
      <div v-else class="portal-content">
        <section class="portal-hero-bar">
          <div>
            <h1>Daftar Inventory &amp; Lokasi Aset</h1>
            <p>Pantau ketersediaan stok APD serta daftar lengkap aset perusahaan beserta lokasi penempatannya.</p>
          </div>

          <div class="portal-hero-controls">
            <div v-if="canViewAssets && canViewInventory" class="module-switcher" role="tablist">
              <button
                type="button"
                role="tab"
                :aria-selected="activeView === 'assets'"
                class="module-switch-btn is-asset"
                :class="{ active: activeView === 'assets' }"
                @click="activeView = 'assets'"
              >
                <span class="module-switch-icon"><Landmark :size="15" /></span>
                <span>Aset &amp; Lokasi</span>
              </button>
              <button
                type="button"
                role="tab"
                :aria-selected="activeView === 'inventory'"
                class="module-switch-btn is-inventory"
                :class="{ active: activeView === 'inventory' }"
                @click="activeView = 'inventory'"
              >
                <span class="module-switch-icon"><Boxes :size="15" /></span>
                <span>Inventory APD</span>
              </button>
            </div>

            <button type="button" class="secondary-button square" aria-label="Segarkan data" @click="loadPortalData(true)">
              <RefreshCw :size="16" :class="{ spinning: loadingData }" />
            </button>
          </div>
        </section>

        <div v-if="loadError" class="inline-alert">
          <AlertTriangle :size="16" /> {{ loadError }}
          <button type="button" @click="loadPortalData(true)">Coba lagi</button>
        </div>

        <div v-if="!canViewAssets && !canViewInventory" class="panel" style="padding:36px;text-align:center;">
          <strong>Akses tampilan belum diaktifkan</strong>
          <p class="table-sub" style="margin-top:6px;">Master belum mencentang izin lihat Inventory maupun Aset untuk akun Anda.</p>
        </div>

        <!-- VIEW A: DAFTAR & LOKASI ASET -->
        <template v-else-if="activeView === 'assets' && canViewAssets">
          <section class="stats-grid stats-grid-4">
            <article class="stat-card">
              <p>Total Aset Terdaftar</p>
              <strong>{{ formatNumber(assetSummary.stats.total) }}</strong>
              <small>{{ assetSummary.categories.length }} kategori aset</small>
            </article>
            <article class="stat-card">
              <p>Aset Aktif di Lokasi</p>
              <strong class="stat-val-teal">{{ formatNumber(assetSummary.stats.active) }}</strong>
              <small>Tersedia &amp; beroperasi</small>
            </article>
            <article class="stat-card">
              <p>Lokasi Penempatan</p>
              <strong>{{ formatNumber(assetSummary.stats.byLocation.length) }}</strong>
              <small>Titik lokasi aktif</small>
            </article>
            <article class="stat-card">
              <p>Aset Keluar</p>
              <strong>{{ formatNumber(assetSummary.stats.exited) }}</strong>
              <small>Dijual / dimusnahkan / lainnya</small>
            </article>
          </section>

          <!-- Quick Location Filter Strip -->
          <div v-if="assetSummary.stats.byLocation.length" class="asset-summary-strip">
            <button
              type="button"
              class="asset-cat-chip"
              :class="{ active: assetLocation === 'all' }"
              @click="assetLocation = 'all'"
            >
              <MapPin :size="13" /> Semua Lokasi ({{ assetSummary.stats.total }})
            </button>
            <button
              v-for="loc in assetSummary.stats.byLocation"
              :key="loc.location"
              type="button"
              class="asset-cat-chip"
              :class="{ active: assetLocation === loc.location }"
              @click="assetLocation = loc.location"
            >
              <MapPin :size="13" /> {{ loc.location }} ({{ loc.active }} aktif)
            </button>
          </div>

          <section class="panel data-panel">
            <div class="table-toolbar filter-toolbar-rich">
              <label class="search-field">
                <Search :size="16" />
                <input v-model="assetSearch" placeholder="Cari kode (A-001), nama aset, merk, lokasi, PIC..." />
              </label>
              <ModernSelect v-model="assetCategory" :options="assetCategoryOptions" compact searchable search-placeholder="Cari kategori..." />
              <ModernSelect v-model="assetLocation" :options="assetLocationOptions" compact searchable search-placeholder="Cari lokasi..." />
              <ModernSelect v-model="assetStatus" :options="assetStatusOptions" compact />
            </div>

            <div class="table-wrap">
              <div v-if="loadingData" class="loading-row">Memuat daftar aset...</div>
              <div v-else-if="!pagedAssets.length" class="empty-state compact">
                <Landmark :size="26" />
                <strong>Tidak ada aset yang cocok dengan filter.</strong>
                <span>Coba ubah pencarian atau pilih Semua Lokasi.</span>
              </div>
              <table v-else>
                <thead>
                  <tr>
                    <th>Kode &amp; Barang</th>
                    <th>Lokasi Penempatan</th>
                    <th>PIC</th>
                    <th>Tgl Masuk</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="a in pagedAssets" :key="a.id">
                    <td>
                      <div class="asset-item-cell">
                        <button
                          v-if="a.photo_key"
                          type="button"
                          class="asset-thumb-btn"
                          title="Lihat detail & foto"
                          @click="() => { detailAsset = a; showAssetDetail = true }"
                        >
                          <img :src="attachmentUrl(a.photo_key)" :alt="a.name" class="asset-thumb-img" loading="lazy" />
                        </button>
                        <span class="asset-code-pill">{{ a.code }}</span>
                        <div>
                          <strong>{{ a.name }}</strong>
                          <div class="table-sub">{{ a.brand_type || 'Tanpa merk/tipe' }} · {{ assetCategoryName(a) }}</div>
                        </div>
                      </div>
                    </td>
                    <td>
                      <span class="portal-loc-badge"><MapPin :size="13" /> {{ a.location }}</span>
                    </td>
                    <td>
                      <span class="portal-pic-text"><User :size="13" /> {{ a.pic }}</span>
                    </td>
                    <td style="white-space:nowrap;">{{ formatDate(a.entry_date) }}</td>
                    <td>
                      <span class="asset-status-pill" :class="a.status">{{ assetStatusLabel(a.status) }}</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        class="icon-button"
                        title="Lihat detail aset"
                        @click="() => { detailAsset = a; showAssetDetail = true }"
                      >
                        <Eye :size="15" />
                      </button>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <PaginationBar v-model:page="assetPage" :total-items="filteredAssets.length" :page-size="PAGE_SIZE" />
          </section>
        </template>

        <!-- VIEW B: STOK INVENTORY APD -->
        <template v-else-if="canViewInventory">
          <section class="stats-grid stats-grid-4">
            <article class="stat-card">
              <p>Total Jenis APD</p>
              <strong>{{ formatNumber(invStats.totalItems) }}</strong>
              <small>Varian item tercatat</small>
            </article>
            <article class="stat-card">
              <p>Total Stok Tersedia</p>
              <strong class="stat-val-teal">{{ formatNumber(invStats.totalQty) }}</strong>
              <small>Baru + bekas layak pakai</small>
            </article>
            <article class="stat-card">
              <p>Stok Menipis</p>
              <strong>{{ formatNumber(invStats.lowCount) }}</strong>
              <small>Di bawah batas minimum</small>
            </article>
            <article class="stat-card">
              <p>Stok Habis</p>
              <strong :class="invStats.outCount > 0 ? 'stat-val-red' : ''">{{ formatNumber(invStats.outCount) }}</strong>
              <small>Perlu pengadaan ulang</small>
            </article>
          </section>

          <section class="panel data-panel">
            <div class="table-toolbar filter-toolbar-rich">
              <label class="search-field">
                <Search :size="16" />
                <input v-model="invSearch" placeholder="Cari kode, nama barang APD, ukuran, kategori..." />
              </label>
              <ModernSelect v-model="invCategory" :options="invCategoryOptions" compact searchable search-placeholder="Cari kategori..." />
              <ModernSelect v-model="invStatus" :options="invStatusOptions" compact />
            </div>

            <div class="table-wrap">
              <div v-if="loadingData" class="loading-row">Memuat stok inventory...</div>
              <div v-else-if="!pagedInventory.length" class="empty-state compact">
                <Boxes :size="26" />
                <strong>Tidak ada barang inventory yang cocok.</strong>
                <span>Coba ubah kata kunci pencarian atau filter status.</span>
              </div>
              <table v-else>
                <thead>
                  <tr>
                    <th>Kode &amp; Barang APD</th>
                    <th>Kategori</th>
                    <th>Stok Baru</th>
                    <th>Bekas Layak</th>
                    <th>Total Tersedia</th>
                    <th>Status Stok</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="r in pagedInventory" :key="r.variant_id">
                    <td>
                      <div class="asset-item-cell">
                        <img
                          v-if="r.photo_key"
                          :src="attachmentUrl(r.photo_key)"
                          :alt="r.name"
                          class="asset-thumb-img"
                          loading="lazy"
                        />
                        <span class="asset-code-pill">{{ r.code }}</span>
                        <div>
                          <strong>{{ variantLabel(r) }}</strong>
                          <div class="table-sub">Satuan: {{ r.unit }} · Min. stok {{ formatNumber(r.minimum_stock) }}</div>
                        </div>
                      </div>
                    </td>
                    <td>{{ r.category_name || '—' }}</td>
                    <td>{{ formatNumber(r.stock_new) }} {{ r.unit }}</td>
                    <td>{{ formatNumber(r.stock_used_good) }} {{ r.unit }}</td>
                    <td><strong>{{ formatNumber(r.total_available) }} {{ r.unit }}</strong></td>
                    <td>
                      <span class="status-pill" :class="r.stock_status">
                        <CheckCircle2 v-if="r.stock_status === 'safe'" :size="12" />
                        {{ r.stock_status === 'safe' ? 'Tersedia' : r.stock_status === 'low' ? 'Menipis' : 'Habis' }}
                      </span>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <PaginationBar v-model:page="invPage" :total-items="filteredInventory.length" :page-size="PAGE_SIZE" />
          </section>
        </template>
      </div>
    </main>

    <footer class="portal-footer">
      <a href="https://daysheet.id" target="_blank" rel="noopener noreferrer">
        <img src="/daysheet-logo.png" alt="DaySheet.id" width="16" height="16" />
        <span>© {{ currentYear }} <strong>daysheet.id</strong> · Inventra Viewer Portal</span>
      </a>
    </footer>

    <!-- Read-only Asset Detail Modal -->
    <BaseModal
      :open="showAssetDetail"
      :title="detailAsset ? `${detailAsset.code} — ${detailAsset.name}` : 'Detail Aset'"
      size="md"
      @close="showAssetDetail = false"
    >
      <div v-if="detailAsset" class="detail-stack">
        <div v-if="detailAsset.photo_key" class="asset-detail-photo-card">
          <a :href="attachmentUrl(detailAsset.photo_key)" target="_blank" rel="noopener noreferrer" title="Buka foto penuh">
            <img :src="attachmentUrl(detailAsset.photo_key)" :alt="detailAsset.name" />
          </a>
        </div>
        <div class="asset-info-grid">
          <div class="asset-info-cell">
            <small>Kode &amp; Kategori</small>
            <strong>{{ detailAsset.code }} · {{ assetCategoryName(detailAsset) }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Status</small>
            <strong>{{ assetStatusLabel(detailAsset.status) }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Lokasi Penempatan</small>
            <strong>{{ detailAsset.location }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>PIC</small>
            <strong>{{ detailAsset.pic }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Merk / Tipe</small>
            <strong>{{ detailAsset.brand_type || '—' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Tanggal Masuk</small>
            <strong>{{ formatDate(detailAsset.entry_date) }}</strong>
          </div>
          <div class="asset-info-cell" style="grid-column:1 / -1;">
            <small>Keterangan</small>
            <strong>{{ detailAsset.notes || '—' }}</strong>
          </div>
        </div>
      </div>
    </BaseModal>
  </div>
</template>
