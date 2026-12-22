<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  MapPin,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import StatCard from '@/components/StatCard.vue'
import { api, downloadCsv, formatDate, formatNumber, getApiCacheVersion, invalidateApiCache } from '@/lib/api'
import {
  assetAuditLabel,
  todayIso,
  type AssetAuditResult,
  type AssetCategory,
  type AssetRecord,
  type AssetRefOption,
  type AssetStocktakeRecord,
  type AssetSummaryPayload,
} from '@/lib/asset-helpers'
import { useToast } from '@/composables/useToast'

const route = useRoute()
const router = useRouter()
const toast = useToast()

const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
const finalizing = ref(false)
let lastCacheVer = -1

const stocktakes = ref<AssetStocktakeRecord[]>([])
const assets = ref<AssetRecord[]>([])
const categories = ref<AssetCategory[]>([])
const locations = ref<AssetRefOption[]>([])

const activeTab = ref<'sessions' | 'missing'>('sessions')
const search = ref('')
const statusFilter = ref<'all' | 'completed' | 'pending_review'>('all')
const page = ref(1)
const PAGE_SIZE = 10

// Create/Edit Modal
const showModal = ref(false)
const editingId = ref<string | null>(null)
const modalSearch = ref('')
const modalResultFilter = ref<'all' | AssetAuditResult>('all')

interface AuditDraftLine {
  assetId: string
  code: string
  name: string
  brandType: string | null
  categoryId: string
  expectedLocation: string
  expectedPic: string
  checkResult: AssetAuditResult
  actualLocation: string
  notes: string
}

const form = reactive({
  referenceAt: todayIso(),
  officerName: 'Petugas Opname Aset',
  scopeLocation: 'all',
  scopeCategoryId: 'all',
  notes: '',
  lines: [] as AuditDraftLine[],
})

// Detail Modal
const showDetailModal = ref(false)
const detailRow = ref<AssetStocktakeRecord | null>(null)

watch(
  () => route.query.tab,
  (t) => {
    if (t === 'missing') activeTab.value = 'missing'
  },
  { immediate: true },
)

watch([activeTab, search, statusFilter], () => {
  page.value = 1
})

const locationFilterOptions = computed(() => [
  { value: 'all', label: 'Semua Lokasi' },
  ...locations.value.map((l) => ({ value: l.name, label: l.name })),
])

const moveTargetLocationOptions = computed(() =>
  locations.value
    .filter((l) => l.active)
    .map((l) => ({ value: l.name, label: l.name })),
)

function selectAuditResult(line: AuditDraftLine, result: AssetAuditResult) {
  line.checkResult = result
  if (result === 'moved' && !line.actualLocation) {
    const alt = locations.value.find((l) => l.active && l.name !== line.expectedLocation)
    line.actualLocation = alt?.name || locations.value.find((l) => l.active)?.name || ''
  }
}

const categoryFilterOptions = computed(() => [
  { value: 'all', label: 'Semua Kategori' },
  ...categories.value.map((c) => ({ value: c.id, label: `${c.prefix} : ${c.name}` })),
])

const auditableAssets = computed(() =>
  assets.value.filter((a) => a.status === 'active' || a.status === 'missing'),
)

const missingUnits = computed(() =>
  assets.value.filter((a) => a.status === 'missing'),
)

const filteredSessions = computed(() => {
  const q = search.value.trim().toLowerCase()
  return stocktakes.value.filter((st) => {
    if (statusFilter.value !== 'all' && st.status !== statusFilter.value) return false
    if (!q) return true
    return (
      st.stocktake_no.toLowerCase().includes(q) ||
      st.officer_name.toLowerCase().includes(q) ||
      (st.scope_location || '').toLowerCase().includes(q) ||
      st.items.some((i) => i.asset_code.toLowerCase().includes(q) || i.asset_name.toLowerCase().includes(q))
    )
  })
})

const filteredMissing = computed(() => {
  const q = search.value.trim().toLowerCase()
  return missingUnits.value.filter((a) => {
    if (!q) return true
    return (
      a.code.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      a.pic.toLowerCase().includes(q) ||
      a.location.toLowerCase().includes(q)
    )
  })
})

