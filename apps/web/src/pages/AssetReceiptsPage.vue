<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Hash,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  ShoppingBag,
  Trash2,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import CurrencyInput from '@/components/CurrencyInput.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import StatCard from '@/components/StatCard.vue'
import { api, formatCurrency, formatDate, formatNumber, getApiCacheVersion, invalidateApiCache } from '@/lib/api'
import {
  todayIso,
  type AssetCategory,
  type AssetItemName,
  type AssetProcurement,
  type AssetReceiptRecord,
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

const receipts = ref<AssetReceiptRecord[]>([])
const procurements = ref<AssetProcurement[]>([])
const categories = ref<AssetCategory[]>([])
const itemNames = ref<AssetItemName[]>([])
const locations = ref<AssetRefOption[]>([])
const pics = ref<AssetRefOption[]>([])
const assetSuppliers = ref<AssetSupplier[]>([])
const nextCodes = ref<Record<string, string>>({})

// Filters
const sourceFilter = ref<'all' | 'procurement' | 'direct'>('all')
const search = ref('')
const page = ref(1)
const PAGE_SIZE = 10

// Modal create receipt
const showModal = ref(false)
const receiptMode = ref<'procurement' | 'direct'>('direct')

interface ReceiptLineDraft {
  procurementItemId: string | null
  categoryId: string
  name: string
  brandType: string
  quantity: number
  maxRemaining: number | null
  unitPrice: number
  pic: string
  location: string
  notes: string
}

const form = reactive({
  procurementId: '',
  receivedDate: todayIso(),
  vendorType: '' as '' | 'supplier' | 'online_shop',
  supplierId: '',
  deliveryNoteNumber: '',
  invoiceNumber: '',
  receiverName: '',
  reason: '',
  fundingSource: '' as '' | 'company' | 'advanced',
  paymentMethod: '' as '' | 'cash' | 'transfer',
  funderId: '',
  notes: '',
  items: [] as ReceiptLineDraft[],
})

// Detail modal
const showDetailModal = ref(false)
const detailRow = ref<AssetReceiptRecord | null>(null)

const openProcurements = computed(() =>
  procurements.value.filter((p) => (p.status === 'ordered' || p.status === 'partial') && p.total_received < p.total_ordered),
)

const procurementOptions = computed(() =>
  openProcurements.value.map((p) => ({
    value: p.id,
    label: `${p.procurement_no} (${p.supplier_name})`,
    sublabel: `PO: ${p.po_number || '-'} · Sisa ${p.total_ordered - p.total_received} unit`,
    badge: `${p.total_received}/${p.total_ordered}`,
  })),
)

const categoryOptions = computed(() =>
  categories.value
    .filter((c) => c.active)
    .map((c) => ({
      value: c.id,
      label: `${c.prefix} : ${c.name}`,
      badge: nextCodes.value[c.id] || `${c.prefix}-001`,
    })),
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

const filteredDirectSuppliers = computed(() => {
  if (!form.vendorType) return assetSuppliers.value.filter((s) => s.active)
  return assetSuppliers.value.filter(
    (s) => s.active && (s.vendor_type || 'supplier') === form.vendorType,
  )
})

const supplierSelectOptions = computed(() =>
  filteredDirectSuppliers.value.map((s) => ({
    value: s.id,
    label: s.name,
    sublabel: s.contact_name || s.address || undefined,
    badge: !form.vendorType ? (s.vendor_type === 'online_shop' ? 'Toko Online' : 'Supplier') : s.code,
  })),
)

const funderOptions = computed(() =>
  master.funders.map((f) => ({ value: f.id, label: f.name, sublabel: f.notes || undefined })),
)

watch(() => form.vendorType, () => {
  if (receiptMode.value !== 'direct') return
  if (!filteredDirectSuppliers.value.some((s) => s.id === form.supplierId)) {
    form.supplierId = ''
  }
})

watch(() => form.procurementId, (pid) => {
  if (receiptMode.value !== 'procurement' || !pid) return
  const proc = procurements.value.find((p) => p.id === pid)
  if (!proc) return
  form.supplierId = proc.supplier_id || ''
  form.reason = proc.reason
  form.fundingSource = proc.funding_source
  form.paymentMethod = proc.payment_method
  form.funderId = proc.funder_id || ''
  const defaultPic = pics.value.find((p) => p.active)?.name || ''
  const defaultLoc = locations.value.find((l) => l.active)?.name || ''
  form.items = proc.items
    .filter((it) => it.ordered_quantity > it.received_quantity)
    .map((it) => ({
      procurementItemId: it.id,
      categoryId: it.category_id,
      name: it.name,
      brandType: (it.brand_type || '').toUpperCase(),
      quantity: it.ordered_quantity - it.received_quantity,
      maxRemaining: it.ordered_quantity - it.received_quantity,
      unitPrice: Number(it.unit_price || 0),
      pic: it.pic || defaultPic,
      location: it.location || defaultLoc,
      notes: it.notes || '',
    }))
})

watch([sourceFilter, search], () => {
  page.value = 1
})

function onDirectItemNamePicked(idx: number, pickedName: string) {
  const line = form.items[idx]
  if (!line) return
  line.name = pickedName
  const meta = itemNames.value.find((i) => i.name === pickedName)
  if (meta?.category_id) {
    line.categoryId = meta.category_id
  }
}

const filteredReceipts = computed(() => {
  const q = search.value.trim().toLowerCase()
  return receipts.value.filter((r) => {
    if (sourceFilter.value !== 'all' && r.source_type !== sourceFilter.value) return false
    if (!q) return true
    return (
      r.receipt_no.toLowerCase().includes(q) ||
      (r.procurement_no || '').toLowerCase().includes(q) ||
      (r.supplier_name || '').toLowerCase().includes(q) ||
      r.receiver_name.toLowerCase().includes(q) ||
      r.assets.some((a) => a.code.toLowerCase().includes(q) || a.name.toLowerCase().includes(q))
    )
  })
})

const pagedReceipts = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredReceipts.value.slice(start, start + PAGE_SIZE)
})

