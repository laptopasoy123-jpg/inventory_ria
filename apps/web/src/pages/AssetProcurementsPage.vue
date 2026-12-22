<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Edit3,
  Eye,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShoppingBag,
  Trash2,
  XCircle,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import CurrencyInput from '@/components/CurrencyInput.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import StatCard from '@/components/StatCard.vue'
import { api, formatCurrency, formatDate, formatNumber, getApiCacheVersion, invalidateApiCache } from '@/lib/api'
import {
  assetProcurementStatusLabel,
  todayIso,
  type AssetCategory,
  type AssetDepartment,
  type AssetItemName,
  type AssetProcurement,
  type AssetRefOption,
  type AssetSummaryPayload,
  type AssetSupplier,
} from '@/lib/asset-helpers'
import { useToast } from '@/composables/useToast'
import { useMasterStore } from '@/stores/master'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const master = useMasterStore()

const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
let lastCacheVer = -1

const rows = ref<AssetProcurement[]>([])
const categories = ref<AssetCategory[]>([])
const itemNames = ref<AssetItemName[]>([])
const locations = ref<AssetRefOption[]>([])
const pics = ref<AssetRefOption[]>([])
const departments = ref<AssetDepartment[]>([])
const assetSuppliers = ref<AssetSupplier[]>([])

// Filters
const statusFilter = ref('all')
const search = ref('')
const fundingFilter = ref('all')
const page = ref(1)
const PAGE_SIZE = 10

// Create/Edit modal
const showModal = ref(false)
const editingId = ref<string | null>(null)
const form = reactive({
  procurementDate: todayIso(),
  expectedDate: '',
  prNumber: '',
  poNumber: '',
  vendorType: '' as '' | 'supplier' | 'online_shop',
  supplierId: '',
  departmentName: '',
  reason: '',
  fundingSource: '' as '' | 'company' | 'advanced',
  paymentMethod: '' as '' | 'cash' | 'transfer',
  funderId: '',
  notes: '',
  items: [] as Array<{
    id?: string
    categoryId: string
    name: string
    brandType: string
    orderedQuantity: number
    unitPrice: number
    pic: string
    location: string
    notes: string
  }>,
})

// Detail modal
const showDetailModal = ref(false)
const detailRow = ref<AssetProcurement | null>(null)

// Cancel modal
const showCancelModal = ref(false)
const cancelTarget = ref<AssetProcurement | null>(null)
const cancelNote = ref('')
const cancelling = ref(false)

const categoryOptions = computed(() =>
  categories.value
    .filter((c) => c.active)
    .map((c) => ({ value: c.id, label: `${c.prefix} : ${c.name}` })),
)

const itemNameOptions = computed(() => {
  const list = itemNames.value
    .filter((i) => i.active)
    .map((i) => ({
      value: i.name,
      label: i.name,
      badge: i.asset_categories ? `${i.asset_categories.prefix} · ${i.asset_categories.name}` : undefined,
    }))
  for (const it of form.items) {
    if (it.name && !list.some((o) => o.value === it.name)) {
      list.unshift({ value: it.name, label: it.name, badge: undefined })
    }
  }
  return list
})

const picOptions = computed(() =>
  pics.value.filter((p) => p.active).map((p) => ({ value: p.name, label: p.name })),
)

const locationOptions = computed(() =>
  locations.value.filter((l) => l.active).map((l) => ({ value: l.name, label: l.name })),
)

const departmentOptions = computed(() => {
  const opts = departments.value
    .filter((d) => d.active)
    .map((d) => ({ value: d.name, label: d.name, sublabel: d.code }))
  if (form.departmentName && !opts.some((o) => o.value === form.departmentName)) {
    opts.push({ value: form.departmentName, label: form.departmentName, sublabel: '' })
  }
  return opts
})

const filteredModalSuppliers = computed(() => {
  if (!form.vendorType) return assetSuppliers.value.filter((s) => s.active)
  return assetSuppliers.value.filter(
    (s) => s.active && (s.vendor_type || 'supplier') === form.vendorType,
  )
})

