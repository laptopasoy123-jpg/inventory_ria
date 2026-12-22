<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import {
  AlertTriangle,
  ArrowUpDown,
  CalendarRange,
  Download,
  Edit3,
  Eye,
  FileDown,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  ShoppingBag,
  Trash2,
  Truck,
  Wallet,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import CurrencyInput from '@/components/CurrencyInput.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import StatHistoryModal, { type HistoryCell, type HistoryColumn } from '@/components/StatHistoryModal.vue'
import {
  api,
  attachmentUrl,
  downloadCsv,
  formatCurrency,
  formatDate,
  getApiCacheVersion,
  imageUrlToDataUrl,
  invalidateApiCache,
} from '@/lib/api'
import {
  todayIso,
  type AssetProcurement,
  type AssetReceiptRecord,
  type AssetRecord,
  type AssetSummaryPayload,
  type AssetSupplier,
} from '@/lib/asset-helpers'
import { useToast } from '@/composables/useToast'
import { useMasterStore } from '@/stores/master'

interface UnifiedAssetHistoryRow {
  id: string
  rawId: string
  source: 'po' | 'non_po'
  date: string
  docNo: string
  refLabel: string
  vendor: string
  fundingSource: 'company' | 'advanced'
  fundingLabel: string
  paymentMethod: 'cash' | 'transfer'
  methodLabel: string
  amount: number
  note: string
  unitCodes: string[]
  unitsDetail: Array<{ code: string; name: string; brand: string | null; price: number }>
  poRecord?: AssetProcurement
  receiptRecord?: AssetReceiptRecord
}

const router = useRouter()
const master = useMasterStore()
const toast = useToast()

const loading = ref(true)
const loadError = ref('')
let lastCacheVer = -1

const procurements = ref<AssetProcurement[]>([])
const receipts = ref<AssetReceiptRecord[]>([])
const assets = ref<AssetRecord[]>([])
const assetSuppliers = ref<AssetSupplier[]>([])

const sourceTab = ref<'all' | 'po' | 'non_po' | 'units'>('all')
const search = ref('')
const vendorFilter = ref('all')
const fundingFilter = ref('all')
const methodFilter = ref('all')
const dateFrom = ref('')
const dateTo = ref('')
const sortDir = ref<'desc' | 'asc'>('desc')
const page = ref(1)
const PAGE_SIZE = 10

// Preview Modal
const showPreviewModal = ref(false)
const previewRow = ref<UnifiedAssetHistoryRow | null>(null)

// Edit Modal (PO or Non-PO Receipt)
const showEditModal = ref(false)
const savingEdit = ref(false)
const editingRow = ref<UnifiedAssetHistoryRow | null>(null)
const editForm = reactive({
  date: todayIso(),
  poNumber: '',
  supplierId: '',
  fundingSource: 'company' as 'company' | 'advanced',
  paymentMethod: 'transfer' as 'cash' | 'transfer',
  funderId: '',
  totalAmount: 0,
  reason: '',
  notes: '',
})

// Stat History Drill-down Modal
const statModalOpen = ref(false)
const statModalTitle = ref('')
const statModalSubtitle = ref('')
const statModalEmpty = ref('')
const statModalColumns = ref<HistoryColumn[]>([])
const statModalRows = ref<Array<Record<string, HistoryCell>>>([])

const unifiedRows = computed<UnifiedAssetHistoryRow[]>(() => {
  const poRows: UnifiedAssetHistoryRow[] = procurements.value
    .filter((p) => p.status !== 'cancelled')
    .map((p) => {
      const linkedUnits = assets.value.filter((a) => a.procurement_id === p.id)
      const unitsDetail = linkedUnits.length
        ? linkedUnits.map((u) => ({ code: u.code, name: u.name, brand: u.brand_type, price: Number(u.purchase_value || 0) }))
        : p.items.map((it) => ({
            code: `${it.ordered_quantity}x`,
            name: it.name,
            brand: it.brand_type,
            price: Number(it.unit_price || 0),
          }))
      return {
        id: `po-${p.id}`,
        rawId: p.id,
        source: 'po',
        date: p.procurement_date,
        docNo: p.procurement_no,
        refLabel: p.po_number
          ? `PO: ${p.po_number}`
          : p.vendor_type === 'online_shop'
            ? 'Via PO · Toko Online'
            : 'Via Pengadaan (PO)',
        vendor: p.supplier_name || '-',
        fundingSource: p.funding_source || 'company',
        fundingLabel: p.funding_source === 'advanced' ? `Talangan${p.funder_name ? ` (${p.funder_name})` : ''}` : 'Kas Perusahaan',
        paymentMethod: p.payment_method || 'transfer',
        methodLabel: p.payment_method === 'cash' ? 'Tunai / Kas' : 'Transfer Bank',
        amount: Number(p.total_amount || 0),
        note: p.reason || p.notes || '-',
        unitCodes: linkedUnits.map((u) => u.code),
        unitsDetail,
        poRecord: p,
      }
    })

  const nonPoRows: UnifiedAssetHistoryRow[] = receipts.value
    .filter((r) => !r.procurement_id)
    .map((r) => {
      const units = r.assets || []
      const supObj = assetSuppliers.value.find((s) => s.id === r.supplier_id || s.name === r.supplier_name)
      return {
        id: `nonpo-${r.id}`,
        rawId: r.id,
        source: 'non_po',
        date: r.received_date,
        docNo: r.receipt_no,
        refLabel: supObj?.vendor_type === 'online_shop' ? 'Non-PO · Toko Online' : 'Non-PO · Masuk Langsung',
        vendor: r.supplier_name || 'Pembelian Langsung',
        fundingSource: r.funding_source || 'company',
        fundingLabel: r.funding_source === 'advanced' ? `Talangan${r.funder_name ? ` (${r.funder_name})` : ''}` : 'Pembelian Langsung',
        paymentMethod: r.payment_method || 'transfer',
        methodLabel: r.payment_method === 'cash' ? 'Tunai / Kas' : 'Transfer Bank',
        amount: Number(r.total_value || 0),
        note: r.reason || `${units.length} unit aset masuk langsung`,
        unitCodes: units.map((u) => u.code),
        unitsDetail: units.map((u) => ({
          code: u.code,
          name: u.name,
          brand: u.brand_type,
          price: Number(u.purchase_value || 0),
        })),
        receiptRecord: r,
      }
    })

  return [...poRows, ...nonPoRows]
})

const vendorFilterOptions = computed(() => {
  const names = new Set<string>()
  for (const r of unifiedRows.value) if (r.vendor && r.vendor !== '-') names.add(r.vendor)
  for (const s of assetSuppliers.value) if (s.name) names.add(s.name)
  return [
    { value: 'all', label: 'Semua Supplier / Toko' },
    ...[...names].sort((a, b) => a.localeCompare(b)).map((n) => ({ value: n, label: n })),
  ]
})

const fundingFilterOptions = [
  { value: 'all', label: 'Semua Sumber Dana' },
  { value: 'company', label: 'Kas Perusahaan' },
  { value: 'advanced', label: 'Talangan (Reimbursement)' },
]

const methodFilterOptions = [
  { value: 'all', label: 'Semua Metode Bayar' },
  { value: 'transfer', label: 'Transfer Bank' },
  { value: 'cash', label: 'Tunai / Kas' },
]

const editSupplierOptions = computed(() =>
  assetSuppliers.value
    .filter((s) => s.active)
    .map((s) => ({
      value: s.id,
      label: s.name,
      badge: s.vendor_type === 'online_shop' ? 'Toko Online' : 'Supplier',
    })),
)

const funderOptions = computed(() =>
  master.funders.map((f) => ({ value: f.id, label: f.name, sublabel: f.notes || undefined })),
)

const hasActiveFilters = computed(() =>
  Boolean(
    search.value.trim() ||
    vendorFilter.value !== 'all' ||
    fundingFilter.value !== 'all' ||
    methodFilter.value !== 'all' ||
    dateFrom.value ||
    dateTo.value,
  ),
)

function resetFilters() {
  search.value = ''
  vendorFilter.value = 'all'
  fundingFilter.value = 'all'
  methodFilter.value = 'all'
  dateFrom.value = ''
  dateTo.value = ''
}

const poCount = computed(() => unifiedRows.value.filter((r) => r.source === 'po').length)
const nonPoCount = computed(() => unifiedRows.value.filter((r) => r.source === 'non_po').length)
const totalRecordedNominal = computed(() =>
  unifiedRows.value.reduce((s, r) => s + Number(r.amount || 0), 0),
)

const filteredRows = computed(() => {
  const q = search.value.trim().toLowerCase()
  const list = unifiedRows.value.filter((r) => {
    if (sourceTab.value === 'po' && r.source !== 'po') return false
    if (sourceTab.value === 'non_po' && r.source !== 'non_po') return false
    if (vendorFilter.value !== 'all' && r.vendor !== vendorFilter.value) return false
    if (fundingFilter.value !== 'all' && r.fundingSource !== fundingFilter.value) return false
    if (methodFilter.value !== 'all' && r.paymentMethod !== methodFilter.value) return false
    const d = (r.date || '').slice(0, 10)
    if (dateFrom.value && d < dateFrom.value) return false
    if (dateTo.value && d > dateTo.value) return false
    if (!q) return true
    return (
      r.docNo.toLowerCase().includes(q) ||
      r.refLabel.toLowerCase().includes(q) ||
      r.vendor.toLowerCase().includes(q) ||
      r.fundingLabel.toLowerCase().includes(q) ||
      r.note.toLowerCase().includes(q) ||
      r.unitCodes.some((c) => c.toLowerCase().includes(q))
    )
  })
  return [...list].sort((a, b) => {
    const cmp = String(a.date || '').localeCompare(String(b.date || ''))
    const tie = cmp !== 0 ? cmp : a.docNo.localeCompare(b.docNo, undefined, { numeric: true })
    return sortDir.value === 'asc' ? tie : -tie
  })
})

const filteredUnits = computed(() => {
  const q = search.value.trim().toLowerCase()
  return assets.value.filter((a) => {
    if (vendorFilter.value !== 'all' && (a.supplier_name || '') !== vendorFilter.value) return false
    const d = (a.entry_date || '').slice(0, 10)
    if (dateFrom.value && d < dateFrom.value) return false
    if (dateTo.value && d > dateTo.value) return false
    if (!q) return true
    return (
      a.code.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      (a.brand_type || '').toLowerCase().includes(q) ||
      (a.supplier_name || '').toLowerCase().includes(q) ||
      (a.po_number || '').toLowerCase().includes(q)
    )
  })
})

const filteredNominalTotal = computed(() =>
  filteredRows.value.reduce((s, r) => s + Number(r.amount || 0), 0),
)

const pagedRows = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredRows.value.slice(start, start + PAGE_SIZE)
})