const stats = computed(() => {
  const viaPo = receipts.value.filter((r) => r.source_type === 'procurement')
  const direct = receipts.value.filter((r) => r.source_type === 'direct')
  const totalUnits = receipts.value.reduce((s, r) => s + Number(r.unit_count || 0), 0)
  const totalValue = receipts.value.reduce((s, r) => s + Number(r.total_value || 0), 0)
  return {
    total: receipts.value.length,
    viaPoCount: viaPo.length,
    directCount: direct.length,
    totalUnits,
    totalValue,
  }
})

const formTotalUnits = computed(() => form.items.reduce((s, it) => s + Number(it.quantity || 0), 0))
const formTotalValue = computed(() =>
  form.items.reduce((s, it) => s + Number(it.quantity || 0) * Number(it.unitPrice || 0), 0),
)

async function load(force = false) {
  const curVer = getApiCacheVersion()
  if (!force && lastCacheVer === curVer && !loading.value) return
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  loadError.value = ''
  try {
    const [rcvRes, procRes, sumRes] = await Promise.all([
      api<{ data: AssetReceiptRecord[] }>('/api/assets/receipts'),
      api<{ data: AssetProcurement[] }>('/api/assets/procurements'),
      api<{ data: AssetSummaryPayload }>('/api/assets/summary'),
      master.refresh(false).catch(() => {}),
    ])
    receipts.value = rcvRes.data || []
    procurements.value = procRes.data || []
    categories.value = sumRes.data.categories || []
    itemNames.value = sumRes.data.itemNames || []
    locations.value = sumRes.data.locations || []
    pics.value = sumRes.data.pics || []
    assetSuppliers.value = sumRes.data.suppliers || []
    nextCodes.value = sumRes.data.nextCodes || {}
    lastCacheVer = getApiCacheVersion()

    if (route.query.action === 'receive' && typeof route.query.procurementId === 'string') {
      openCreateModal('procurement', route.query.procurementId)
      void router.replace({ name: 'assets-receipts' })
    } else if (route.query.action === 'new') {
      openCreateModal('direct')
      void router.replace({ name: 'assets-receipts' })
    }
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Gagal memuat riwayat barang masuk aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load(true))
onActivated(() => void load(false))

function addDirectLine() {
  form.items.push({
    procurementItemId: null,
    categoryId: '',
    name: '',
    brandType: '',
    quantity: 1,
    maxRemaining: null,
    unitPrice: 0,
    pic: '',
    location: '',
    notes: '',
  })
}

function openCreateModal(mode: 'procurement' | 'direct', preselectProcId?: string) {
  receiptMode.value = mode
  form.receivedDate = todayIso()
  form.procurementId = ''
  form.vendorType = ''
  form.supplierId = ''
  form.deliveryNoteNumber = ''
  form.invoiceNumber = ''
  form.receiverName = ''
  form.reason = ''
  form.fundingSource = ''
  form.paymentMethod = ''
  form.funderId = ''
  form.notes = ''
  form.items = []

  if (mode === 'procurement') {
    form.procurementId = preselectProcId || ''
  } else {
    addDirectLine()
  }
  showModal.value = true
}

function switchModalMode(mode: 'procurement' | 'direct') {
  receiptMode.value = mode
  form.items = []
  if (mode === 'procurement') {
    form.procurementId = ''
  } else {
    form.procurementId = ''
    form.vendorType = ''
    form.supplierId = ''
    addDirectLine()
  }
}

async function submit() {
  if (receiptMode.value === 'procurement' && !form.procurementId) {
    toast.error('Pilih dokumen pengadaan aset terlebih dahulu.')
    return
  }
  if (receiptMode.value === 'direct' && !form.vendorType) {
    toast.error('Pilih Jenis Vendor terlebih dahulu.')
    return
  }
  const chosenSup = receiptMode.value === 'direct' ? assetSuppliers.value.find((s) => s.id === form.supplierId) : null
  if (receiptMode.value === 'direct' && !chosenSup) {
    toast.error('Pilih Supplier / Toko Online terlebih dahulu (tambah di Pengaturan Aset jika belum ada).')
    return
  }
  if (receiptMode.value === 'direct' && (!form.fundingSource || !form.paymentMethod)) {
    toast.error('Pilih Sumber Dana dan Metode Pembayaran terlebih dahulu.')
    return
  }
  if (!form.items.length || form.items.some((it) => !it.categoryId || !it.name.trim() || !it.pic || !it.location)) {
    toast.error('Lengkapi nama barang, kategori, PIC, dan lokasi pada semua item.')
    return
  }
  const chosenFunder = form.fundingSource === 'advanced' ? master.funders.find((f) => f.id === form.funderId) : null
  if (receiptMode.value === 'direct' && form.fundingSource === 'advanced' && !chosenFunder) {
    toast.error('Pilih pihak penalang terlebih dahulu.')
    return
  }

  saving.value = true
  try {
    const payload = {
      procurementId: receiptMode.value === 'procurement' ? form.procurementId : null,
      receivedDate: form.receivedDate,
      supplierId: chosenSup?.id || null,
      supplierName: chosenSup?.name || null,
      deliveryNoteNumber: form.deliveryNoteNumber.trim() || null,
      invoiceNumber: form.invoiceNumber.trim() || null,
      receiverName: form.receiverName.trim(),
      reason: form.reason.trim() || null,
      fundingSource: form.fundingSource || 'company',
      paymentMethod: form.paymentMethod || 'transfer',
      funderId: chosenFunder?.id || null,
      funderName: chosenFunder?.name || null,
      paidNow: false,
      initialPaidAmount: 0,
      notes: form.notes.trim() || null,
      items: form.items.map((it) => ({
        procurementItemId: it.procurementItemId,
        categoryId: it.categoryId,
        name: it.name.trim(),
        brandType: it.brandType.trim().toUpperCase() || null,
        quantity: Number(it.quantity || 1),
        unitPrice: Number(it.unitPrice || 0),
        pic: it.pic.trim(),
        location: it.location.trim(),
        notes: it.notes.trim() || null,
      })),
    }

    const res = await api<{ message?: string }>('/api/assets/receipts', {
      method: 'POST',
      body: JSON.stringify(payload),
    })
    showModal.value = false
    toast.success(res.message || 'Barang masuk aset berhasil dicatat')
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal mencatat barang masuk aset')
  } finally {
    saving.value = false
  }
}

async function removeReceipt(row: AssetReceiptRecord) {
  if (!window.confirm(`Hapus barang masuk ${row.receipt_no}? Unit aset yang dibuat dari batch ini akan dihapus dan kodenya disimpan ke Arsip Kode Terpakai.`)) return
  try {
    await api(`/api/assets/receipts/${row.id}`, { method: 'DELETE' })
    toast.success(`Barang masuk ${row.receipt_no} dihapus & kode unit masuk Arsip Kode`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menghapus barang masuk')
  }
}
</script>

<template>
  <div>
    <section class="page-intro">
      <div>
        <h2>Barang Masuk Aset</h2>
        <p>Terima unit aset dari dokumen Pengadaan (PO) atau masukkan langsung tanpa pengadaan (Non-PO) dengan kode otomatis.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Segarkan riwayat barang masuk" @click="load(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" aria-hidden="true" />
        </button>
        <button type="button" class="secondary-button" @click="openCreateModal('direct')">
          <Plus :size="15" aria-hidden="true" /> Masuk Langsung (Non-PO)
        </button>
        <button
          type="button"
          class="primary-button"
          @click="openCreateModal(openProcurements.length ? 'procurement' : 'direct')"
        >
          <PackagePlus :size="16" aria-hidden="true" /> Catat Barang Masuk
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" aria-hidden="true" /> {{ loadError }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <section class="stats-grid stats-grid-4">
      <StatCard
        label="Total Batch Masuk"
        :value="`${formatNumber(stats.total)} batch`"
        :hint="`${formatNumber(stats.totalUnits)} unit aset terbit`"
        :icon="PackagePlus"
        clickable
        @click="sourceFilter = 'all'"
      />
      <StatCard
        label="Via Pengadaan (PO)"
        :value="`${formatNumber(stats.viaPoCount)} batch`"
        :hint="`${openProcurements.length} PO masih menunggu barang`"
        value-tone="teal"
        :icon="ShoppingBag"
        clickable
        @click="sourceFilter = 'procurement'"
      />
      <StatCard
        label="Masuk Langsung (Non-PO)"
        :value="`${formatNumber(stats.directCount)} batch`"
        hint="Otomatis masuk History Pembayaran"
        :icon="CheckCircle2"
        clickable
        @click="sourceFilter = 'direct'"
      />
      <StatCard
        label="Total Nilai Masuk"
        :value="formatCurrency(stats.totalValue)"
        hint="Total nilai perolehan unit masuk"
        :icon="Hash"
      />
    </section>

    <section class="panel data-panel">
      <div class="record-tabs">
        <button type="button" :class="{ active: sourceFilter === 'all' }" @click="sourceFilter = 'all'">
          Semua ({{ stats.total }})
        </button>
        <button type="button" :class="{ active: sourceFilter === 'procurement' }" @click="sourceFilter = 'procurement'">
          Via Pengadaan PO ({{ stats.viaPoCount }})
        </button>
        <button type="button" :class="{ active: sourceFilter === 'direct' }" @click="sourceFilter = 'direct'">
          Langsung Non-PO ({{ stats.directCount }})
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" aria-hidden="true" />
          <input v-model="search" placeholder="Cari no. penerimaan, PO, kode unit (A-001), supplier..." />
        </label>
        <button v-if="search || sourceFilter !== 'all'" type="button" class="secondary-button xs" @click="() => { search = ''; sourceFilter = 'all' }">
          <RotateCcw :size="13" aria-hidden="true" /> Reset
        </button>
      </div>

      <div class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat riwayat barang masuk aset...</div>
        <div v-else-if="!pagedReceipts.length" class="empty-state compact">
          <PackagePlus :size="28" aria-hidden="true" />
          <strong>Belum ada catatan barang masuk aset.</strong>
          <span>Terima aset dari pengadaan PO yang aktif atau catat masuk langsung tanpa PO.</span>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>No. Penerimaan &amp; Tgl</th>
              <th>Sumber &amp; Supplier</th>
              <th>Kode Unit Terbit</th>
              <th>Penerima</th>
              <th>Nilai &amp; Dana</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in pagedReceipts" :key="r.id">
              <td style="white-space:nowrap;">
                <strong>{{ r.receipt_no }}</strong>
                <div class="table-sub">{{ formatDate(r.received_date) }}</div>
              </td>
              <td>
                <span class="tag-pill" :style="r.source_type === 'procurement' ? 'background:#e8f5f3;color:#08655c;' : ''">
                  {{ r.source_type === 'procurement' ? `Via PO · ${r.po_number || r.procurement_no}` : 'Masuk Langsung (Non-PO)' }}
                </span>
                <div class="table-sub" style="margin-top:3px;">{{ r.supplier_name || 'Tanpa supplier' }}</div>
              </td>
              <td>
                <div class="code-chip-cluster">
                  <span v-for="u in r.assets.slice(0, 4)" :key="u.id" class="asset-code-pill xs">{{ u.code }}</span>
                  <span v-if="r.assets.length > 4" class="table-sub">+{{ r.assets.length - 4 }} unit</span>
                </div>
                <div class="table-sub">{{ r.unit_count }} unit tercatat ke Daftar Aset</div>
              </td>
              <td>
                <strong>{{ r.receiver_name }}</strong>
                <div class="table-sub">{{ r.delivery_note_number ? `SJ: ${r.delivery_note_number}` : (r.invoice_number ? `Inv: ${r.invoice_number}` : '-') }}</div>
              </td>
              <td style="white-space:nowrap;">
                <strong>{{ formatCurrency(r.total_value) }}</strong>
                <div class="table-sub">
                  {{ r.funding_source === 'advanced' ? `Talangan (${r.funder_name || '-'})` : 'Kas Perusahaan' }}
                  · {{ r.payment_method === 'cash' ? 'Tunai' : 'Transfer' }}
                </div>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Detail unit terbit" aria-label="Detail barang masuk" @click="() => { detailRow = r; showDetailModal = true }">
                    <Eye :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus batch masuk" aria-label="Hapus barang masuk" @click="removeReceipt(r)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar v-model:page="page" :total-items="filteredReceipts.length" :page-size="PAGE_SIZE" />
    </section>

    <!-- Create Asset Receipt Modal -->
    <BaseModal
      :open="showModal"
      title="Catat Barang Masuk Aset"
      subtitle="Pilih penerimaan berdasarkan Pengadaan (PO) atau Masuk Langsung tanpa pengadaan. Kode unit terbit otomatis sesuai kategori."
      size="xl"
      @close="showModal = false"
    >
      <form id="asset-receipt-form" class="modal-form asset-modal-form" @submit.prevent="submit">
        <div class="receipt-mode-switch" role="tablist" aria-label="Sumber barang masuk">
          <button
            type="button"
            role="tab"
            :aria-selected="receiptMode === 'procurement'"
            class="receipt-mode-btn"
            :class="{ active: receiptMode === 'procurement' }"
            @click="switchModalMode('procurement')"
          >
            <ShoppingBag :size="15" aria-hidden="true" />
            <div>
              <strong>Berdasarkan Pengadaan (PO)</strong>
              <small>{{ openProcurements.length }} PO siap diterima</small>
            </div>
          </button>
          <button
            type="button"
            role="tab"
            :aria-selected="receiptMode === 'direct'"
            class="receipt-mode-btn"
            :class="{ active: receiptMode === 'direct' }"
            @click="switchModalMode('direct')"
          >
            <PackagePlus :size="15" aria-hidden="true" />
            <div>
              <strong>Masuk Langsung (Tanpa Pengadaan)</strong>
              <small>Pembelian langsung / toko online / hibah</small>
            </div>
          </button>
        </div>

        <div v-if="receiptMode === 'procurement'" class="field">
          <span>Pilih Dokumen Pengadaan Aset *</span>
          <ModernSelect
            v-model="form.procurementId"
            :options="procurementOptions"
            placeholder="Pilih pengadaan yang diterima..."
            searchable
          />
          <small v-if="!openProcurements.length" class="field-hint" style="color:#e8481c;">
            Belum ada PO pengadaan aset yang menunggu penerimaan. Buat pengadaan dulu atau pilih Masuk Langsung.
          </small>
        </div>

        <div class="form-grid-3">
          <label class="field">
            <span>Tanggal Barang Masuk *</span>
            <input v-model="form.receivedDate" type="date" required />
          </label>
          <label class="field">
            <span>Nama Penerima *</span>
            <input v-model="form.receiverName" required placeholder="Nama penerima unit" />
          </label>
          <label class="field">
            <span>No. Surat Jalan / Invoice</span>
            <input v-model="form.invoiceNumber" placeholder="Opsional" />
          </label>
        </div>

        <template v-if="receiptMode === 'direct'">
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
            <label class="field">
              <span>Keperluan / Alasan Masuk</span>
              <input v-model="form.reason" placeholder="Contoh: Pembelian langsung operasional" />
            </label>
          </div>

          <div v-if="form.fundingSource === 'advanced'" class="field">
            <span>Pihak Penalang *</span>
            <ModernSelect v-model="form.funderId" :options="funderOptions" placeholder="Pilih pihak penalang..." searchable required />
          </div>
        </template>

        <!-- Units to Receive -->
        <div class="workflow-lines-block">
          <div class="workflow-lines-head">
            <div>
              <strong>Daftar Unit Aset yang Diterima ({{ formTotalUnits }} unit)</strong>
              <small>Pilih Nama Barang &amp; Lokasi dari Pengaturan Aset. Jumlah lebih dari 1 otomatis menerbitkan kode berurutan.</small>
            </div>
            <button v-if="receiptMode === 'direct'" type="button" class="secondary-button xs" @click="addDirectLine">
              <Plus :size="14" aria-hidden="true" /> Tambah Barang
            </button>
          </div>

          <div v-if="!form.items.length" class="empty-state compact">
            Pilih dokumen pengadaan untuk memuat item yang siap diterima.
          </div>

          <div v-for="(it, idx) in form.items" :key="idx" class="workflow-line-card">
            <div class="form-grid-3">
              <div class="field">
                <span>Nama Barang *</span>
                <ModernSelect
                  :model-value="it.name"
                  :options="itemNameOptions"
                  :disabled="receiptMode === 'procurement'"
                  placeholder="Pilih nama barang..."
                  searchable
                  required
                  @update:model-value="onDirectItemNamePicked(idx, String($event || ''))"
                />
              </div>
              <div class="field">
                <span>Kategori *</span>
                <ModernSelect v-model="it.categoryId" :options="categoryOptions" :disabled="receiptMode === 'procurement'" placeholder="Pilih kategori..." searchable required />
              </div>
              <label class="field">
                <span>Merk / Tipe (HURUF KAPITAL)</span>
                <input
                  v-model="it.brandType"
                  placeholder="CONTOH: HONDA VARIO 160"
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
                <span>Jumlah Unit * <small v-if="it.maxRemaining">(Maks {{ it.maxRemaining }})</small></span>
                <input v-model.number="it.quantity" type="number" min="1" :max="it.maxRemaining || 100" required />
              </label>
              <label class="field">
                <span>Harga / Unit (Rp)</span>
                <CurrencyInput v-model="it.unitPrice" placeholder="0" />
              </label>
              <div class="field">
                <span>PIC Unit *</span>
                <ModernSelect v-model="it.pic" :options="picOptions" placeholder="Pilih PIC..." searchable required />
              </div>
              <div class="field">
                <span>Lokasi Penempatan *</span>
                <ModernSelect v-model="it.location" :options="locationOptions" placeholder="Pilih lokasi..." searchable required />
              </div>
            </div>
            <div class="workflow-line-foot">
              <small>
                Kode berikutnya di kategori ini mulai dari <strong>{{ nextCodes[it.categoryId] || 'Otomatis' }}</strong>
                · Subtotal <strong>{{ formatCurrency(Number(it.quantity || 0) * Number(it.unitPrice || 0)) }}</strong>
              </small>
              <button
                v-if="form.items.length > 1"
                type="button"
                class="icon-button danger"
                aria-label="Hapus baris"
                @click="form.items.splice(idx, 1)"
              >
                <Trash2 :size="14" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div class="workflow-total-strip">
            <span>Total {{ formTotalUnits }} Unit Aset Masuk</span>
            <strong>{{ formatCurrency(formTotalValue) }}</strong>
          </div>
        </div>
      </form>

      <template #footer>
        <button type="button" class="secondary-button" :disabled="saving" @click="showModal = false">Batal</button>
        <button type="submit" form="asset-receipt-form" class="primary-button" :disabled="saving || !form.items.length">
          <Save :size="15" aria-hidden="true" /> {{ saving ? 'Menyimpan...' : `Simpan & Terbitkan ${formTotalUnits} Unit` }}
        </button>
      </template>
    </BaseModal>

    <!-- Detail Modal -->
    <BaseModal
      :open="showDetailModal"
      :title="detailRow ? `Detail Barang Masuk ${detailRow.receipt_no}` : 'Detail Barang Masuk'"
      size="lg"
      @close="showDetailModal = false"
    >
      <div v-if="detailRow" class="detail-stack">
        <div class="asset-info-grid">
          <div class="asset-info-cell">
            <small>No. Penerimaan</small>
            <strong>{{ detailRow.receipt_no }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Sumber</small>
            <strong>{{ detailRow.source_type === 'procurement' ? `Via Pengadaan (${detailRow.po_number || detailRow.procurement_no})` : 'Masuk Langsung (Non-PO)' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Supplier &amp; Penerima</small>
            <strong>{{ detailRow.supplier_name || '-' }} · {{ detailRow.receiver_name }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Total Nilai &amp; Dana</small>
            <strong>{{ formatCurrency(detailRow.total_value) }} ({{ detailRow.funding_source === 'advanced' ? 'Talangan' : 'Kas Perusahaan' }})</strong>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Kode Unit</th>
                <th>Nama &amp; Merk</th>
                <th>PIC &amp; Lokasi</th>
                <th>Nilai Perolehan</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="u in detailRow.assets" :key="u.id">
                <td><span class="asset-code-pill">{{ u.code }}</span></td>
                <td>
                  <strong>{{ u.name }}</strong>
                  <div class="table-sub">{{ u.brand_type || '-' }}</div>
                </td>
                <td>{{ u.pic }} · {{ u.location }}</td>
                <td><strong>{{ formatCurrency(u.purchase_value || 0) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <template #footer>
        <button type="button" class="secondary-button" @click="showDetailModal = false">Tutup</button>
      </template>
    </BaseModal>
  </div>
</template>