const supplierSelectOptions = computed(() =>
  filteredModalSuppliers.value.map((s) => ({
    value: s.id,
    label: s.name,
    sublabel: s.contact_name || s.address || undefined,
    badge: !form.vendorType ? (s.vendor_type === 'online_shop' ? 'Toko Online' : 'Supplier') : s.code,
  })),
)

const funderOptions = computed(() =>
  master.funders.map((f) => ({ value: f.id, label: f.name, sublabel: f.notes || undefined })),
)

const statusFilterOptions = [
  { value: 'all', label: 'Semua Status' },
  { value: 'ordered', label: 'Dipesan' },
  { value: 'partial', label: 'Diterima Sebagian' },
  { value: 'completed', label: 'Selesai Diterima' },
  { value: 'cancelled', label: 'Dibatalkan' },
]

const fundingFilterOptions = [
  { value: 'all', label: 'Semua Sumber Dana' },
  { value: 'company', label: 'Dana Perusahaan' },
  { value: 'advanced', label: 'Talangan' },
]

watch(() => form.vendorType, () => {
  if (!filteredModalSuppliers.value.some((s) => s.id === form.supplierId)) {
    form.supplierId = ''
  }
})

watch([statusFilter, search, fundingFilter], () => {
  page.value = 1
})

function onItemNamePicked(idx: number, pickedName: string) {
  const line = form.items[idx]
  if (!line) return
  line.name = pickedName
  const meta = itemNames.value.find((i) => i.name === pickedName)
  if (meta?.category_id) {
    line.categoryId = meta.category_id
  }
}

const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  return rows.value.filter((r) => {
    if (statusFilter.value !== 'all' && r.status !== statusFilter.value) return false
    if (fundingFilter.value !== 'all' && r.funding_source !== fundingFilter.value) return false
    if (!q) return true
    return (
      r.procurement_no.toLowerCase().includes(q) ||
      (r.po_number || '').toLowerCase().includes(q) ||
      r.supplier_name.toLowerCase().includes(q) ||
      r.reason.toLowerCase().includes(q) ||
      r.items.some((it) => it.name.toLowerCase().includes(q))
    )
  })
})

const pagedRows = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredRows.value.slice(start, start + PAGE_SIZE)
})

const stats = computed(() => {
  const active = rows.value.filter((r) => r.status === 'ordered' || r.status === 'partial')
  const completed = rows.value.filter((r) => r.status === 'completed')
  const totalBudget = rows.value
    .filter((r) => r.status !== 'cancelled')
    .reduce((s, r) => s + Number(r.total_amount || 0), 0)
  const pendingUnits = active.reduce((s, r) => s + Math.max(0, r.total_ordered - r.total_received), 0)
  return {
    total: rows.value.length,
    activeCount: active.length,
    completedCount: completed.length,
    totalBudget,
    pendingUnits,
  }
})

const formGrandTotal = computed(() =>
  form.items.reduce((s, it) => s + Number(it.orderedQuantity || 0) * Number(it.unitPrice || 0), 0),
)