const pagedSessions = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredSessions.value.slice(start, start + PAGE_SIZE)
})

const pagedMissing = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredMissing.value.slice(start, start + PAGE_SIZE)
})

const stats = computed(() => {
  const completed = stocktakes.value.filter((s) => s.status === 'completed')
  const latest = completed[0] || stocktakes.value[0] || null
  const verifiedCount = assets.value.filter((a) => a.status === 'active' && a.audit_status === 'found').length
  return {
    sessions: stocktakes.value.length,
    completedCount: completed.length,
    missingCount: missingUnits.value.length,
    verifiedCount,
    latestNo: latest?.stocktake_no || '-',
  }
})

const visibleDraftLines = computed(() => {
  const q = modalSearch.value.trim().toLowerCase()
  return form.lines.filter((l) => {
    if (form.scopeLocation !== 'all' && l.expectedLocation !== form.scopeLocation) return false
    if (form.scopeCategoryId !== 'all' && l.categoryId !== form.scopeCategoryId) return false
    if (modalResultFilter.value !== 'all' && l.checkResult !== modalResultFilter.value) return false
    if (!q) return true
    return (
      l.code.toLowerCase().includes(q) ||
      l.name.toLowerCase().includes(q) ||
      l.expectedLocation.toLowerCase().includes(q) ||
      l.expectedPic.toLowerCase().includes(q)
    )
  })
})

const scopedDraftLines = computed(() =>
  form.lines.filter((l) => {
    if (form.scopeLocation !== 'all' && l.expectedLocation !== form.scopeLocation) return false
    if (form.scopeCategoryId !== 'all' && l.categoryId !== form.scopeCategoryId) return false
    return true
  }),
)

const draftSummary = computed(() => {
  let found = 0
  let missing = 0
  let damaged = 0
  let moved = 0
  for (const l of scopedDraftLines.value) {
    if (l.checkResult === 'found') found += 1
    else if (l.checkResult === 'missing') missing += 1
    else if (l.checkResult === 'damaged') damaged += 1
    else if (l.checkResult === 'moved') moved += 1
  }
  return { total: scopedDraftLines.value.length, found, missing, damaged, moved }
})

