<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  Archive,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  FileText,
  Landmark,
  LogOut,
  PackagePlus,
  ReceiptText,
  RefreshCw,
  ShoppingBag,
  Wallet,
} from '@lucide/vue'
import AssetInteractiveCharts from '@/components/AssetInteractiveCharts.vue'
import AssetPdfExportModal from '@/components/AssetPdfExportModal.vue'
import StatCard from '@/components/StatCard.vue'
import { api, attachmentUrl, formatCurrency, formatDate, formatNumber, getApiCacheVersion, invalidateApiCache } from '@/lib/api'
import {
  assetStatusLabel,
  type AssetProcurement,
  type AssetReceiptRecord,
  type AssetSummaryPayload,
} from '@/lib/asset-helpers'

const router = useRouter()
const now = new Date()
const selectedYear = ref<number>(now.getFullYear())
const loading = ref(true)
const showPdfModal = ref(false)
const error = ref('')
let lastCacheVer = -1

const summary = ref<AssetSummaryPayload>({
  categories: [],
  locations: [],
  pics: [],
  itemNames: [],
  departments: [],
  suppliers: [],
  assets: [],
  codeArchives: [],
  nextCodes: {},
  stats: {
    total: 0,
    active: 0,
    missing: 0,
    exited: 0,
    sold: 0,
    disposed: 0,
    other_out: 0,
    totalAssetValue: 0,
    activeAssetValue: 0,
    exitedAssetValue: 0,
    totalSoldValue: 0,
    totalPaidValue: 0,
    totalUnpaidValue: 0,
    activeProcurements: 0,
    totalReceipts: 0,
    totalStocktakes: 0,
    archivedCodesCount: 0,
    byCategory: [],
    byLocation: [],
  },
})
const procurements = ref<AssetProcurement[]>([])
const receipts = ref<AssetReceiptRecord[]>([])

const validYear = computed(() => {
  const y = Number(selectedYear.value)
  return Number.isInteger(y) && y >= 2000 && y <= 2100 ? y : now.getFullYear()
})

const recentAssets = computed(() => summary.value.assets.slice(0, 6))

const activePercent = computed(() =>
  summary.value.stats.total > 0
    ? Math.round((summary.value.stats.active / summary.value.stats.total) * 100)
    : 0,
)