async function load(force = false) {
  const curVer = getApiCacheVersion()
  if (!force && lastCacheVer === curVer && !loading.value) return
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  loadError.value = ''
  try {
    const [procRes, sumRes] = await Promise.all([
      api<{ data: AssetProcurement[] }>('/api/assets/procurements'),
      api<{ data: AssetSummaryPayload }>('/api/assets/summary'),
      master.refresh(false).catch(() => {}),
    ])
    rows.value = procRes.data || []
    categories.value = sumRes.data.categories || []
    itemNames.value = sumRes.data.itemNames || []
    locations.value = sumRes.data.locations || []
    pics.value = sumRes.data.pics || []
    departments.value = sumRes.data.departments || []
    assetSuppliers.value = sumRes.data.suppliers || []
    lastCacheVer = getApiCacheVersion()

    if (route.query.action === 'new') {
      openCreate()
      void router.replace({ name: 'assets-procurements' })
    }
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Gagal memuat data pengadaan aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load(true))
onActivated(() => void load(false))

function addItemLine() {
  form.items.push({
    categoryId: '',
    name: '',
    brandType: '',
    orderedQuantity: 1,
    unitPrice: 0,
    pic: '',
    location: '',
    notes: '',
  })
}

function removeItemLine(idx: number) {
  if (form.items.length <= 1) return
  form.items.splice(idx, 1)
}

function openCreate() {
  editingId.value = null
  form.procurementDate = todayIso()
  form.expectedDate = ''
  form.prNumber = ''
  form.poNumber = ''
  form.vendorType = ''
  form.supplierId = ''
  form.departmentName = ''
  form.reason = ''
  form.fundingSource = ''
  form.paymentMethod = ''
  form.funderId = ''
  form.notes = ''
  form.items = []
  addItemLine()
  showModal.value = true
}

function openEdit(row: AssetProcurement) {
  editingId.value = row.id
  form.procurementDate = row.procurement_date || todayIso()
  form.expectedDate = row.expected_date || ''
  form.prNumber = row.pr_number || ''
  form.poNumber = row.po_number || ''
  form.vendorType = row.vendor_type || 'supplier'
  const matchedSup =
    assetSuppliers.value.find((s) => s.id === row.supplier_id) ||
    assetSuppliers.value.find((s) => s.name.toLowerCase() === row.supplier_name.toLowerCase())
  form.supplierId = matchedSup?.id || ''
  form.departmentName = row.department_name || ''
  form.reason = row.reason
  form.fundingSource = row.funding_source || 'company'
  form.paymentMethod = row.payment_method || 'transfer'
  form.funderId = row.funder_id || master.funders.find((f) => f.name === row.funder_name)?.id || ''
  form.notes = row.notes || ''
  form.items = row.items.map((it) => ({
    id: it.id,
    categoryId: it.category_id,
    name: it.name,
    brandType: (it.brand_type || '').toUpperCase(),
    orderedQuantity: Number(it.ordered_quantity || 1),
    unitPrice: Number(it.unit_price || 0),
    pic: it.pic || '',
    location: it.location || '',
    notes: it.notes || '',
  }))
  showModal.value = true
}

async function submit() {
  if (!form.vendorType) {
    toast.error('Pilih Jenis Vendor terlebih dahulu.')
    return
  }
  const chosenSup = assetSuppliers.value.find((s) => s.id === form.supplierId)
  if (!chosenSup) {
    toast.error('Pilih Supplier / Toko Online terlebih dahulu (tambah di Pengaturan Aset jika belum ada).')
    return
  }
  if (!form.fundingSource) {
    toast.error('Pilih Sumber Dana terlebih dahulu.')
    return
  }
  if (!form.paymentMethod) {
    toast.error('Pilih Metode Pembayaran terlebih dahulu.')
    return
  }
  if (!form.items.length || form.items.some((it) => !it.categoryId || !it.name.trim())) {
    toast.error('Lengkapi nama barang dan kategori pada setiap baris item.')
    return
  }
  const chosenFunder = form.fundingSource === 'advanced' ? master.funders.find((f) => f.id === form.funderId) : null
  if (form.fundingSource === 'advanced' && !chosenFunder) {
    toast.error('Pilih pihak penalang terlebih dahulu.')
    return
  }
  saving.value = true
  try {
    const payload = {
      procurementDate: form.procurementDate,
      expectedDate: form.expectedDate || null,
      prNumber: form.prNumber.trim() || null,
      poNumber: form.poNumber.trim() || null,
      supplierId: chosenSup.id,
      supplierName: chosenSup.name,
      vendorType: form.vendorType,
      departmentName: form.departmentName.trim() || null,
      reason: form.reason.trim(),
      fundingSource: form.fundingSource,
      paymentMethod: form.paymentMethod,
      funderId: chosenFunder?.id || null,
      funderName: chosenFunder?.name || null,
      notes: form.notes.trim() || null,
      items: form.items.map((it) => ({
        id: it.id,
        categoryId: it.categoryId,
        name: it.name.trim(),
        brandType: it.brandType.trim().toUpperCase() || null,
        orderedQuantity: Number(it.orderedQuantity || 1),
        unitPrice: Number(it.unitPrice || 0),
        pic: it.pic.trim() || null,
        location: it.location.trim() || null,
        notes: it.notes.trim() || null,
      })),
    }

    const res = editingId.value
      ? await api<{ message?: string }>(`/api/assets/procurements/${editingId.value}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      : await api<{ message?: string }>('/api/assets/procurements', {
          method: 'POST',
          body: JSON.stringify(payload),
        })

    showModal.value = false
    toast.success(res.message || 'Pengadaan aset tersimpan')
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menyimpan pengadaan aset')
  } finally {
    saving.value = false
  }
}

function goReceive(row: AssetProcurement) {
  void router.push({ name: 'assets-receipts', query: { action: 'receive', procurementId: row.id } })
}

function openCancel(row: AssetProcurement) {
  cancelTarget.value = row
  cancelNote.value = ''
  showCancelModal.value = true
}

async function confirmCancel() {
  if (!cancelTarget.value) return
  cancelling.value = true
  try {
    await api(`/api/assets/procurements/${cancelTarget.value.id}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'cancelled', cancelNote: cancelNote.value.trim() || undefined }),
    })
    showCancelModal.value = false
    toast.success(`Pengadaan ${cancelTarget.value.procurement_no} dibatalkan`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal membatalkan pengadaan')
  } finally {
    cancelling.value = false
  }
}