const pagedUnits = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredUnits.value.slice(start, start + PAGE_SIZE)
})

watch([sourceTab, search, vendorFilter, fundingFilter, methodFilter, dateFrom, dateTo], () => {
  page.value = 1
})

function openStatHistory(kind: 'all' | 'po' | 'non_po' | 'nominal') {
  statModalOpen.value = true
  const list =
    kind === 'po'
      ? unifiedRows.value.filter((r) => r.source === 'po')
      : kind === 'non_po'
        ? unifiedRows.value.filter((r) => r.source === 'non_po')
        : kind === 'nominal'
          ? unifiedRows.value.filter((r) => Number(r.amount || 0) > 0)
          : unifiedRows.value

  statModalTitle.value =
    kind === 'po'
      ? 'History Pembayaran Aset Via Pengadaan (PO)'
      : kind === 'non_po'
        ? 'History Pembelian Aset Langsung (Non-PO)'
        : kind === 'nominal'
          ? 'Rincian Total Nominal Pembelian Aset'
          : 'History Semua Pembayaran Aset'
  statModalSubtitle.value = `Menampilkan ${list.length} transaksi otomatis dari Pengadaan & Barang Masuk Aset`
  statModalEmpty.value = 'Belum ada history pembayaran aset pada kategori ini.'
  statModalColumns.value = [
    { key: 'date', label: 'Tanggal' },
    { key: 'doc', label: 'Sumber & Dokumen' },
    { key: 'vendor', label: 'Supplier / Toko' },
    { key: 'units', label: 'Unit Aset' },
    { key: 'amount', label: 'Nominal' },
  ]
  statModalRows.value = list.map((r) => ({
    date: formatDate(r.date),
    doc: { text: r.docNo, sub: r.refLabel, strong: true },
    vendor: r.vendor,
    units: r.unitCodes.length ? r.unitCodes.join(', ') : `${r.unitsDetail.length} item`,
    amount: { text: formatCurrency(r.amount), strong: true },
  }))
}