async function load(force = false) {
  const curVer = getApiCacheVersion()
  if (!force && lastCacheVer === curVer && !loading.value) return
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  loadError.value = ''
  try {
    const [soRes, sumRes] = await Promise.all([
      api<{ data: AssetStocktakeRecord[] }>('/api/assets/stocktakes'),
      api<{ data: AssetSummaryPayload }>('/api/assets/summary'),
    ])
    stocktakes.value = soRes.data || []
    assets.value = sumRes.data.assets || []
    categories.value = sumRes.data.categories || []
    locations.value = sumRes.data.locations || []
    lastCacheVer = getApiCacheVersion()

    if (route.query.action === 'new') {
      openCreate()
      void router.replace({ name: 'assets-stocktakes' })
    }
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Gagal memuat data stok opname aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load(true))
onActivated(() => void load(false))

function openCreate() {
  if (!auditableAssets.value.length) {
    toast.error('Belum ada unit aset aktif yang dapat dilakukan stok opname.')
    return
  }
  editingId.value = null
  form.referenceAt = todayIso()
  form.officerName = 'Petugas Opname Aset'
  form.scopeLocation = 'all'
  form.scopeCategoryId = 'all'
  form.notes = ''
  modalSearch.value = ''
  modalResultFilter.value = 'all'
  form.lines = auditableAssets.value.map((a) => ({
    assetId: a.id,
    code: a.code,
    name: a.name,
    brandType: a.brand_type,
    categoryId: a.category_id,
    expectedLocation: a.location,
    expectedPic: a.pic,
    checkResult: a.status === 'missing' ? 'missing' : 'found',
    actualLocation: '',
    notes: '',
  }))
  showModal.value = true
}

function openEdit(st: AssetStocktakeRecord) {
  editingId.value = st.id
  form.referenceAt = st.reference_at || todayIso()
  form.officerName = st.officer_name
  form.scopeLocation = st.scope_location || 'all'
  form.scopeCategoryId = st.scope_category_id || 'all'
  form.notes = st.notes || ''
  modalSearch.value = ''
  modalResultFilter.value = 'all'
  const assetById = new Map(assets.value.map((a) => [a.id, a]))
  form.lines = st.items.map((it) => {
    const live = assetById.get(it.asset_id)
    return {
      assetId: it.asset_id,
      code: it.asset_code,
      name: it.asset_name,
      brandType: live?.brand_type || null,
      categoryId: live?.category_id || '',
      expectedLocation: it.expected_location,
      expectedPic: it.expected_pic,
      checkResult: it.check_result,
      actualLocation: it.actual_location || '',
      notes: it.notes || '',
    }
  })
  showModal.value = true
}

function markAllVisible(result: AssetAuditResult) {
  for (const l of visibleDraftLines.value) {
    l.checkResult = result
  }
}

async function submit(finalizeNow: boolean) {
  const itemsToSave = scopedDraftLines.value
  if (!itemsToSave.length) {
    toast.error('Tidak ada unit aset dalam ruang lingkup opname yang dipilih.')
    return
  }
  const missingMoveLoc = itemsToSave.find((l) => l.checkResult === 'moved' && !l.actualLocation.trim())
  if (missingMoveLoc) {
    toast.error(`Pilih lokasi tujuan pindah untuk unit ${missingMoveLoc.code} (${missingMoveLoc.name}).`)
    return
  }
  saving.value = true
  try {
    const payload = {
      officerName: form.officerName.trim(),
      referenceAt: form.referenceAt,
      scopeLocation: form.scopeLocation === 'all' ? null : form.scopeLocation,
      scopeCategoryId: form.scopeCategoryId === 'all' ? null : form.scopeCategoryId,
      notes: form.notes.trim() || null,
      finalizeNow,
      items: itemsToSave.map((l) => ({
        assetId: l.assetId,
        checkResult: l.checkResult,
        actualLocation: l.checkResult === 'moved' ? (l.actualLocation.trim() || null) : null,
        notes: l.notes.trim() || null,
      })),
    }

    const res = editingId.value
      ? await api<{ message?: string }>(`/api/assets/stocktakes/${editingId.value}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      : await api<{ message?: string }>('/api/assets/stocktakes', {
          method: 'POST',
          body: JSON.stringify(payload),
        })

    showModal.value = false
    toast.success(res.message || 'Stok opname aset tersimpan')
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menyimpan stok opname aset')
  } finally {
    saving.value = false
  }
}

async function finalizeSession(st: AssetStocktakeRecord) {
  if (!window.confirm(`Finalisasi ${st.stocktake_no}? Unit berstatus "Hilang" akan otomatis ditandai Hilang pada Daftar Aset.`)) return
  finalizing.value = true
  try {
    await api(`/api/assets/stocktakes/${st.id}/finalize`, { method: 'POST' })
    showDetailModal.value = false
    toast.success(`Sesi ${st.stocktake_no} difinalisasi & status unit diperbarui`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal memfinalisasi opname')
  } finally {
    finalizing.value = false
  }
}

async function restoreMissingUnit(a: AssetRecord) {
  if (!window.confirm(`Tandai unit ${a.code} (${a.name}) sudah ditemukan dan kembalikan ke status Aktif?`)) return
  try {
    await api(`/api/assets/${a.id}/restore`, { method: 'POST' })
    toast.success(`Unit ${a.code} dikembalikan ke status Aktif`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal memperbarui status unit')
  }
}

async function removeSession(st: AssetStocktakeRecord) {
  if (!window.confirm(`Hapus riwayat sesi ${st.stocktake_no}?`)) return
  try {
    await api(`/api/assets/stocktakes/${st.id}`, { method: 'DELETE' })
    toast.success(`Sesi ${st.stocktake_no} dihapus`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menghapus sesi opname')
  }
}

function exportSessionCsv(st: AssetStocktakeRecord) {
  downloadCsv(
    `stok-opname-aset-${st.stocktake_no}.csv`,
    ['No. Opname', 'Tanggal', 'Petugas', 'Kode Unit', 'Nama Aset', 'Lokasi Tercatat', 'PIC', 'Hasil Pemeriksaan', 'Lokasi Aktual', 'Catatan'],
    st.items.map((it) => [
      st.stocktake_no,
      st.reference_at,
      st.officer_name,
      it.asset_code,
      it.asset_name,
      it.expected_location,
      it.expected_pic,
      assetAuditLabel(it.check_result),
      it.actual_location || '-',
      it.notes || '-',
    ]),
  )
  toast.success(`Laporan ${st.stocktake_no} diunduh (CSV)`)
}
</script>

<template>
  <div>
    <section class="page-intro">
      <div>
        <h2>Stok Opname Aset</h2>
        <p>Verifikasi keberadaan fisik setiap unit aset secara berkala untuk memastikan unit ada, rusak, pindah lokasi, atau hilang.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Segarkan data stok opname" @click="load(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" aria-hidden="true" />
        </button>
        <button type="button" class="primary-button" @click="openCreate">
          <Plus :size="16" aria-hidden="true" /> Mulai Stok Opname Aset
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" aria-hidden="true" /> {{ loadError }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <section class="stats-grid stats-grid-4">
      <StatCard
        label="Total Sesi Opname"
        :value="`${formatNumber(stats.sessions)} sesi`"
        :hint="`Sesi terakhir: ${stats.latestNo}`"
        :icon="ClipboardCheck"
        clickable
        @click="activeTab = 'sessions'"
      />
      <StatCard
        label="Unit Terverifikasi Ada"
        :value="`${formatNumber(stats.verifiedCount)} unit`"
        hint="Lolos cek fisik pada opname terakhir"
        value-tone="teal"
        :icon="CheckCircle2"
      />
      <StatCard
        label="Unit Tidak Ada / Hilang"
        :value="`${formatNumber(stats.missingCount)} unit`"
        hint="Klik untuk lihat daftar unit hilang"
        :value-tone="stats.missingCount > 0 ? 'red' : 'default'"
        :icon="AlertTriangle"
        clickable
        @click="activeTab = 'missing'"
      />
      <StatCard
        label="Total Unit Aktif Diaudit"
        :value="`${formatNumber(auditableAssets.length)} unit`"
        hint="Total aset aktif & hilang saat ini"
        :icon="MapPin"
      />
    </section>

    <section class="panel data-panel">
      <div class="record-tabs">
        <button type="button" :class="{ active: activeTab === 'sessions' }" @click="activeTab = 'sessions'">
          Riwayat Sesi Opname ({{ stocktakes.length }})
        </button>
        <button type="button" :class="{ active: activeTab === 'missing' }" @click="activeTab = 'missing'">
          Daftar Unit Hilang ({{ missingUnits.length }})
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" aria-hidden="true" />
          <input
            v-model="search"
            :placeholder="activeTab === 'missing' ? 'Cari kode atau nama unit hilang...' : 'Cari no. opname, petugas, lokasi, kode unit...'"
          />
        </label>
        <ModernSelect
          v-if="activeTab === 'sessions'"
          v-model="statusFilter"
          :options="[
            { value: 'all', label: 'Semua Status' },
            { value: 'completed', label: 'Selesai Difinalisasi' },
            { value: 'pending_review', label: 'Draft / Review' },
          ]"
          compact
        />
        <button v-if="search || statusFilter !== 'all'" type="button" class="secondary-button xs" @click="() => { search = ''; statusFilter = 'all' }">
          <RotateCcw :size="13" aria-hidden="true" /> Reset
        </button>
      </div>

      <!-- TAB 1: SESSIONS -->
      <div v-if="activeTab === 'sessions'" class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat riwayat stok opname aset...</div>
        <div v-else-if="!pagedSessions.length" class="empty-state compact">
          <ClipboardCheck :size="28" aria-hidden="true" />
          <strong>Belum ada sesi stok opname aset.</strong>
          <span>Klik "Mulai Stok Opname Aset" untuk memeriksa keberadaan fisik seluruh unit aset.</span>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>No. &amp; Tanggal Opname</th>
              <th>Petugas &amp; Ruang Lingkup</th>
              <th>Hasil Cek Fisik</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="st in pagedSessions" :key="st.id">
              <td style="white-space:nowrap;">
                <strong>{{ st.stocktake_no }}</strong>
                <div class="table-sub">{{ formatDate(st.reference_at) }}</div>
              </td>
              <td>
                <strong>{{ st.officer_name }}</strong>
                <div class="table-sub">
                  {{ st.scope_location || 'Semua Lokasi' }} · {{ st.scope_category_name || 'Semua Kategori' }}
                </div>
              </td>
              <td>
                <div class="audit-pill-row">
                  <span class="audit-chip found">Ada: {{ st.summary.found }}</span>
                  <span v-if="st.summary.missing > 0" class="audit-chip missing">Hilang: {{ st.summary.missing }}</span>
                  <span v-if="st.summary.damaged > 0" class="audit-chip damaged">Rusak: {{ st.summary.damaged }}</span>
                  <span v-if="st.summary.moved > 0" class="audit-chip moved">Pindah: {{ st.summary.moved }}</span>
                </div>
                <div class="table-sub">Total {{ st.summary.total }} unit diperiksa</div>
              </td>
              <td>
                <span class="status-pill" :class="st.status === 'completed' ? 'safe' : 'low'">
                  {{ st.status === 'completed' ? 'Selesai' : 'Draft Review' }}
                </span>
              </td>
              <td>
                <div class="row-actions">
                  <button
                    v-if="st.status !== 'completed'"
                    type="button"
                    class="secondary-button xs"
                    :disabled="finalizing"
                    @click="finalizeSession(st)"
                  >
                    <CheckCircle2 :size="13" aria-hidden="true" /> Finalisasi
                  </button>
                  <button type="button" class="icon-button" title="Lihat rincian cek fisik" aria-label="Detail opname" @click="() => { detailRow = st; showDetailModal = true }">
                    <Eye :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button" title="Unduh CSV" aria-label="Export CSV opname" @click="exportSessionCsv(st)">
                    <Download :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button" title="Ubah hasil cek" aria-label="Ubah sesi opname" @click="openEdit(st)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus sesi" aria-label="Hapus sesi opname" @click="removeSession(st)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- TAB 2: MISSING UNITS -->
      <div v-else class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat daftar unit hilang...</div>
        <div v-else-if="!pagedMissing.length" class="empty-state compact">
          <CheckCircle2 :size="28" aria-hidden="true" style="color:#0b7d72;" />
          <strong>Tidak ada unit aset yang berstatus Hilang.</strong>
          <span>Seluruh unit aset aktif terpantau lengkap pada pemeriksaan terakhir.</span>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>Kode &amp; Unit Hilang</th>
              <th>PIC &amp; Lokasi Terakhir</th>
              <th>Opname Terakhir</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in pagedMissing" :key="a.id">
              <td>
                <div class="asset-item-cell">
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
              <td>{{ a.last_audited_at ? formatDate(a.last_audited_at) : '-' }}</td>
              <td>
                <div class="row-actions">
                  <button type="button" class="secondary-button xs" @click="restoreMissingUnit(a)">
                    <CheckCircle2 :size="13" aria-hidden="true" /> Tandai Ditemukan
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar
        v-model:page="page"
        :total-items="activeTab === 'sessions' ? filteredSessions.length : filteredMissing.length"
        :page-size="PAGE_SIZE"
      />
    </section>

    <!-- Create / Edit Stocktake Modal -->
    <BaseModal
      :open="showModal"
      :title="editingId ? 'Ubah Stok Opname Aset' : 'Sesi Stok Opname Aset Baru'"
      subtitle="Periksa keberadaan fisik setiap unit: Ada, Hilang, Rusak, atau Pindah Lokasi."
      size="xl"
      @close="showModal = false"
    >
      <div class="modal-form asset-modal-form">
        <div class="form-grid-4">
          <label class="field">
            <span>Tanggal Opname *</span>
            <input v-model="form.referenceAt" type="date" required />
          </label>
          <label class="field">
            <span>Petugas Pemeriksa *</span>
            <input v-model="form.officerName" required placeholder="Nama petugas opname" />
          </label>
          <div class="field">
            <span>Lingkup Lokasi</span>
            <ModernSelect v-model="form.scopeLocation" :options="locationFilterOptions" searchable />
          </div>
          <div class="field">
            <span>Lingkup Kategori</span>
            <ModernSelect v-model="form.scopeCategoryId" :options="categoryFilterOptions" searchable />
          </div>
        </div>

        <div class="audit-live-strip">
          <div class="audit-pill-row">
            <span class="audit-chip total">Target: {{ draftSummary.total }} unit</span>
            <span class="audit-chip found">Ada: {{ draftSummary.found }}</span>
            <span class="audit-chip missing">Hilang: {{ draftSummary.missing }}</span>
            <span class="audit-chip damaged">Rusak: {{ draftSummary.damaged }}</span>
            <span class="audit-chip moved">Pindah: {{ draftSummary.moved }}</span>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button type="button" class="secondary-button xs" @click="markAllVisible('found')">Tandai Semua Ada</button>
          </div>
        </div>

        <div class="table-toolbar" style="padding:0;">
          <label class="search-field" style="flex:1;">
            <Search :size="15" aria-hidden="true" />
            <input v-model="modalSearch" placeholder="Cari kode (A-001), nama unit, PIC, lokasi..." />
          </label>
          <ModernSelect
            v-model="modalResultFilter"
            :options="[
              { value: 'all', label: 'Semua Hasil' },
              { value: 'found', label: 'Ada / Sesuai' },
              { value: 'missing', label: 'Tidak Ada / Hilang' },
              { value: 'damaged', label: 'Ada (Rusak)' },
              { value: 'moved', label: 'Pindah Lokasi' },
            ]"
            compact
          />
        </div>

        <div class="table-wrap" style="max-height:360px;overflow-y:auto;border:1px solid #e2e6ec;border-radius:8px;">
          <table>
            <thead>
              <tr>
                <th>Unit Aset</th>
                <th>Lokasi &amp; PIC Tercatat</th>
                <th>Hasil Pemeriksaan Fisik</th>
                <th>Lokasi Aktual / Catatan</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="l in visibleDraftLines" :key="l.assetId">
                <td>
                  <div class="asset-item-cell">
                    <span class="asset-code-pill xs">{{ l.code }}</span>
                    <div>
                      <strong>{{ l.name }}</strong>
                      <div class="table-sub">{{ l.brandType || '-' }}</div>
                    </div>
                  </div>
                </td>
                <td>
                  <strong>{{ l.expectedLocation }}</strong>
                  <div class="table-sub">{{ l.expectedPic }}</div>
                </td>
                <td>
                  <div class="audit-btn-group" role="group" :aria-label="`Status fisik ${l.code}`">
                    <button
                      type="button"
                      class="audit-choice-btn found"
                      :class="{ active: l.checkResult === 'found' }"
                      @click="selectAuditResult(l, 'found')"
                    >
                      Ada
                    </button>
                    <button
                      type="button"
                      class="audit-choice-btn missing"
                      :class="{ active: l.checkResult === 'missing' }"
                      @click="selectAuditResult(l, 'missing')"
                    >
                      Hilang
                    </button>
                    <button
                      type="button"
                      class="audit-choice-btn damaged"
                      :class="{ active: l.checkResult === 'damaged' }"
                      @click="selectAuditResult(l, 'damaged')"
                    >
                      Rusak
                    </button>
                    <button
                      type="button"
                      class="audit-choice-btn moved"
                      :class="{ active: l.checkResult === 'moved' }"
                      @click="selectAuditResult(l, 'moved')"
                    >
                      Pindah
                    </button>
                  </div>
                </td>
                <td style="min-width:220px;">
                  <div v-if="l.checkResult === 'moved'" style="margin-bottom:5px;">
                    <ModernSelect
                      v-model="l.actualLocation"
                      :options="moveTargetLocationOptions"
                      placeholder="Pilih lokasi tujuan pindah..."
                      compact
                      searchable
                    />
                  </div>
                  <input
                    v-model="l.notes"
                    class="inline-table-input"
                    :placeholder="l.checkResult === 'missing' ? 'Alasan / kronologi hilang...' : l.checkResult === 'moved' ? 'Catatan pindah lokasi (opsional)' : 'Catatan kondisi (opsional)'"
                  />
                </td>
              </tr>
              <tr v-if="!visibleDraftLines.length">
                <td colspan="4"><div class="empty-state compact">Tidak ada unit aset yang cocok dengan filter.</div></td>
              </tr>
            </tbody>
          </table>
        </div>

        <label class="field">
          <span>Catatan Sesi Opname</span>
          <textarea v-model="form.notes" rows="2" placeholder="Ringkasan pemeriksaan atau tindak lanjut..." />
        </label>
      </div>

      <template #footer>
        <button type="button" class="secondary-button" :disabled="saving" @click="showModal = false">Batal</button>
        <button type="button" class="secondary-button" :disabled="saving || !scopedDraftLines.length" @click="submit(false)">
          <Save :size="15" aria-hidden="true" /> Simpan Draft
        </button>
        <button type="button" class="primary-button" :disabled="saving || !scopedDraftLines.length" @click="submit(true)">
          <CheckCircle2 :size="15" aria-hidden="true" /> {{ saving ? 'Menyimpan...' : 'Simpan & Finalisasi' }}
        </button>
      </template>
    </BaseModal>

    <!-- Detail Modal -->
    <BaseModal
      :open="showDetailModal"
      :title="detailRow ? `Rincian Opname ${detailRow.stocktake_no}` : 'Rincian Stok Opname'"
      size="lg"
      @close="showDetailModal = false"
    >
      <div v-if="detailRow" class="detail-stack">
        <div class="asset-info-grid">
          <div class="asset-info-cell">
            <small>No. Opname &amp; Tanggal</small>
            <strong>{{ detailRow.stocktake_no }} · {{ formatDate(detailRow.reference_at) }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Petugas</small>
            <strong>{{ detailRow.officer_name }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Ruang Lingkup</small>
            <strong>{{ detailRow.scope_location || 'Semua Lokasi' }} · {{ detailRow.scope_category_name || 'Semua Kategori' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Ringkasan</small>
            <strong>Ada {{ detailRow.summary.found }} · Hilang {{ detailRow.summary.missing }} · Rusak {{ detailRow.summary.damaged }} · Pindah {{ detailRow.summary.moved }}</strong>
          </div>
        </div>

        <div class="table-wrap" style="max-height:360px;overflow-y:auto;">
          <table>
            <thead>
              <tr>
                <th>Unit</th>
                <th>Lokasi Tercatat</th>
                <th>Hasil Fisik</th>
                <th>Catatan</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="it in detailRow.items" :key="it.id">
                <td>
                  <span class="asset-code-pill xs">{{ it.asset_code }}</span>
                  <strong style="margin-left:6px;">{{ it.asset_name }}</strong>
                </td>
                <td>{{ it.expected_location }} ({{ it.expected_pic }})</td>
                <td>
                  <span class="audit-chip" :class="it.check_result">{{ assetAuditLabel(it.check_result) }}</span>
                </td>
                <td>
                  <span v-if="it.actual_location">Pindah ke: <strong>{{ it.actual_location }}</strong>. </span>
                  {{ it.notes || '-' }}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <template v-if="detailRow" #footer>
        <button type="button" class="secondary-button" @click="exportSessionCsv(detailRow)">
          <Download :size="14" aria-hidden="true" /> Export CSV
        </button>
        <button
          v-if="detailRow.status !== 'completed'"
          type="button"
          class="primary-button"
          :disabled="finalizing"
          @click="finalizeSession(detailRow)"
        >
          <CheckCircle2 :size="14" aria-hidden="true" /> Finalisasi Sekarang
        </button>
      </template>
    </BaseModal>
  </div>
</template>
