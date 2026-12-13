<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  BadgeDollarSign,
  Calendar,
  CheckCircle2,
  FileText,
  Flame,
  FolderKanban,
  Landmark,
  LogOut,
  MapPin,
  Plus,
  RefreshCw,
  Settings2,
  Wallet,
} from '@lucide/vue'
import AssetPdfExportModal from '@/components/AssetPdfExportModal.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import StatCard from '@/components/StatCard.vue'
import { api, attachmentUrl, formatCurrency, formatDate, formatNumber, invalidateApiCache } from '@/lib/api'

interface AssetCategory {
  id: string
  prefix: string
  name: string
  active: boolean
}

interface AssetRecord {
  id: string
  category_id: string
  code: string
  name: string
  brand_type: string | null
  pic: string
  location: string
  entry_date: string
  purchase_value?: number
  photo_key?: string | null
  notes?: string | null
  status: 'active' | 'sold' | 'disposed' | 'other_out'
  exit_date: string | null
  exit_type: 'sold' | 'disposed' | 'other_out' | null
  exit_destination: string | null
  exit_value: number
  exit_notes?: string | null
  created_at: string
  asset_categories?: { id: string; prefix: string; name: string } | null
}

interface AssetSummary {
  categories: AssetCategory[]
  locations: Array<{ id: string; name: string; active: boolean }>
  pics: Array<{ id: string; name: string; active: boolean }>
  assets: AssetRecord[]
  nextCodes: Record<string, string>
  stats: {
    total: number
    active: number
    exited: number
    sold: number
    disposed: number
    other_out: number
    totalAssetValue?: number
    activeAssetValue?: number
    exitedAssetValue?: number
    totalSoldValue: number
    byCategory: Array<{ category_id: string; prefix: string; name: string; total: number; active: number; exited: number; totalValue?: number; activeValue?: number }>
    byLocation: Array<{ location: string; total: number; active: number; exited: number; totalValue?: number; activeValue?: number }>
  }
}

const router = useRouter()
const now = new Date()
const selectedYear = ref<number>(now.getFullYear())
const selectedCategory = ref<string>('all')
const loading = ref(true)
const showPdfModal = ref(false)
const error = ref('')

const summary = ref<AssetSummary>({
  categories: [],
  locations: [],
  pics: [],
  assets: [],
  nextCodes: {},
  stats: {
    total: 0,
    active: 0,
    exited: 0,
    sold: 0,
    disposed: 0,
    other_out: 0,
    totalSoldValue: 0,
    byCategory: [],
    byLocation: [],
  },
})

const validYear = computed(() => {
  const y = Number(selectedYear.value)
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : now.getFullYear()
})

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

const categoryOptions = computed(() => [
  { value: 'all', label: 'Semua Kategori' },
  ...summary.value.categories.map((c) => ({
    value: c.id,
    label: `${c.prefix} — ${c.name}`,
  })),
])

const scopedAssets = computed(() =>
  selectedCategory.value === 'all'
    ? summary.value.assets
    : summary.value.assets.filter((a) => a.category_id === selectedCategory.value),
)

// 12-Month Bar Chart: Asset Masuk vs Asset Keluar
const monthlyChart = computed(() => {
  const y = validYear.value
  const rows = MONTH_LABELS.map((month, idx) => ({
    month,
    monthIndex: idx,
    incoming: 0,
    outgoing: 0,
  }))
  for (const a of scopedAssets.value) {
    if (a.entry_date) {
      const d = new Date(a.entry_date)
      if (!Number.isNaN(d.getTime()) && d.getFullYear() === y) {
        rows[d.getMonth()]!.incoming += 1
      }
    }
    if (a.status !== 'active' && a.exit_date) {
      const d = new Date(a.exit_date)
      if (!Number.isNaN(d.getTime()) && d.getFullYear() === y) {
        rows[d.getMonth()]!.outgoing += 1
      }
    }
  }
  return rows
})