function openPreview(row: UnifiedAssetHistoryRow) {
  previewRow.value = row
  showPreviewModal.value = true
}

function openEdit(row: UnifiedAssetHistoryRow) {
  editingRow.value = row
  editForm.date = (row.date || todayIso()).slice(0, 10)
  editForm.fundingSource = row.fundingSource
  editForm.paymentMethod = row.paymentMethod
  editForm.totalAmount = Number(row.amount || 0)
  editForm.reason = row.poRecord?.reason || row.receiptRecord?.reason || row.note || ''
  editForm.notes = row.poRecord?.notes || row.receiptRecord?.notes || ''
  editForm.poNumber = row.poRecord?.po_number || ''
  const matchedSup = assetSuppliers.value.find(
    (s) => s.id === (row.poRecord?.supplier_id || row.receiptRecord?.supplier_id) || s.name === row.vendor,
  )
  editForm.supplierId = matchedSup?.id || ''
  editForm.funderId =
    row.poRecord?.funder_id ||
    master.funders.find((f) => f.name === (row.poRecord?.funder_name || row.receiptRecord?.funder_name))?.id ||
    master.funders[0]?.id ||
    ''
  showEditModal.value = true
}

async function submitEdit() {
  if (!editingRow.value) return
  const chosenSup = assetSuppliers.value.find((s) => s.id === editForm.supplierId)
  const chosenFunder = editForm.fundingSource === 'advanced' ? master.funders.find((f) => f.id === editForm.funderId) : null
  savingEdit.value = true
  try {
    if (editingRow.value.source === 'po' && editingRow.value.poRecord) {
      const p = editingRow.value.poRecord
      await api(`/api/assets/procurements/${p.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          procurementDate: editForm.date,
          expectedDate: p.expected_date || null,
          prNumber: p.pr_number || null,
          poNumber: editForm.poNumber.trim() || p.po_number || null,
          supplierId: chosenSup?.id || p.supplier_id || null,
          supplierName: chosenSup?.name || p.supplier_name,
          vendorType: chosenSup?.vendor_type || p.vendor_type || 'supplier',
          departmentName: p.department_name || null,
          reason: editForm.reason.trim() || p.reason,
          fundingSource: editForm.fundingSource,
          paymentMethod: editForm.paymentMethod,
          funderId: chosenFunder?.id || null,
          funderName: chosenFunder?.name || null,
          notes: editForm.notes.trim() || null,
          items: p.items.map((it) => ({
            id: it.id,
            categoryId: it.category_id,
            name: it.name,
            brandType: it.brand_type || null,
            orderedQuantity: Number(it.ordered_quantity),
            unitPrice: Number(it.unit_price || 0),
            pic: it.pic || null,
            location: it.location || null,
            notes: it.notes || null,
          })),
        }),
      })
    } else if (editingRow.value.source === 'non_po') {
      await api(`/api/assets/receipts/${editingRow.value.rawId}`, {
        method: 'PUT',
        body: JSON.stringify({
          receivedDate: editForm.date,
          supplierId: chosenSup?.id || null,
          supplierName: chosenSup?.name || editingRow.value.vendor,
          fundingSource: editForm.fundingSource,
          paymentMethod: editForm.paymentMethod,
          funderName: chosenFunder?.name || null,
          reason: editForm.reason.trim() || null,
          notes: editForm.notes.trim() || null,
          totalValue: Number(editForm.totalAmount || 0),
        }),
      })
    }
    showEditModal.value = false
    toast.success(`History pembayaran ${editingRow.value.docNo} berhasil diperbarui`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal memperbarui history pembayaran aset')
  } finally {
    savingEdit.value = false
  }
}

async function deleteRow(row: UnifiedAssetHistoryRow) {
  const msg =
    row.source === 'po'
      ? `Hapus pengadaan & history "${row.docNo}" secara permanen?`
      : `Hapus transaksi masuk langsung "${row.docNo}"? Unit aset yang terbit akan dihapus dan kodenya disimpan ke Arsip Kode.`
  if (!window.confirm(msg)) return
  try {
    if (row.source === 'po') {
      await api(`/api/assets/procurements/${row.rawId}`, { method: 'DELETE' })
    } else {
      await api(`/api/assets/receipts/${row.rawId}`, { method: 'DELETE' })
    }
    toast.success(`Data ${row.docNo} berhasil dihapus`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menghapus data')
  }
}

function exportCsv() {
  if (sourceTab.value === 'units') {
    downloadCsv(
      `history-pembelian-per-unit-aset-${todayIso()}.csv`,
      ['Kode Unit', 'Nama Barang', 'Merk / Tipe', 'Tanggal Masuk', 'Sumber', 'Supplier / Toko', 'Harga Perolehan'],
      filteredUnits.value.map((a) => [
        a.code,
        a.name,
        a.brand_type || '-',
        a.entry_date,
        a.acquisition_source === 'procurement' ? `PO (${a.po_number || a.procurement_no || '-'})` : 'Non-PO (Langsung)',
        a.supplier_name || '-',
        Number(a.purchase_value || 0),
      ]),
    )
    toast.success('History per unit aset diunduh (CSV)')
    return
  }
  downloadCsv(
    `history-pembayaran-aset-${todayIso()}.csv`,
    ['Tanggal', 'Sumber', 'Dokumen', 'Referensi', 'Supplier / Toko', 'Kode Unit', 'Sumber Dana', 'Metode', 'Nominal', 'Keterangan'],
    filteredRows.value.map((r) => [
      r.date?.slice(0, 10) || '',
      r.source === 'po' ? 'PO' : 'Non-PO',
      r.docNo,
      r.refLabel,
      r.vendor,
      r.unitCodes.join(', ') || '-',
      r.fundingLabel,
      r.methodLabel,
      r.amount,
      r.note,
    ]),
  )
  toast.success('History pembayaran aset diunduh (CSV)')
}

async function downloadPdf() {
  try {
    const periodText =
      dateFrom.value && dateTo.value
        ? `${formatDate(dateFrom.value)} s/d ${formatDate(dateTo.value)}`
        : dateFrom.value
          ? `Mulai ${formatDate(dateFrom.value)}`
          : dateTo.value
            ? `Sampai ${formatDate(dateTo.value)}`
            : 'Semua Periode'
    const [{ generateInventoryPdf }, companyLogoDataUrl] = await Promise.all([
      import('@/lib/pdf-report'),
      master.company.logoKey ? imageUrlToDataUrl(attachmentUrl(master.company.logoKey)) : Promise.resolve(null),
    ])
    generateInventoryPdf({
      filename: `History-Pembayaran-Aset-${todayIso()}.pdf`,
      reportTitle: 'HISTORY PEMBAYARAN & PEMBELIAN ASET',
      periodLabel: periodText,
      companyName: master.company.name,
      companyTagline: `INVENTRA · ${master.company.tagline}`,
      companyLogoDataUrl,
      summaryStats: [
        { label: 'Transaksi Ditampilkan', value: `${filteredRows.value.length} transaksi` },
        { label: 'Via Pengadaan (PO)', value: `${filteredRows.value.filter((r) => r.source === 'po').length} PO` },
        { label: 'Masuk Langsung Non-PO', value: `${filteredRows.value.filter((r) => r.source === 'non_po').length} Non-PO` },
        { label: 'Total Nominal', value: formatCurrency(filteredNominalTotal.value) },
      ],
      sections: [
        {
          title: 'Daftar History Pembayaran Aset',
          subtitle: `Filter aktif: ${vendorFilter.value === 'all' ? 'Semua Supplier' : vendorFilter.value}`,
          headers: ['Tanggal', 'Sumber', 'No. Dokumen', 'Supplier / Toko', 'Kode Unit', 'Sumber Dana', 'Metode', 'Nominal'],
          rows: filteredRows.value.map((r) => [
            formatDate(r.date),
            r.source === 'po' ? 'PO' : 'Non-PO',
            r.docNo,
            r.vendor,
            r.unitCodes.slice(0, 4).join(', ') || '-',
            r.fundingLabel,
            r.methodLabel,
            formatCurrency(r.amount),
          ]),
        },
      ],
    })
    toast.success('PDF History Pembayaran Aset berhasil diunduh')
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal membuat PDF history pembayaran aset')
  }
}

async function load(force = false) {
  const curVer = getApiCacheVersion()
  if (!force && lastCacheVer === curVer && !loading.value) return
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  loadError.value = ''
  try {
    const [pRes, rRes, sumRes] = await Promise.all([
      api<{ data: AssetProcurement[] }>('/api/assets/procurements'),
      api<{ data: AssetReceiptRecord[] }>('/api/assets/receipts'),
      api<{ data: AssetSummaryPayload }>('/api/assets/summary'),
      master.refresh(false).catch(() => {}),
    ])
    procurements.value = pRes.data || []
    receipts.value = rRes.data || []
    assets.value = sumRes.data.assets || []
    assetSuppliers.value = sumRes.data.suppliers || []
    lastCacheVer = getApiCacheVersion()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Gagal memuat history pembayaran aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load(true))
onActivated(() => void load(false))
</script>

<template>
  <div>
    <section class="page-intro">
      <div>
        <p class="eyebrow">Arsip Nominal &amp; Pembelian Aset</p>
        <h2>History Pembayaran Aset</h2>
        <p>Semua pengadaan aset (PO) dan barang masuk langsung (Non-PO) otomatis tercatat di sini lengkap dengan rincian unit aset yang dibeli.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Segarkan history pembayaran aset" @click="load(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" aria-hidden="true" />
        </button>
        <button type="button" class="primary-button" :disabled="!filteredRows.length" @click="downloadPdf">
          <FileDown :size="16" aria-hidden="true" /> Download PDF
        </button>
        <button type="button" class="secondary-button" :disabled="!filteredRows.length && !filteredUnits.length" @click="exportCsv">
          <Download :size="16" aria-hidden="true" /> Ekspor CSV
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" aria-hidden="true" /> {{ loadError }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <section class="inv-stats-grid">
      <button type="button" class="inv-stat-card clickable modern-hover-card" @click="openStatHistory('all')">
        <div class="inv-stat-icon"><ReceiptText :size="22" aria-hidden="true" /></div>
        <div>
          <span>Semua History</span>
          <strong>{{ unifiedRows.length }}</strong>
          <small>Klik rincian PO &amp; Non-PO</small>
        </div>
      </button>
      <button type="button" class="inv-stat-card clickable modern-hover-card" @click="openStatHistory('po')">
        <div class="inv-stat-icon"><ShoppingBag :size="22" aria-hidden="true" /></div>
        <div>
          <span>Via Pengadaan (PO)</span>
          <strong>{{ poCount }}</strong>
          <small>Klik riwayat nominal PO</small>
        </div>
      </button>
      <button type="button" class="inv-stat-card clickable modern-hover-card" @click="openStatHistory('non_po')">
        <div class="inv-stat-icon"><Truck :size="22" aria-hidden="true" /></div>
        <div>
          <span>Masuk Langsung Non-PO</span>
          <strong>{{ nonPoCount }}</strong>
          <small>Klik riwayat pembelian langsung</small>
        </div>
      </button>
      <button type="button" class="inv-stat-card clickable modern-hover-card" @click="openStatHistory('nominal')">
        <div class="inv-stat-icon"><Wallet :size="22" aria-hidden="true" /></div>
        <div>
          <span>Total Nominal Tercatat</span>
          <strong>{{ formatCurrency(totalRecordedNominal) }}</strong>
          <small>Akumulasi seluruh pembelian aset</small>
        </div>
      </button>
    </section>

    <section class="panel data-panel">
      <div class="record-tabs">
        <button type="button" :class="{ active: sourceTab === 'all' }" @click="sourceTab = 'all'">
          Semua History ({{ unifiedRows.length }})
        </button>
        <button type="button" :class="{ active: sourceTab === 'po' }" @click="sourceTab = 'po'">
          Via Pengadaan / PO ({{ poCount }})
        </button>
        <button type="button" :class="{ active: sourceTab === 'non_po' }" @click="sourceTab = 'non_po'">
          Non-PO / Masuk Langsung ({{ nonPoCount }})
        </button>
        <button type="button" :class="{ active: sourceTab === 'units' }" @click="sourceTab = 'units'">
          History Per Unit Aset ({{ assets.length }})
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" aria-hidden="true" />
          <input
            v-model="search"
            :placeholder="sourceTab === 'units' ? 'Cari kode unit (A-001), nama aset, merk, supplier...' : 'Cari nomor dokumen, PO, kode unit, supplier, keterangan...'"
          />
        </label>
        <div class="date-range-inline">
          <CalendarRange :size="15" aria-hidden="true" />
          <input v-model="dateFrom" type="date" class="compact-date" title="Dari tanggal" />
          <span class="date-sep">s/d</span>
          <input v-model="dateTo" type="date" class="compact-date" title="Sampai tanggal" />
        </div>
        <ModernSelect v-model="vendorFilter" :options="vendorFilterOptions" compact searchable search-placeholder="Cari supplier / toko..." />
        <template v-if="sourceTab !== 'units'">
          <ModernSelect v-model="fundingFilter" :options="fundingFilterOptions" compact />
          <ModernSelect v-model="methodFilter" :options="methodFilterOptions" compact />
        </template>
        <button v-if="hasActiveFilters" type="button" class="secondary-button xs" @click="resetFilters">
          <RotateCcw :size="13" aria-hidden="true" /> Reset
        </button>
      </div>

      <!-- TAB 1-3: UNIFIED HISTORY TABLE (PO & NON-PO) -->
      <div v-if="sourceTab !== 'units'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>
                <button type="button" class="th-sort-btn" @click="sortDir = sortDir === 'asc' ? 'desc' : 'asc'">
                  Tanggal <ArrowUpDown :size="13" aria-hidden="true" /> <span>{{ sortDir === 'asc' ? '↑' : '↓' }}</span>
                </button>
              </th>
              <th>Sumber &amp; Dokumen</th>
              <th>Supplier / Toko</th>
              <th>Unit Aset Dibeli</th>
              <th>Sumber Dana &amp; Metode</th>
              <th>Nominal</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="row in pagedRows" :key="row.id">
              <td style="white-space:nowrap;">{{ formatDate(row.date) }}</td>
              <td>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                  <span class="status-pill" :class="row.source === 'po' ? 'safe' : 'neutral'">{{ row.source === 'po' ? 'PO' : 'Non-PO' }}</span>
                  <strong>{{ row.docNo }}</strong>
                </div>
                <small class="table-sub">{{ row.refLabel }}</small>
              </td>
              <td><strong class="table-main">{{ row.vendor }}</strong></td>
              <td>
                <div v-if="row.unitCodes.length" class="code-chip-cluster">
                  <span v-for="c in row.unitCodes.slice(0, 3)" :key="c" class="asset-code-pill xs">{{ c }}</span>
                  <span v-if="row.unitCodes.length > 3" class="table-sub">+{{ row.unitCodes.length - 3 }}</span>
                </div>
                <small class="table-sub">{{ row.unitsDetail.length }} item · {{ row.note }}</small>
              </td>
              <td>
                <span class="tag-pill">{{ row.fundingLabel }}</span>
                <div class="table-sub" style="margin-top:3px;">{{ row.methodLabel }}</div>
              </td>
              <td style="white-space:nowrap;">
                <strong>{{ formatCurrency(row.amount) }}</strong>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Preview detail history" aria-label="Preview detail" @click="openPreview(row)">
                    <Eye :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button" title="Ubah history transaksi" aria-label="Ubah transaksi" @click="openEdit(row)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus transaksi" aria-label="Hapus transaksi" @click="deleteRow(row)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!loading && !filteredRows.length">
              <td colspan="7">
                <div class="empty-state compact">
                  <Wallet :size="28" aria-hidden="true" />
                  <strong>Belum ada history pembayaran aset yang cocok.</strong>
                  <span>Transaksi akan muncul otomatis saat kamu membuat Pengadaan Aset atau Barang Masuk Langsung.</span>
                </div>
              </td>
            </tr>
            <tr v-if="loading"><td colspan="7"><div class="loading-row">Memuat history pembayaran aset...</div></td></tr>
          </tbody>
        </table>
      </div>

      <!-- TAB 4: PER-UNIT PURCHASE HISTORY -->
      <div v-else class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kode &amp; Unit Aset</th>
              <th>Tanggal Masuk</th>
              <th>Sumber Pembelian</th>
              <th>Supplier / Toko</th>
              <th>Harga Per Unit</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in pagedUnits" :key="a.id">
              <td>
                <div class="asset-item-cell">
                  <span class="asset-code-pill">{{ a.code }}</span>
                  <div>
                    <strong>{{ a.name }}</strong>
                    <div class="table-sub">{{ a.brand_type || '-' }}</div>
                  </div>
                </div>
              </td>
              <td>{{ formatDate(a.entry_date) }}</td>
              <td>
                <span class="status-pill" :class="a.acquisition_source === 'procurement' ? 'safe' : 'neutral'">
                  {{ a.acquisition_source === 'procurement' ? `PO · ${a.po_number || a.procurement_no || '-'}` : 'Non-PO · Langsung' }}
                </span>
              </td>
              <td>{{ a.supplier_name || '-' }}</td>
              <td style="white-space:nowrap;">
                <strong>{{ formatCurrency(a.purchase_value || 0) }}</strong>
              </td>
              <td>
                <button
                  type="button"
                  class="secondary-button xs"
                  @click="router.push({ name: 'assets', query: { search: a.code } })"
                >
                  Lihat Unit
                </button>
              </td>
            </tr>
            <tr v-if="!loading && !filteredUnits.length">
              <td colspan="6"><div class="empty-state compact">Belum ada unit aset yang cocok.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar
        v-model:page="page"
        :total-items="sourceTab === 'units' ? filteredUnits.length : filteredRows.length"
        :page-size="PAGE_SIZE"
      />
    </section>

    <!-- Preview Modal -->
    <BaseModal
      :open="showPreviewModal"
      :title="`Detail History · ${previewRow?.docNo || ''}`"
      eyebrow="Preview History Pembayaran Aset"
      :subtitle="previewRow ? `${previewRow.refLabel} · Tanggal ${formatDate(previewRow.date)}` : ''"
      size="lg"
      @close="showPreviewModal = false"
    >
      <div v-if="previewRow" class="detail-stack">
        <div class="asset-info-grid">
          <div class="asset-info-cell">
            <small>Sumber Transaksi</small>
            <strong>{{ previewRow.source === 'po' ? 'Pengadaan Aset (PO)' : 'Barang Masuk Langsung (Non-PO)' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Supplier / Toko</small>
            <strong>{{ previewRow.vendor }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Sumber Dana &amp; Metode</small>
            <strong>{{ previewRow.fundingLabel }} · {{ previewRow.methodLabel }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Total Nominal</small>
            <strong style="color:#0b7d72;">{{ formatCurrency(previewRow.amount) }}</strong>
          </div>
          <div class="asset-info-cell" style="grid-column:1 / -1;">
            <small>Keterangan / Alasan</small>
            <strong>{{ previewRow.note }}</strong>
          </div>
        </div>

        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Kode / Qty</th>
                <th>Nama Barang &amp; Merk</th>
                <th>Harga Per Unit</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(u, idx) in previewRow.unitsDetail" :key="idx">
                <td><span class="asset-code-pill xs">{{ u.code }}</span></td>
                <td>
                  <strong>{{ u.name }}</strong>
                  <div class="table-sub">{{ u.brand || '-' }}</div>
                </td>
                <td><strong>{{ formatCurrency(u.price) }}</strong></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
      <template #footer>
        <button type="button" class="secondary-button" @click="showPreviewModal = false">Tutup</button>
        <button v-if="previewRow" type="button" class="primary-button" @click="showPreviewModal = false; openEdit(previewRow)">
          <Edit3 :size="15" aria-hidden="true" /> Edit History
        </button>
      </template>
    </BaseModal>

    <!-- Edit History Modal -->
    <BaseModal
      :open="showEditModal"
      :title="`Edit History · ${editingRow?.docNo || ''}`"
      eyebrow="Revisi History Pembayaran Aset"
      size="md"
      @close="showEditModal = false"
    >
      <form id="asset-history-edit-form" class="modal-form" @submit.prevent="submitEdit">
        <div class="form-grid-2">
          <label class="field">
            <span>Tanggal *</span>
            <input v-model="editForm.date" type="date" required />
          </label>
          <label v-if="editingRow?.source === 'po'" class="field">
            <span>Nomor PO</span>
            <input v-model="editForm.poNumber" placeholder="PO-AST-..." />
          </label>
          <label v-else class="field">
            <span>Total Nominal (Rp)</span>
            <CurrencyInput v-model="editForm.totalAmount" placeholder="0" />
          </label>
        </div>

        <div class="field">
          <span>Supplier / Toko Online *</span>
          <ModernSelect v-model="editForm.supplierId" :options="editSupplierOptions" searchable required />
        </div>

        <div class="form-grid-2">
          <div class="field">
            <span>Sumber Dana</span>
            <ModernSelect
              v-model="editForm.fundingSource"
              :options="[
                { value: 'company', label: 'Kas Perusahaan' },
                { value: 'advanced', label: 'Talangan' },
              ]"
            />
          </div>
          <div class="field">
            <span>Metode Bayar</span>
            <ModernSelect
              v-model="editForm.paymentMethod"
              :options="[
                { value: 'transfer', label: 'Transfer Bank' },
                { value: 'cash', label: 'Tunai / Kas' },
              ]"
            />
          </div>
        </div>

        <div v-if="editForm.fundingSource === 'advanced'" class="field">
          <span>Pihak Penalang *</span>
          <ModernSelect v-model="editForm.funderId" :options="funderOptions" searchable required />
        </div>

        <label class="field">
          <span>Keperluan / Keterangan</span>
          <input v-model="editForm.reason" />
        </label>
        <label class="field">
          <span>Catatan Tambahan</span>
          <input v-model="editForm.notes" placeholder="Opsional" />
        </label>
      </form>
      <template #footer>
        <button type="button" class="secondary-button" :disabled="savingEdit" @click="showEditModal = false">Batal</button>
        <button type="submit" form="asset-history-edit-form" class="primary-button" :disabled="savingEdit">
          <Save :size="15" aria-hidden="true" /> {{ savingEdit ? 'Menyimpan...' : 'Simpan Perubahan' }}
        </button>
      </template>
    </BaseModal>

    <StatHistoryModal
      :open="statModalOpen"
      :title="statModalTitle"
      :subtitle="statModalSubtitle"
      :columns="statModalColumns"
      :rows="statModalRows"
      :empty-text="statModalEmpty"
      @close="statModalOpen = false"
    />
  </div>
</template>