async function load(force = false) {
  const curVer = getApiCacheVersion()
  if (!force && lastCacheVer === curVer && !loading.value) return
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  error.value = ''
  try {
    const [sumRes, procRes, rcvRes] = await Promise.all([
      api<{ data: AssetSummaryPayload }>('/api/assets/summary'),
      api<{ data: AssetProcurement[] }>('/api/assets/procurements').catch(() => ({ data: [] as AssetProcurement[] })),
      api<{ data: AssetReceiptRecord[] }>('/api/assets/receipts').catch(() => ({ data: [] as AssetReceiptRecord[] })),
    ])
    summary.value = sumRes.data
    procurements.value = procRes.data || []
    receipts.value = rcvRes.data || []
    lastCacheVer = getApiCacheVersion()
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Gagal memuat dashboard aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load(true))
onActivated(() => void load(false))
</script>

<template>
  <div class="dashboard-page">
    <section class="page-intro">
      <div>
        <h2>Dashboard Aset Perusahaan</h2>
        <p>Pantau pengadaan, barang masuk, stok opname keberadaan unit, dan riwayat pembayaran per unit secara terpadu.</p>
      </div>
      <div class="filter-group">
        <label class="year-input-pill" title="Filter tahun grafik">
          <Calendar :size="15" aria-hidden="true" />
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
          <FileText :size="15" aria-hidden="true" /> Laporan PDF
        </button>
        <button type="button" class="secondary-button square" aria-label="Muat ulang data dashboard aset" @click="load(true)">
          <RefreshCw :size="17" :class="{ spinning: loading }" aria-hidden="true" />
        </button>
      </div>
    </section>

    <section class="dash-digest-banner">
      <div class="dash-digest-left">
        <CheckCircle2 :size="18" aria-hidden="true" />
        <p>
          <strong>{{ formatNumber(summary.stats.total) }} unit aset</strong> terdaftar
          (<strong>{{ formatNumber(summary.stats.active) }} aktif / {{ activePercent }}%</strong>,
          <strong>{{ formatNumber(summary.stats.missing || 0) }} hilang</strong>,
          <strong>{{ formatNumber(summary.stats.exited) }} keluar</strong>).
          Pengadaan aktif: <strong>{{ formatNumber(summary.stats.activeProcurements || 0) }} PO</strong> ·
          Arsip kode terpakai: <strong>{{ formatNumber(summary.stats.archivedCodesCount || 0) }}</strong>.
        </p>
      </div>
      <button type="button" class="primary-button xs" @click="router.push({ name: 'assets-receipts', query: { action: 'new' } })">
        <PackagePlus :size="14" aria-hidden="true" /> Barang Masuk Aset
      </button>
    </section>

    <section class="quick-actions-bar">
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-procurements', query: { action: 'new' } })">
        <ShoppingBag :size="16" aria-hidden="true" /> Pengadaan Aset
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-receipts', query: { action: 'new' } })">
        <PackagePlus :size="16" aria-hidden="true" /> Barang Masuk (PO / Langsung)
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-stocktakes', query: { action: 'new' } })">
        <ClipboardCheck :size="16" aria-hidden="true" /> Stok Opname Unit
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-payments' })">
        <ReceiptText :size="16" aria-hidden="true" /> History Pembayaran
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-settings', query: { tab: 'archives' } })">
        <Archive :size="16" aria-hidden="true" /> Arsip Kode ({{ summary.stats.archivedCodesCount || 0 }})
      </button>
      <button type="button" class="quick-chip" @click="router.push({ name: 'assets-out', query: { action: 'exit' } })">
        <LogOut :size="16" aria-hidden="true" /> Aset Keluar
      </button>
    </section>

    <div v-if="error" class="inline-alert">
      <AlertTriangle :size="18" aria-hidden="true" /> {{ error }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <!-- 4 KPI Stat Cards -->
    <section class="stats-grid stats-grid-4">
      <StatCard
        label="Total Aset & Nilai"
        :value="`${formatNumber(summary.stats.total)} unit`"
        :hint="`Nilai perolehan ${formatCurrency(summary.stats.totalAssetValue || 0)}`"
        :icon="Landmark"
        clickable
        @click="router.push({ name: 'assets' })"
      />
      <StatCard
        label="Unit Aktif & Opname"
        :value="`${formatNumber(summary.stats.active)} aktif`"
        :hint="summary.stats.missing > 0 ? `${summary.stats.missing} unit hilang saat opname` : `${summary.stats.totalStocktakes || 0} sesi stok opname tercatat`"
        :value-tone="summary.stats.missing > 0 ? 'amber' : 'teal'"
        :icon="ClipboardCheck"
        clickable
        @click="router.push({ name: 'assets-stocktakes' })"
      />
      <StatCard
        label="History Pembayaran Aset"
        :value="formatCurrency(summary.stats.totalPaidValue || 0)"
        :hint="`${procurements.filter((p) => p.status !== 'cancelled').length} PO · ${receipts.filter((r) => !r.procurement_id).length} Non-PO tercatat`"
        value-tone="teal"
        :icon="Wallet"
        clickable
        @click="router.push({ name: 'assets-payments' })"
      />
      <StatCard
        label="Pengadaan & Aset Keluar"
        :value="`${formatNumber(summary.stats.activeProcurements || 0)} PO aktif`"
        :hint="`Keluar: ${summary.stats.sold} dijual · ${summary.stats.disposed} musnah · ${summary.stats.other_out} lain`"
        :value-tone="summary.stats.disposed > 0 ? 'red' : 'default'"
        :icon="ShoppingBag"
        clickable
        @click="router.push({ name: 'assets-procurements' })"
      />
    </section>

    <!-- Interactive Charts Module -->
    <AssetInteractiveCharts
      :summary="summary"
      :procurements="procurements"
      :receipts="receipts"
      :year="validYear"
    />

    <!-- Recent Assets Table -->
    <section class="panel" style="margin-top:16px;padding:0;overflow:hidden;">
      <div class="panel-header" style="padding:16px 20px;align-items:center;border-bottom:1px solid #e2e6ec;">
        <div>
          <h3>Unit Aset Terbaru Tercatat</h3>
          <p>6 unit terakhir dari barang masuk PO maupun langsung</p>
        </div>
        <RouterLink :to="{ name: 'assets' }" class="secondary-button xs">Lihat Semua Aset</RouterLink>
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kode &amp; Unit Aset</th>
              <th>Sumber &amp; PIC / Lokasi</th>
              <th>Nilai &amp; Pembayaran</th>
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
                    width="34"
                    height="34"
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
                <strong>{{ a.pic }} · {{ a.location }}</strong>
                <div class="table-sub">
                  {{ a.acquisition_source === 'procurement' ? `Via Pengadaan${a.po_number ? ` (${a.po_number})` : ''}` : 'Masuk Langsung (Non-PO)' }}
                </div>
              </td>
              <td style="white-space:nowrap;">
                <strong>{{ formatCurrency(a.purchase_value || 0) }}</strong>
                <div class="table-sub">
                  {{ a.supplier_name || (a.acquisition_source === 'procurement' ? 'Via PO' : 'Langsung') }}
                </div>
              </td>
              <td>{{ formatDate(a.entry_date) }}</td>
              <td>
                <span class="asset-status-pill" :class="a.status">{{ assetStatusLabel(a.status) }}</span>
              </td>
            </tr>
            <tr v-if="!recentAssets.length">
              <td colspan="5">
                <div class="empty-state compact">
                  Belum ada unit aset tercatat. Mulai dari Pengadaan Aset atau Barang Masuk Langsung.
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <AssetPdfExportModal
      :open="showPdfModal"
      :assets="summary.assets as any"
      :categories="summary.categories"
      :locations="summary.locations"
      default-scope="all"
      @close="showPdfModal = false"
    />
  </div>
</template>