const chartMax = computed(() =>
  Math.max(1, ...monthlyChart.value.flatMap((r) => [r.incoming, r.outgoing])),
)

const yearIncomingTotal = computed(() => monthlyChart.value.reduce((s, r) => s + r.incoming, 0))
const yearOutgoingTotal = computed(() => monthlyChart.value.reduce((s, r) => s + r.outgoing, 0))

// Donut Chart (SVG circumference = 2 * PI * 54 ≈ 339.292)
const DONUT_R = 54
const DONUT_C = 2 * Math.PI * DONUT_R

const donutSegments = computed(() => {
  const total = Math.max(1, summary.value.stats.total)
  const items = [
    { key: 'active', label: 'Aktif / Tersedia', count: summary.value.stats.active, color: '#0b7d72' },
    { key: 'sold', label: 'Dijual', count: summary.value.stats.sold, color: '#0c1118' },
    { key: 'disposed', label: 'Dimusnahkan', count: summary.value.stats.disposed, color: '#e8481c' },
    { key: 'other_out', label: 'Keluar Lainnya', count: summary.value.stats.other_out, color: '#d97706' },
  ]
  let offset = 0
  return items.map((item) => {
    const pct = summary.value.stats.total > 0 ? Math.round((item.count / total) * 100) : 0
    const len = summary.value.stats.total > 0 ? (item.count / total) * DONUT_C : 0
    const seg = { ...item, pct, dashArray: `${len} ${DONUT_C - len}`, dashOffset: -offset }
    offset += len
    return seg
  })
})

const categoryMax = computed(() =>
  Math.max(1, ...summary.value.stats.byCategory.map((b) => b.total)),
)

const locationMax = computed(() =>
  Math.max(1, ...summary.value.stats.byLocation.map((b) => b.total)),
)

const recentAssets = computed(() => summary.value.assets.slice(0, 6))

const activePercent = computed(() =>
  summary.value.stats.total > 0
    ? Math.round((summary.value.stats.active / summary.value.stats.total) * 100)
    : 0,
)

function statusLabel(s: string) {
  const map: Record<string, string> = {
    active: 'Aktif',
    sold: 'Dijual',
    disposed: 'Dimusnahkan',
    other_out: 'Keluar Lain',
  }
  return map[s] || s
}