async function removeRow(row: AssetProcurement) {
  if (!window.confirm(`Hapus pengadaan ${row.procurement_no} secara permanen?`)) return
  try {
    await api(`/api/assets/procurements/${row.id}`, { method: 'DELETE' })
    toast.success(`Pengadaan ${row.procurement_no} dihapus`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menghapus pengadaan')
  }
}
</script>

<template>
  <div>
    <section class="page-intro">
      <div>
        <h2>Pengadaan Aset</h2>
        <p>Buat rencana pembelian &amp; PO aset perusahaan sebelum unit diterima ke Barang Masuk Aset.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Segarkan data pengadaan aset" @click="load(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" aria-hidden="true" />
        </button>
        <button type="button" class="secondary-button" @click="router.push({ name: 'assets-receipts', query: { action: 'new' } })">
          <PackagePlus :size="15" aria-hidden="true" /> Masuk Langsung (Non-PO)
        </button>
        <button type="button" class="primary-button" @click="openCreate">
          <Plus :size="16" aria-hidden="true" /> Buat Pengadaan Aset
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" aria-hidden="true" /> {{ loadError }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <section class="stats-grid stats-grid-4">
      <StatCard
        label="Total Pengadaan"
        :value="`${formatNumber(stats.total)} PO`"
        hint="Seluruh dokumen pengadaan aset"
        :icon="ShoppingBag"
        clickable
        @click="statusFilter = 'all'"
      />
      <StatCard
        label="Menunggu Penerimaan"
        :value="`${formatNumber(stats.activeCount)} PO`"
        :hint="`${formatNumber(stats.pendingUnits)} unit belum diterima`"
        value-tone="amber"
        :icon="PackagePlus"
        clickable
        @click="statusFilter = 'ordered'"
      />
      <StatCard
        label="Selesai Diterima"
        :value="`${formatNumber(stats.completedCount)} PO`"
        hint="Seluruh unit sudah masuk Daftar Aset"
        value-tone="teal"
        :icon="CheckCircle2"
        clickable
        @click="statusFilter = 'completed'"
      />
      <StatCard
        label="Total Nilai Pengadaan"
        :value="formatCurrency(stats.totalBudget)"
        hint="Tercatat otomatis di History Pembayaran"
        :icon="ShoppingBag"
      />
    </section>

    <section class="panel data-panel">
      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" aria-hidden="true" />
          <input v-model="search" placeholder="Cari no. pengadaan, PO, supplier, nama aset..." />
        </label>
        <ModernSelect v-model="statusFilter" :options="statusFilterOptions" compact />
        <ModernSelect v-model="fundingFilter" :options="fundingFilterOptions" compact />
        <button
          v-if="search || statusFilter !== 'all' || fundingFilter !== 'all'"
          type="button"
          class="secondary-button xs"
          @click="() => { search = ''; statusFilter = 'all'; fundingFilter = 'all' }"
        >
          <RotateCcw :size="13" aria-hidden="true" /> Reset
        </button>
      </div>

      <div class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat daftar pengadaan aset...</div>
        <div v-else-if="!pagedRows.length" class="empty-state compact">
          <ShoppingBag :size="28" aria-hidden="true" />
          <strong>Belum ada dokumen pengadaan aset.</strong>
          <span>Buat pengadaan aset baru untuk melacak PO hingga barang masuk dan history pembayaran.</span>
          <button type="button" class="primary-button xs" style="margin-top:6px;" @click="openCreate">
            <Plus :size="14" aria-hidden="true" /> Buat Pengadaan Aset
          </button>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>No. Dokumen &amp; Tanggal</th>
              <th>Supplier / Toko &amp; Dept</th>
              <th>Rincian Unit Aset</th>
              <th>Progress Terima</th>
              <th>Total Nominal</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in pagedRows" :key="r.id">
              <td style="white-space:nowrap;">
                <strong>{{ r.procurement_no }}</strong>
                <div class="table-sub">PO: {{ r.po_number || '-' }} · {{ formatDate(r.procurement_date) }}</div>
              </td>
              <td>
                <strong>{{ r.supplier_name }}</strong>
                <div class="table-sub">
                  {{ r.vendor_type === 'online_shop' ? 'Toko Online' : 'Supplier Resmi' }}
                  <template v-if="r.department_name"> · {{ r.department_name }}</template>
                </div>
              </td>
              <td>
                <div v-for="it in r.items.slice(0, 2)" :key="it.id" class="proc-mini-line">
                  <span class="asset-prefix-chip xs">{{ it.asset_categories?.prefix || '?' }}</span>
                  <span>{{ it.name }}</span>
                  <small>({{ it.received_quantity }}/{{ it.ordered_quantity }})</small>
                </div>
                <small v-if="r.items.length > 2" class="table-sub">+{{ r.items.length - 2 }} item lainnya</small>
              </td>
              <td style="min-width:130px;">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
                  <strong>{{ r.total_received }}/{{ r.total_ordered }} unit</strong>
                  <span>{{ r.progress_percent }}%</span>
                </div>
                <div class="asset-hbar-track">
                  <span class="asset-hbar-fill active" :style="{ width: `${r.progress_percent}%` }" />
                </div>
              </td>
              <td style="white-space:nowrap;">
                <strong>{{ formatCurrency(r.total_amount) }}</strong>
                <div class="table-sub">
                  {{ r.funding_source === 'advanced' ? `Talangan (${r.funder_name || '-'})` : 'Kas Perusahaan' }}
                  · {{ r.payment_method === 'cash' ? 'Tunai' : 'Transfer' }}
                </div>
              </td>
              <td>
                <span class="status-pill" :class="r.status === 'completed' ? 'safe' : r.status === 'cancelled' ? 'out' : 'low'">
                  {{ assetProcurementStatusLabel(r.status) }}
                </span>
              </td>
              <td>
                <div class="row-actions">
                  <button
                    v-if="r.status === 'ordered' || r.status === 'partial'"
                    type="button"
                    class="secondary-button xs"
                    title="Terima barang masuk dari PO ini"
                    @click="goReceive(r)"
                  >
                    <PackagePlus :size="13" aria-hidden="true" /> Terima
                  </button>
                  <button type="button" class="icon-button" title="Detail pengadaan" aria-label="Detail pengadaan" @click="() => { detailRow = r; showDetailModal = true }">
                    <Eye :size="15" aria-hidden="true" />
                  </button>
                  <button
                    v-if="r.status !== 'cancelled'"
                    type="button"
                    class="icon-button"
                    title="Ubah pengadaan"
                    aria-label="Ubah pengadaan"
                    @click="openEdit(r)"
                  >
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button
                    v-if="r.status === 'ordered' || r.status === 'partial'"
                    type="button"
                    class="icon-button"
                    title="Batalkan pengadaan"
                    aria-label="Batalkan pengadaan"
                    @click="openCancel(r)"
                  >
                    <XCircle :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus pengadaan" aria-label="Hapus pengadaan" @click="removeRow(r)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar v-model:page="page" :total-items="filteredRows.length" :page-size="PAGE_SIZE" />
    </section>

    <!-- Create / Edit Procurement Modal -->
    <BaseModal
      :open="showModal"
      :title="editingId ? 'Ubah Pengadaan Aset' : 'Buat Pengadaan Aset Baru'"
      subtitle="Rencanakan pembelian aset per kategori. Nominal pengadaan otomatis masuk ke History Pembayaran Aset."
      size="xl"
      @close="showModal = false"
    >
      <form id="asset-proc-form" class="modal-form asset-modal-form" @submit.prevent="submit">
        <div class="form-grid-3">
          <label class="field">
            <span>Tanggal Pengadaan *</span>
            <input v-model="form.procurementDate" type="date" required />
          </label>
          <label class="field">
            <span>Estimasi Tiba (Opsional)</span>
            <input v-model="form.expectedDate" type="date" />
          </label>
          <label class="field">
            <span>No. PO (Kosongkan = Otomatis)</span>
            <input v-model="form.poNumber" placeholder="Otomatis PO-AST-..." />
          </label>
        </div>

        <div class="form-grid-2">
          <div class="field">
            <span>Jenis Vendor *</span>
            <ModernSelect
              v-model="form.vendorType"
              :options="[
                { value: 'supplier', label: 'Supplier Resmi Aset' },
                { value: 'online_shop', label: 'Toko Online Aset' },
              ]"
              placeholder="Pilih jenis vendor..."
              searchable
              required
            />
          </div>
          <div class="field">
            <div class="field-label-row">
              <span>{{ form.vendorType === 'online_shop' ? 'Nama Toko Online *' : form.vendorType === 'supplier' ? 'Nama Supplier *' : 'Nama Supplier / Toko *' }}</span>
              <button
                type="button"
                class="inline-link-btn"
                @click="() => { showModal = false; router.push({ name: 'assets-settings', query: { tab: form.vendorType === 'online_shop' ? 'online_shops' : 'suppliers' } }) }"
              >
                <Settings2 :size="12" aria-hidden="true" /> Atur {{ form.vendorType === 'online_shop' ? 'Toko Online' : 'Supplier' }}
              </button>
            </div>
            <ModernSelect
              v-model="form.supplierId"
              :options="supplierSelectOptions"
              :placeholder="form.vendorType === 'online_shop' ? 'Pilih toko online...' : 'Pilih supplier / toko...'"
              searchable
              required
            />
          </div>
        </div>

        <div class="form-grid-3">
          <div class="field">
            <span>Sumber Dana *</span>
            <ModernSelect
              v-model="form.fundingSource"
              :options="[
                { value: 'company', label: 'Dana Perusahaan' },
                { value: 'advanced', label: 'Talangan (Reimbursement)' },
              ]"
              placeholder="Pilih sumber dana..."
              searchable
              required
            />
          </div>
          <div class="field">
            <span>Metode Pembayaran *</span>
            <ModernSelect
              v-model="form.paymentMethod"
              :options="[
                { value: 'transfer', label: 'Transfer Bank' },
                { value: 'cash', label: 'Tunai / Kas' },
              ]"
              placeholder="Pilih metode pembayaran..."
              searchable
              required
            />
          </div>
          <div class="field">
            <div class="field-label-row">
              <span>Departemen / Pemohon</span>
              <button
                type="button"
                class="inline-link-btn"
                @click="() => { showModal = false; router.push({ name: 'assets-settings', query: { tab: 'departments' } }) }"
              >
                <Settings2 :size="12" aria-hidden="true" /> Atur Departemen
              </button>
            </div>
            <ModernSelect v-model="form.departmentName" :options="departmentOptions" placeholder="Pilih departemen..." searchable />
          </div>
        </div>

        <div v-if="form.fundingSource === 'advanced'" class="field">
          <span>Pihak Penalang *</span>
          <ModernSelect v-model="form.funderId" :options="funderOptions" placeholder="Pilih pihak penalang..." searchable required />
        </div>

        <label class="field">
          <span>Keperluan / Alasan Pengadaan *</span>
          <input v-model="form.reason" required placeholder="Contoh: Pengadaan laptop baru tim operasional Q4" />
        </label>

        <!-- Items Builder -->
        <div class="workflow-lines-block">
          <div class="workflow-lines-head">
            <div>
              <strong>Daftar Unit Aset yang Dipesan</strong>
              <small>Pilih Nama Barang &amp; Kategori dari Pengaturan Aset. Merk / Tipe wajib huruf KAPITAL.</small>
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button
                type="button"
                class="secondary-button xs"
                @click="() => { showModal = false; router.push({ name: 'assets-settings', query: { tab: 'item_names' } }) }"
              >
                <Settings2 :size="13" aria-hidden="true" /> Atur Nama Barang
              </button>
              <button type="button" class="secondary-button xs" @click="addItemLine">
                <Plus :size="14" aria-hidden="true" /> Tambah Baris
              </button>
            </div>
          </div>

          <div v-for="(it, idx) in form.items" :key="idx" class="workflow-line-card">
            <div class="form-grid-3">
              <div class="field">
                <span>Nama Barang Aset *</span>
                <ModernSelect
                  :model-value="it.name"
                  :options="itemNameOptions"
                  placeholder="Pilih nama barang..."
                  searchable
                  required
                  @update:model-value="onItemNamePicked(idx, String($event || ''))"
                />
              </div>
              <div class="field">
                <span>Kategori Aset *</span>
                <ModernSelect v-model="it.categoryId" :options="categoryOptions" placeholder="Pilih kategori..." searchable required />
              </div>
              <label class="field">
                <span>Merk / Tipe (HURUF KAPITAL)</span>
                <input
                  v-model="it.brandType"
                  placeholder="CONTOH: LENOVO THINKPAD"
                  style="text-transform:uppercase;"
                  @input="it.brandType = it.brandType.toUpperCase()"
                />
                <small class="caps-alert-hint">
                  <AlertCircle :size="12" aria-hidden="true" /> Wajib menggunakan HURUF KAPITAL.
                </small>
              </label>
            </div>
            <div class="form-grid-4">
              <label class="field">
                <span>Jumlah Unit *</span>
                <input v-model.number="it.orderedQuantity" type="number" min="1" max="200" required />
              </label>
              <label class="field">
                <span>Harga Satuan (Rp)</span>
                <CurrencyInput v-model="it.unitPrice" placeholder="0" />
              </label>
              <div class="field">
                <span>Rencana PIC</span>
                <ModernSelect v-model="it.pic" :options="picOptions" placeholder="Pilih PIC..." searchable />
              </div>
              <div class="field">
                <span>Rencana Lokasi</span>
                <ModernSelect v-model="it.location" :options="locationOptions" placeholder="Pilih lokasi..." searchable />
              </div>
            </div>
            <div class="workflow-line-foot">
              <small>Subtotal: <strong>{{ formatCurrency(Number(it.orderedQuantity || 0) * Number(it.unitPrice || 0)) }}</strong></small>
              <button
                v-if="form.items.length > 1"
                type="button"
                class="icon-button danger"
                aria-label="Hapus baris item"
                @click="removeItemLine(idx)"
              >
                <Trash2 :size="14" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div class="workflow-total-strip">
            <span>Total Nilai Pengadaan</span>
            <strong>{{ formatCurrency(formGrandTotal) }}</strong>
          </div>
        </div>

        <label class="field">
          <span>Catatan Tambahan</span>
          <textarea v-model="form.notes" rows="2" placeholder="Catatan garansi atau pengiriman..." />
        </label>
      </form>

      <template #footer>
        <button type="button" class="secondary-button" :disabled="saving" @click="showModal = false">Batal</button>
        <button type="submit" form="asset-proc-form" class="primary-button" :disabled="saving">
          <Save :size="15" aria-hidden="true" /> {{ saving ? 'Menyimpan...' : 'Simpan Pengadaan' }}
        </button>
      </template>
    </BaseModal>

    <!-- Detail Modal -->
    <BaseModal
      :open="showDetailModal"
      :title="detailRow ? `Detail Pengadaan ${detailRow.procurement_no}` : 'Detail Pengadaan'"
      size="lg"
      @close="showDetailModal = false"
    >
      <div v-if="detailRow" class="detail-stack">
        <div class="asset-info-grid">
          <div class="asset-info-cell">
            <small>No. Pengadaan &amp; PO</small>
            <strong>{{ detailRow.procurement_no }} · {{ detailRow.po_number || '-' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Supplier / Toko &amp; Departemen</small>
            <strong>{{ detailRow.supplier_name }}{{ detailRow.department_name ? ` · ${detailRow.department_name}` : '' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Tanggal &amp; Estimasi</small>
            <strong>{{ formatDate(detailRow.procurement_date) }} · Est: {{ detailRow.expected_date ? formatDate(detailRow.expected_date) : '-' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Total Nilai &amp; Dana</small>
            <strong>{{ formatCurrency(detailRow.total_amount) }} ({{ detailRow.funding_source === 'advanced' ? 'Talangan' : 'Kas Perusahaan' }})</strong>
          </div>
          <div class="asset-info-cell" style="grid-column:1 / -1;">
            <small>Alasan Pengadaan</small>
            <strong>{{ detailRow.reason }}</strong>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Kategori &amp; Barang</th>
                <th>Dipesan</th>
                <th>Diterima</th>
                <th>Harga Satuan</th>
                <th>Subtotal</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="it in detailRow.items" :key="it.id">
                <td>
                  <strong>{{ it.name }}</strong>
                  <div class="table-sub">{{ it.asset_categories ? `${it.asset_categories.prefix} · ${it.asset_categories.name}` : '' }} {{ it.brand_type ? `· ${it.brand_type}` : '' }}</div>
                </td>
                <td>{{ it.ordered_quantity }} unit</td>
                <td><strong>{{ it.received_quantity }} unit</strong></td>
                <td>{{ formatCurrency(it.unit_price) }}</td>
                <td><strong>{{ formatCurrency(it.ordered_quantity * it.unit_price) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="detailRow.linked_assets?.length" class="detail-linked-box">
          <strong>Unit Aset yang Sudah Terbit ({{ detailRow.linked_assets.length }})</strong>
          <div class="chart-drilldown-chips" style="margin-top:8px;">
            <button
              v-for="u in detailRow.linked_assets"
              :key="u.id"
              type="button"
              class="drilldown-unit-chip incoming"
              @click="() => { showDetailModal = false; router.push({ name: 'assets', query: { search: u.code } }) }"
            >
              <span class="asset-code-pill xs">{{ u.code }}</span>
              <span>{{ u.name }}</span>
            </button>
          </div>
        </div>
      </div>
      <template v-if="detailRow" #footer>
        <button type="button" class="secondary-button" @click="showDetailModal = false">Tutup</button>
        <button
          v-if="detailRow.status === 'ordered' || detailRow.status === 'partial'"
          type="button"
          class="primary-button"
          @click="() => { showDetailModal = false; goReceive(detailRow!) }"
        >
          <PackagePlus :size="15" aria-hidden="true" /> Terima Barang Masuk
        </button>
      </template>
    </BaseModal>

    <!-- Cancel Modal -->
    <BaseModal
      :open="showCancelModal"
      title="Batalkan Pengadaan Aset"
      size="sm"
      @close="showCancelModal = false"
    >
      <div class="modal-form">
        <p>Batalkan dokumen <strong>{{ cancelTarget?.procurement_no }}</strong>? Pengadaan yang dibatalkan tidak dapat menerima barang masuk lagi.</p>
        <label class="field">
          <span>Alasan Pembatalan</span>
          <textarea v-model="cancelNote" rows="3" placeholder="Tuliskan alasan pembatalan..." />
        </label>
      </div>
      <template #footer>
        <button type="button" class="secondary-button" :disabled="cancelling" @click="showCancelModal = false">Kembali</button>
        <button type="button" class="primary-button danger-btn" :disabled="cancelling" @click="confirmCancel">
          {{ cancelling ? 'Membatalkan...' : 'Konfirmasi Batalkan' }}
        </button>
      </template>
    </BaseModal>
  </div>
</template>