async function load(force = false) {
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  error.value = ''
  try {
    const res = await api<{ data: AssetSummary }>('/api/assets/summary')
    summary.value = res.data
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Gagal memuat dashboard aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load())
onActivated(() => void load())
</script>

<template>
  <div class="dashboard-page">
    <section class="page-intro">
      <div>
        <h2>Dashboard Aset Perusahaan</h2>
        <p>Ringkasan grafik aset masuk &amp; keluar, komposisi status, serta distribusi per kategori dan lokasi.</p>
      </div>
      <div class="filter-group">
        <label class="year-input-pill" title="Filter tahun grafik">
          <Calendar :size="15" />
          <span>Tahun</span>
          <input
            v-model.number="selectedYear"
            type="number"
            min="2000"
            max="2100"
            step="1"
            aria-label="Filter Tahun Grafik Aset"
          />
        </label>
        <button
          type="button"
          class="secondary-button"
          :disabled="summary.stats.total === 0"
          @click="showPdfModal = true"
        >
          <FileText :size="15" /> Download Laporan PDF
        </button>
        <button type="button" class="secondary-button square" aria-label="Muat ulang" @click="load(true)">
          <RefreshCw :size="17" :class="{ spinning: loading }" />
        </button>
      </div>
    </section>

    <section class="dash-digest-banner">
      <div class="dash-digest-left">
        <CheckCircle2 :size="18" />
        <p>
          Total <strong>{{ formatNumber(summary.stats.total) }} aset</strong> terdaftar di
          <strong>{{ summary.categories.length }} kategori</strong> &amp;
          <strong>{{ summary.stats.byLocation.length || summary.locations.length }} lokasi</strong>.
          Saat ini <strong>{{ formatNumber(summary.stats.active) }} aktif ({{ activePercent }}%)</strong>,
          <strong>{{ formatNumber(summary.stats.sold) }} dijual</strong>, dan
          <strong>{{ formatNumber(summary.stats.disposed) }} dimusnahkan</strong>.
        </p>
      </div>
      <button type="button" class="primary-button xs" @click="router.push({ name: 'assets', query: { action: 'new' } })">
        <Plus :size="14" /> Masukkan Aset
      </button>
    </section>

    <section class="quick-actions-bar">
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets', query: { action: 'new' } })">
        <Plus :size="16" /> Masukkan Aset Baru
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets' })">
        <FolderKanban :size="16" /> Daftar Aset
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-out', query: { action: 'exit' } })">
        <LogOut :size="16" /> Catat Aset Keluar
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-settings' })">
        <Settings2 :size="16" /> Pengaturan Kategori &amp; Lokasi
      </button>
    </section>

    <div v-if="error" class="inline-alert">
      <AlertTriangle :size="18" /> {{ error }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <!-- 4 KPI Stat Cards -->
    <section class="stats-grid stats-grid-4">
      <StatCard
        label="Total Aset Tercatat"
        :value="`${formatNumber(summary.stats.total)} aset`"
        :hint="summary.stats.totalAssetValue ? `Total nilai ${formatCurrency(summary.stats.totalAssetValue)}` : `${summary.categories.length} kategori kode · Klik lihat daftar`"
        :icon="Landmark"
        clickable
        @click="router.push({ name: 'assets' })"
      />
      <StatCard
        label="Nilai Aset Aktif"
        :value="formatCurrency(summary.stats.activeAssetValue || 0)"
        :hint="`${formatNumber(summary.stats.active)} aset aktif (${activePercent}%) beroperasi di lokasi`"
        value-tone="teal"
        :icon="CheckCircle2"
        clickable
        @click="router.push({ name: 'assets', query: { status: 'active' } })"
      />
      <StatCard
        label="Aset Dijual"
        :value="`${formatNumber(summary.stats.sold)} aset`"
        :hint="summary.stats.totalSoldValue > 0 ? `Total penjualan ${formatCurrency(summary.stats.totalSoldValue)}` : 'Klik lihat rekap penjualan'"
        :icon="BadgeDollarSign"
        clickable
        @click="router.push({ name: 'assets-out', query: { exitType: 'sold' } })"
      />
      <StatCard
        label="Dimusnahkan / Keluar Lain"
        :value="`${formatNumber(summary.stats.disposed + summary.stats.other_out)} aset`"
        :hint="`Dimusnahkan: ${summary.stats.disposed} · Lainnya: ${summary.stats.other_out}`"
        :value-tone="summary.stats.disposed > 0 ? 'red' : 'default'"
        :icon="Flame"
        clickable
        @click="router.push({ name: 'assets-out' })"
      />
    </section>

    <!-- Row 1: Monthly Bar Chart + Status Donut Chart -->
    <section class="dashboard-grid">
      <article class="panel chart-panel">
        <div class="panel-header">
          <div>
            <h3>Grafik Aset Masuk vs Keluar ({{ validYear }})</h3>
            <p>Masuk: <strong>{{ yearIncomingTotal }}</strong> aset · Keluar: <strong>{{ yearOutgoingTotal }}</strong> aset</p>
          </div>
          <ModernSelect v-model="selectedCategory" :options="categoryOptions" compact searchable search-placeholder="Filter kategori..." />
        </div>
        <div class="chart-legend">
          <span><i class="incoming" />Aset Masuk</span>
          <span><i class="outgoing" />Aset Keluar (Dijual / Dimusnahkan)</span>
        </div>
        <div class="bar-chart">
          <div v-for="row in monthlyChart" :key="row.month" class="bar-group">
            <div class="bars">
              <span
                class="bar incoming"
                :style="{ height: `${Math.max(2, (row.incoming / chartMax) * 100)}%` }"
                :title="`Masuk ${row.month} ${validYear}: ${row.incoming} aset`"
              >
                <em v-if="row.incoming > 0" class="bar-val">{{ row.incoming }}</em>
              </span>
              <span
                class="bar outgoing"
                :style="{ height: `${Math.max(2, (row.outgoing / chartMax) * 100)}%` }"
                :title="`Keluar ${row.month} ${validYear}: ${row.outgoing} aset`"
              >
                <em v-if="row.outgoing > 0" class="bar-val">{{ row.outgoing }}</em>
              </span>
            </div>
            <small>{{ row.month }}</small>
          </div>
        </div>
      </article>

      <article class="panel stock-summary-panel">
        <div class="panel-header">
          <div>
            <h3>Komposisi Status Aset</h3>
            <p>Proporsi aset aktif vs arah keluar</p>
          </div>
          <Landmark :size="19" />
        </div>

        <div class="asset-donut-wrap">
          <div class="asset-donut-box">
            <svg viewBox="0 0 140 140" class="asset-donut-svg" aria-label="Grafik komposisi status aset">
              <circle cx="70" cy="70" :r="DONUT_R" fill="none" stroke="#e9eff5" stroke-width="18" />
              <circle
                v-for="seg in donutSegments"
                :key="seg.key"
                cx="70"
                cy="70"
                :r="DONUT_R"
                fill="none"
                :stroke="seg.color"
                stroke-width="18"
                stroke-linecap="butt"
                :stroke-dasharray="seg.dashArray"
                :stroke-dashoffset="seg.dashOffset"
                transform="rotate(-90 70 70)"
              />
            </svg>
            <div class="asset-donut-center">
              <strong>{{ formatNumber(summary.stats.total) }}</strong>
              <small>Total Aset</small>
            </div>
          </div>

          <div class="asset-donut-legend">
            <div v-for="seg in donutSegments" :key="seg.key" class="asset-legend-row">
              <span class="asset-legend-dot" :style="{ background: seg.color }" />
              <span class="asset-legend-name">{{ seg.label }}</span>
              <strong>{{ seg.count }}</strong>
              <small>{{ seg.pct }}%</small>
            </div>
          </div>
        </div>

        <button type="button" class="purchase-strip clickable-strip" @click="router.push({ name: 'assets-out', query: { exitType: 'sold' } })">
          <span><Wallet :size="18" /></span>
          <div>
            <small>Total Nilai Penjualan Aset</small>
            <strong>{{ formatCurrency(summary.stats.totalSoldValue) }}</strong>
          </div>
        </button>
      </article>
    </section>

    <!-- Row 2: Distribution by Category + Distribution by Location & Recent -->
    <section class="dashboard-bottom-grid">
      <article class="panel attention-panel">
        <div class="panel-header">
          <div>
            <h3>Distribusi Aset per Kategori</h3>
            <p>Jumlah aset aktif &amp; keluar berdasarkan kode kategori</p>
          </div>
          <RouterLink :to="{ name: 'assets-settings' }">Kelola Kategori</RouterLink>
        </div>
        <div v-if="!summary.stats.byCategory.length" class="empty-state compact">
          Belum ada kategori aset terdaftar.
        </div>
        <div v-else class="asset-hbar-list">
          <button
            v-for="cat in summary.stats.byCategory"
            :key="cat.category_id"
            type="button"
            class="asset-hbar-item"
            @click="router.push({ name: 'assets', query: { category: cat.category_id } })"
          >
            <div class="asset-hbar-top">
              <span class="asset-hbar-title">
                <span class="asset-prefix-chip xs">{{ cat.prefix }}</span>
                <strong>{{ cat.name }}</strong>
              </span>
              <span class="asset-hbar-nums">
                <strong>{{ cat.total }}</strong> aset
                <small>({{ cat.active }} aktif · {{ cat.exited }} keluar)</small>
              </span>
            </div>
            <div class="asset-hbar-track">
              <span
                class="asset-hbar-fill active"
                :style="{ width: `${cat.total ? (cat.active / categoryMax) * 100 : 0}%` }"
              />
              <span
                class="asset-hbar-fill exited"
                :style="{ width: `${cat.total ? (cat.exited / categoryMax) * 100 : 0}%` }"
              />
            </div>
          </button>
        </div>
      </article>

      <article class="panel attention-panel">
        <div class="panel-header">
          <div>
            <h3>Sebaran Aset per Lokasi</h3>
            <p>Konsentrasi penempatan aset di setiap lokasi</p>
          </div>
          <RouterLink :to="{ name: 'assets-settings', query: { tab: 'locations' } }">Kelola Lokasi</RouterLink>
        </div>
        <div v-if="!summary.stats.byLocation.length" class="empty-state compact">
          Belum ada aset yang ditempatkan di lokasi.
        </div>
        <div v-else class="asset-hbar-list">
          <button
            v-for="loc in summary.stats.byLocation.slice(0, 6)"
            :key="loc.location"
            type="button"
            class="asset-hbar-item"
            @click="router.push({ name: 'assets', query: { location: loc.location } })"
          >
            <div class="asset-hbar-top">
              <span class="asset-hbar-title">
                <MapPin :size="14" style="color:#0b7d72;" />
                <strong>{{ loc.location }}</strong>
              </span>
              <span class="asset-hbar-nums">
                <strong>{{ loc.total }}</strong> aset
                <small>({{ loc.active }} aktif)</small>
              </span>
            </div>
            <div class="asset-hbar-track">
              <span
                class="asset-hbar-fill location"
                :style="{ width: `${(loc.total / locationMax) * 100}%` }"
              />
            </div>
          </button>
        </div>
      </article>
    </section>

    <!-- Recent Assets Table (Compact) -->
    <section class="panel" style="margin-top:16px;padding:0;overflow:hidden;">
      <div class="panel-header" style="padding:16px 20px;align-items:center;border-bottom:1px solid #edf2f6;">
        <div>
          <h3>Aset Terbaru Tercatat</h3>
          <p>6 aset terakhir yang dimasukkan atau diperbarui</p>
        </div>
        <RouterLink :to="{ name: 'assets' }" class="secondary-button xs">Lihat Semua Aset</RouterLink>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kode &amp; Barang</th>
              <th>PIC &amp; Lokasi</th>
              <th>Nilai Aset</th>
              <th>Tgl Masuk</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in recentAssets" :key="a.id">
              <td>
                <div class="asset-item-cell">
                  <img
                    v-if="a.photo_key"
                    :src="attachmentUrl(a.photo_key)"
                    :alt="a.name"
                    class="asset-thumb-img"
                    loading="lazy"
                  />
                  <span class="asset-code-pill">{{ a.code }}</span>
                  <div>
                    <strong>{{ a.name }}</strong>
                    <div class="table-sub">{{ a.brand_type || 'Tanpa merk/tipe' }}</div>
                  </div>
                </div>
              </td>
              <td>
                <strong>{{ a.pic }}</strong>
                <div class="table-sub">{{ a.location }}</div>
              </td>
              <td style="white-space:nowrap;">
                <strong>{{ formatCurrency(a.purchase_value || 0) }}</strong>
              </td>
              <td>{{ formatDate(a.entry_date) }}</td>
              <td>
                <span class="asset-status-pill" :class="a.status">{{ statusLabel(a.status) }}</span>
              </td>
            </tr>
            <tr v-if="!recentAssets.length">
              <td colspan="5">
                <div class="empty-state compact">Belum ada data aset. Klik "Masukkan Aset Baru" untuk mulai mencatat.</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <AssetPdfExportModal
      :open="showPdfModal"
      :assets="summary.assets"
      :categories="summary.categories"
      :locations="summary.locations"
      default-scope="all"
      @close="showPdfModal = false"
    />
  </div>
</template>
