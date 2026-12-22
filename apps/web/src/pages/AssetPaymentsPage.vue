<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  Wallet,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import CurrencyInput from '@/components/CurrencyInput.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import StatCard from '@/components/StatCard.vue'
import {
  api,
  attachmentUrl,
  downloadCsv,
  formatCurrency,
  formatDate,
  formatNumber,
  getApiCacheVersion,
  invalidateApiCache,
  uploadAttachment,
} from '@/lib/api'
import {
  assetPaymentStatusLabel,
  assetPaymentTypeLabel,
  todayIso,
  type AssetPaymentRecord,
  type AssetRecord,
  type AssetSummaryPayload,
} from '@/lib/asset-helpers'
import { useToast } from '@/composables/useToast'

const route = useRoute()
const router = useRouter()
const toast = useToast()

const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
const uploadingProof = ref(false)
let lastCacheVer = -1

const assets = ref<AssetRecord[]>([])
const payments = ref<AssetPaymentRecord[]>([])

const activeTab = ref<'units' | 'ledger'>('units')
const search = ref('')
const payStatusFilter = ref<'all' | 'paid' | 'partial' | 'unpaid'>('all')
const methodFilter = ref<'all' | 'transfer' | 'cash'>('all')
const page = ref(1)
const PAGE_SIZE = 10

// Record / Edit Payment Modal
const showPayModal = ref(false)
const editingPaymentId = ref<string | null>(null)
const form = reactive({
  assetId: '',
  paidAt: todayIso(),
  amount: 0,
  paymentType: 'full' as 'dp' | 'installment' | 'full' | 'reimbursement',
  paymentMethod: 'transfer' as 'cash' | 'transfer',
  fundingSource: 'company' as 'company' | 'advanced',
  funderName: '',
  referenceNo: '',
  proofKey: '',
  notes: '',
})

// Unit Payment Timeline Modal
const showTimelineModal = ref(false)
const timelineAsset = ref<AssetRecord | null>(null)

watch([activeTab, search, payStatusFilter, methodFilter], () => {
  page.value = 1
})

const assetSelectOptions = computed(() =>
  assets.value.map((a) => ({
    value: a.id,
    label: `${a.code} : ${a.name}`,
    sublabel: `Nilai ${formatCurrency(a.purchase_value || 0)} · Sisa ${formatCurrency(a.remaining_amount || 0)}`,
    badge: assetPaymentStatusLabel(a.payment_status),
  })),
)

const selectedAssetForForm = computed(() =>
  assets.value.find((a) => a.id === form.assetId) || null,
)

const filteredUnits = computed(() => {
  const q = search.value.trim().toLowerCase()
  return assets.value.filter((a) => {
    if (payStatusFilter.value !== 'all' && a.payment_status !== payStatusFilter.value) return false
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

const filteredLedger = computed(() => {
  const q = search.value.trim().toLowerCase()
  return payments.value.filter((p) => {
    if (methodFilter.value !== 'all' && p.payment_method !== methodFilter.value) return false
    if (!q) return true
    return (
      p.payment_no.toLowerCase().includes(q) ||
      (p.asset_code || '').toLowerCase().includes(q) ||
      (p.asset_name || '').toLowerCase().includes(q) ||
      (p.reference_no || '').toLowerCase().includes(q) ||
      (p.notes || '').toLowerCase().includes(q)
    )
  })
})

const pagedUnits = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredUnits.value.slice(start, start + PAGE_SIZE)
})

const pagedLedger = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredLedger.value.slice(start, start + PAGE_SIZE)
})

const timelinePayments = computed(() =>
  timelineAsset.value
    ? payments.value.filter((p) => p.asset_id === timelineAsset.value!.id)
    : [],
)

const stats = computed(() => {
  const totalValue = assets.value.reduce((s, a) => s + Number(a.purchase_value || 0), 0)
  const totalPaid = payments.value.reduce((s, p) => s + Number(p.amount || 0), 0)
  const totalUnpaid = assets.value.reduce((s, a) => s + Number(a.remaining_amount || 0), 0)
  const paidUnits = assets.value.filter((a) => a.payment_status === 'paid').length
  const unpaidUnits = assets.value.filter((a) => a.payment_status === 'unpaid' || a.payment_status === 'partial').length
  return { totalValue, totalPaid, totalUnpaid, paidUnits, unpaidUnits, txCount: payments.value.length }
})

async function load(force = false) {
  const curVer = getApiCacheVersion()
  if (!force && lastCacheVer === curVer && !loading.value) return
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  loadError.value = ''
  try {
    const [sumRes, payRes] = await Promise.all([
      api<{ data: AssetSummaryPayload }>('/api/assets/summary'),
      api<{ data: AssetPaymentRecord[] }>('/api/assets/payments'),
    ])
    assets.value = sumRes.data.assets || []
    payments.value = payRes.data || []
    lastCacheVer = getApiCacheVersion()

    if (typeof route.query.assetId === 'string' && route.query.assetId) {
      const found = assets.value.find((a) => a.id === route.query.assetId)
      if (found) {
        if (route.query.action === 'pay') openCreatePayment(found)
        else openTimeline(found)
      }
      void router.replace({ name: 'assets-payments' })
    }
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Gagal memuat riwayat pembayaran aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load(true))
onActivated(() => void load(false))

function openCreatePayment(asset?: AssetRecord) {
  editingPaymentId.value = null
  const target = asset || assets.value.find((a) => Number(a.remaining_amount || 0) > 0) || assets.value[0]
  form.assetId = target?.id || ''
  form.paidAt = todayIso()
  const rem = Number(target?.remaining_amount || target?.purchase_value || 0)
  form.amount = rem
  form.paymentType = rem > 0 && Number(target?.paid_amount || 0) > 0 ? 'installment' : 'full'
  form.paymentMethod = 'transfer'
  form.fundingSource = 'company'
  form.funderName = ''
  form.referenceNo = ''
  form.proofKey = ''
  form.notes = ''
  showPayModal.value = true
}

function openEditPayment(p: AssetPaymentRecord) {
  editingPaymentId.value = p.id
  form.assetId = p.asset_id
  form.paidAt = p.paid_at || todayIso()
  form.amount = Number(p.amount || 0)
  form.paymentType = p.payment_type || 'full'
  form.paymentMethod = p.payment_method || 'transfer'
  form.fundingSource = p.funding_source || 'company'
  form.funderName = p.funder_name || ''
  form.referenceNo = p.reference_no || ''
  form.proofKey = p.proof_key || ''
  form.notes = p.notes || ''
  showPayModal.value = true
}

function openTimeline(asset: AssetRecord) {
  timelineAsset.value = asset
  showTimelineModal.value = true
}

async function handleProofUpload(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  if (!file) return
  uploadingProof.value = true
  try {
    const res = await uploadAttachment(file)
    form.proofKey = res.key
    toast.success(`Bukti "${res.name}" terunggah`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal mengunggah bukti')
  } finally {
    uploadingProof.value = false
    input.value = ''
  }
}

async function submitPayment() {
  if (!form.assetId) {
    toast.error('Pilih unit aset terlebih dahulu.')
    return
  }
  if (Number(form.amount || 0) <= 0) {
    toast.error('Nominal pembayaran harus lebih dari Rp 0.')
    return
  }
  saving.value = true
  try {
    const payload = {
      assetId: form.assetId,
      paidAt: form.paidAt,
      amount: Number(form.amount),
      paymentType: form.paymentType,
      paymentMethod: form.paymentMethod,
      fundingSource: form.fundingSource,
      funderName: form.fundingSource === 'advanced' ? (form.funderName.trim() || null) : null,
      referenceNo: form.referenceNo.trim() || null,
      proofKey: form.proofKey || null,
      notes: form.notes.trim() || null,
    }
    const res = editingPaymentId.value
      ? await api<{ message?: string }>(`/api/assets/payments/${editingPaymentId.value}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      : await api<{ message?: string }>('/api/assets/payments', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
    showPayModal.value = false
    toast.success(res.message || 'Pembayaran unit aset tersimpan')
    await load(true)
    if (timelineAsset.value) {
      timelineAsset.value = assets.value.find((a) => a.id === timelineAsset.value!.id) || null
    }
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menyimpan pembayaran')
  } finally {
    saving.value = false
  }
}

async function removePayment(p: AssetPaymentRecord) {
  if (!window.confirm(`Hapus catatan pembayaran ${p.payment_no} sebesar ${formatCurrency(p.amount)}?`)) return
  try {
    await api(`/api/assets/payments/${p.id}`, { method: 'DELETE' })
    toast.success(`Pembayaran ${p.payment_no} dihapus`)
    await load(true)
    if (timelineAsset.value) {
      timelineAsset.value = assets.value.find((a) => a.id === timelineAsset.value!.id) || null
    }
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menghapus pembayaran')
  }
}

function exportCsv() {
  if (activeTab.value === 'units') {
    downloadCsv(
      `pembayaran-per-unit-aset-${todayIso()}.csv`,
      ['Kode Unit', 'Nama Aset', 'Sumber', 'Harga Perolehan', 'Total Dibayar', 'Sisa Tagihan', 'Status'],
      filteredUnits.value.map((a) => [
        a.code,
        a.name,
        a.acquisition_source === 'procurement' ? `PO ${a.po_number || ''}` : 'Langsung',
        Number(a.purchase_value || 0),
        Number(a.paid_amount || 0),
        Number(a.remaining_amount || 0),
        assetPaymentStatusLabel(a.payment_status),
      ]),
    )
  } else {
    downloadCsv(
      `riwayat-transaksi-pembayaran-aset-${todayIso()}.csv`,
      ['No. Bayar', 'Tanggal', 'Kode Unit', 'Nama Aset', 'Jenis', 'Metode', 'Sumber Dana', 'Nominal', 'Referensi', 'Catatan'],
      filteredLedger.value.map((p) => [
        p.payment_no,
        p.paid_at,
        p.asset_code || '-',
        p.asset_name || '-',
        assetPaymentTypeLabel(p.payment_type),
        p.payment_method === 'cash' ? 'Tunai' : 'Transfer',
        p.funding_source === 'advanced' ? `Talangan (${p.funder_name || '-'})` : 'Perusahaan',
        Number(p.amount || 0),
        p.reference_no || '-',
        p.notes || '-',
      ]),
    )
  }
  toast.success('Data pembayaran aset diunduh (CSV)')
}
</script>

<template>
  <div>
    <section class="page-intro">
      <div>
        <h2>History Pembayaran Per Unit Aset</h2>
        <p>Pantau pembelian, cicilan, DP, pelunasan, dan bukti pembayaran terpisah untuk setiap unit aset yang dibeli.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Segarkan data pembayaran" @click="load(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" aria-hidden="true" />
        </button>
        <button type="button" class="secondary-button" :disabled="!assets.length" @click="exportCsv">
          <Download :size="15" aria-hidden="true" /> Export CSV
        </button>
        <button type="button" class="primary-button" :disabled="!assets.length" @click="openCreatePayment()">
          <Plus :size="16" aria-hidden="true" /> Catat Pembayaran Unit
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" aria-hidden="true" /> {{ loadError }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <section class="stats-grid stats-grid-4">
      <StatCard
        label="Total Nilai Pembelian Aset"
        :value="formatCurrency(stats.totalValue)"
        :hint="`${formatNumber(assets.length)} unit aset tercatat`"
        :icon="Wallet"
      />
      <StatCard
        label="Total Terbayar"
        :value="formatCurrency(stats.totalPaid)"
        :hint="`${formatNumber(stats.txCount)} kali transaksi pembayaran`"
        value-tone="teal"
        :icon="CheckCircle2"
        clickable
        @click="activeTab = 'ledger'"
      />
      <StatCard
        label="Sisa Belum Dibayar"
        :value="formatCurrency(stats.totalUnpaid)"
        :hint="`${formatNumber(stats.unpaidUnits)} unit belum lunas`"
        :value-tone="stats.totalUnpaid > 0 ? 'amber' : 'default'"
        :icon="Clock"
        clickable
        @click="() => { activeTab = 'units'; payStatusFilter = 'unpaid' }"
      />
      <StatCard
        label="Unit Sudah Lunas"
        :value="`${formatNumber(stats.paidUnits)} unit`"
        hint="Pembayaran penuh tercapai"
        value-tone="teal"
        :icon="ReceiptText"
        clickable
        @click="() => { activeTab = 'units'; payStatusFilter = 'paid' }"
      />
    </section>

    <section class="panel data-panel">
      <div class="record-tabs">
        <button type="button" :class="{ active: activeTab === 'units' }" @click="activeTab = 'units'">
          Pembayaran Per Unit Aset ({{ assets.length }})
        </button>
        <button type="button" :class="{ active: activeTab === 'ledger' }" @click="activeTab = 'ledger'">
          Semua Transaksi Pembayaran ({{ payments.length }})
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" aria-hidden="true" />
          <input
            v-model="search"
            :placeholder="activeTab === 'units' ? 'Cari kode unit (A-001), nama aset, supplier, PO...' : 'Cari no. bayar, kode unit, referensi, catatan...'"
          />
        </label>
        <ModernSelect
          v-if="activeTab === 'units'"
          v-model="payStatusFilter"
          :options="[
            { value: 'all', label: 'Semua Status Bayar' },
            { value: 'unpaid', label: 'Belum Bayar' },
            { value: 'partial', label: 'Cicilan / Sebagian' },
            { value: 'paid', label: 'Lunas' },
          ]"
          compact
        />
        <ModernSelect
          v-else
          v-model="methodFilter"
          :options="[
            { value: 'all', label: 'Semua Metode' },
            { value: 'transfer', label: 'Transfer Bank' },
            { value: 'cash', label: 'Tunai / Kas' },
          ]"
          compact
        />
        <button
          v-if="search || payStatusFilter !== 'all' || methodFilter !== 'all'"
          type="button"
          class="secondary-button xs"
          @click="() => { search = ''; payStatusFilter = 'all'; methodFilter = 'all' }"
        >
          <RotateCcw :size="13" aria-hidden="true" /> Reset
        </button>
      </div>

      <!-- TAB 1: PER-UNIT PAYMENT SUMMARY -->
      <div v-if="activeTab === 'units'" class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat status pembayaran per unit aset...</div>
        <div v-else-if="!pagedUnits.length" class="empty-state compact">
          <Wallet :size="28" aria-hidden="true" />
          <strong>Belum ada unit aset yang cocok.</strong>
          <span>Tambahkan unit melalui Pengadaan atau Barang Masuk Aset terlebih dahulu.</span>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>Kode &amp; Unit Aset</th>
              <th>Sumber Pembelian</th>
              <th>Harga Perolehan</th>
              <th>Progress Bayar</th>
              <th>Status</th>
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
                    <div class="table-sub">{{ a.brand_type || '-' }} · {{ formatDate(a.entry_date) }}</div>
                  </div>
                </div>
              </td>
              <td>
                <strong>{{ a.acquisition_source === 'procurement' ? `Via PO (${a.po_number || a.procurement_no})` : 'Masuk Langsung' }}</strong>
                <div class="table-sub">{{ a.supplier_name || 'Tanpa supplier' }}</div>
              </td>
              <td style="white-space:nowrap;">
                <strong>{{ formatCurrency(a.purchase_value || 0) }}</strong>
              </td>
              <td style="min-width:170px;">
                <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px;">
                  <strong>{{ formatCurrency(a.paid_amount || 0) }}</strong>
                  <span class="table-sub">Sisa {{ formatCurrency(a.remaining_amount || 0) }}</span>
                </div>
                <div class="asset-hbar-track">
                  <span
                    class="asset-hbar-fill active"
                    :style="{
                      width: `${Number(a.purchase_value || 0) > 0 ? Math.min(100, Math.round((Number(a.paid_amount || 0) / Number(a.purchase_value || 1)) * 100)) : (Number(a.paid_amount || 0) > 0 ? 100 : 0)}%`,
                    }"
                  />
                </div>
              </td>
              <td>
                <span
                  class="status-pill"
                  :class="a.payment_status === 'paid' ? 'safe' : a.payment_status === 'partial' ? 'low' : 'out'"
                >
                  {{ assetPaymentStatusLabel(a.payment_status) }}
                </span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="secondary-button xs" @click="openCreatePayment(a)">
                    <Plus :size="13" aria-hidden="true" /> Bayar
                  </button>
                  <button type="button" class="icon-button" title="Riwayat pembayaran unit ini" aria-label="Riwayat pembayaran unit" @click="openTimeline(a)">
                    <Eye :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- TAB 2: ALL PAYMENT TRANSACTIONS -->
      <div v-else class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat riwayat transaksi pembayaran...</div>
        <div v-else-if="!pagedLedger.length" class="empty-state compact">
          <ReceiptText :size="28" aria-hidden="true" />
          <strong>Belum ada transaksi pembayaran aset tercatat.</strong>
          <span>Klik "Catat Pembayaran Unit" untuk menambahkan DP, cicilan, atau pelunasan.</span>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>No. Bayar &amp; Tanggal</th>
              <th>Unit Aset</th>
              <th>Jenis &amp; Metode</th>
              <th>Nominal</th>
              <th>Referensi &amp; Bukti</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in pagedLedger" :key="p.id">
              <td style="white-space:nowrap;">
                <strong>{{ p.payment_no }}</strong>
                <div class="table-sub">{{ formatDate(p.paid_at) }}</div>
              </td>
              <td>
                <div class="asset-item-cell">
                  <span class="asset-code-pill xs">{{ p.asset_code }}</span>
                  <div>
                    <strong>{{ p.asset_name }}</strong>
                    <div class="table-sub">{{ p.asset_supplier || (p.po_number ? `PO ${p.po_number}` : 'Langsung') }}</div>
                  </div>
                </div>
              </td>
              <td>
                <strong>{{ assetPaymentTypeLabel(p.payment_type) }}</strong>
                <div class="table-sub">
                  {{ p.payment_method === 'cash' ? 'Tunai / Kas' : 'Transfer Bank' }}
                  · {{ p.funding_source === 'advanced' ? `Talangan (${p.funder_name || '-'})` : 'Perusahaan' }}
                </div>
              </td>
              <td style="white-space:nowrap;">
                <strong style="color:#0b7d72;">{{ formatCurrency(p.amount) }}</strong>
              </td>
              <td>
                <div>{{ p.reference_no || '-' }}</div>
                <div class="table-sub">
                  <a v-if="p.proof_key" :href="attachmentUrl(p.proof_key)" target="_blank" rel="noopener noreferrer" style="color:#0b7d72;text-decoration:underline;">
                    Lihat Bukti
                  </a>
                  <span v-else>{{ p.notes || '-' }}</span>
                </div>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah pembayaran" aria-label="Ubah pembayaran" @click="openEditPayment(p)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus pembayaran" aria-label="Hapus pembayaran" @click="removePayment(p)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar
        v-model:page="page"
        :total-items="activeTab === 'units' ? filteredUnits.length : filteredLedger.length"
        :page-size="PAGE_SIZE"
      />
    </section>

    <!-- Record / Edit Payment Modal -->
    <BaseModal
      :open="showPayModal"
      :title="editingPaymentId ? 'Ubah Catatan Pembayaran Aset' : 'Catat Pembayaran Per Unit Aset'"
      subtitle="Catat DP, cicilan, pelunasan, atau reimbursement untuk satu unit aset tertentu."
      size="lg"
      @close="showPayModal = false"
    >
      <form id="asset-pay-form" class="modal-form asset-modal-form" @submit.prevent="submitPayment">
        <div class="field">
          <span>Unit Aset yang Dibayar *</span>
          <ModernSelect
            v-model="form.assetId"
            :options="assetSelectOptions"
            placeholder="Pilih kode & nama unit aset..."
            searchable
            required
          />
        </div>

        <div v-if="selectedAssetForForm" class="asset-info-grid">
          <div class="asset-info-cell">
            <small>Harga Perolehan Unit</small>
            <strong>{{ formatCurrency(selectedAssetForForm.purchase_value || 0) }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Sudah Dibayar / Sisa</small>
            <strong>{{ formatCurrency(selectedAssetForForm.paid_amount || 0) }} / Sisa {{ formatCurrency(selectedAssetForForm.remaining_amount || 0) }}</strong>
          </div>
        </div>

        <div class="form-grid-2">
          <label class="field">
            <span>Tanggal Pembayaran *</span>
            <input v-model="form.paidAt" type="date" required />
          </label>
          <label class="field">
            <span>Nominal Pembayaran (Rp) *</span>
            <CurrencyInput v-model="form.amount" placeholder="0" />
          </label>
        </div>

        <div class="form-grid-3">
          <div class="field">
            <span>Jenis Pembayaran</span>
            <ModernSelect
              v-model="form.paymentType"
              :options="[
                { value: 'full', label: 'Pelunasan / Penuh' },
                { value: 'dp', label: 'Uang Muka (DP)' },
                { value: 'installment', label: 'Cicilan' },
                { value: 'reimbursement', label: 'Reimbursement' },
              ]"
            />
          </div>
          <div class="field">
            <span>Metode Pembayaran</span>
            <ModernSelect
              v-model="form.paymentMethod"
              :options="[
                { value: 'transfer', label: 'Transfer Bank' },
                { value: 'cash', label: 'Tunai / Kas' },
              ]"
            />
          </div>
          <div class="field">
            <span>Sumber Dana</span>
            <ModernSelect
              v-model="form.fundingSource"
              :options="[
                { value: 'company', label: 'Dana Perusahaan' },
                { value: 'advanced', label: 'Talangan' },
              ]"
            />
          </div>
        </div>

        <div class="form-grid-2">
          <label v-if="form.fundingSource === 'advanced'" class="field">
            <span>Nama Penalang</span>
            <input v-model="form.funderName" placeholder="Nama pihak penalang" />
          </label>
          <label class="field">
            <span>No. Referensi / Kwitansi / Transfer</span>
            <input v-model="form.referenceNo" placeholder="Contoh: TRF-2026-009" />
          </label>
          <div class="field">
            <span>Lampiran Bukti Bayar (Opsional)</span>
            <div style="display:flex;align-items:center;gap:8px;">
              <label class="secondary-button xs" style="cursor:pointer;">
                <Upload :size="14" aria-hidden="true" /> {{ uploadingProof ? 'Mengunggah...' : (form.proofKey ? 'Ganti Bukti' : 'Upload Bukti') }}
                <input type="file" accept=".jpg,.jpeg,.png,.webp,.pdf" hidden :disabled="uploadingProof" @change="handleProofUpload" />
              </label>
              <a v-if="form.proofKey" :href="attachmentUrl(form.proofKey)" target="_blank" rel="noopener noreferrer" style="font-size:12px;color:#0b7d72;text-decoration:underline;">
                Lihat File
              </a>
            </div>
          </div>
        </div>

        <label class="field">
          <span>Catatan Pembayaran</span>
          <textarea v-model="form.notes" rows="2" placeholder="Keterangan cicilan ke-..., bank tujuan, dll." />
        </label>
      </form>

      <template #footer>
        <button type="button" class="secondary-button" :disabled="saving" @click="showPayModal = false">Batal</button>
        <button type="submit" form="asset-pay-form" class="primary-button" :disabled="saving || !form.assetId">
          <Save :size="15" aria-hidden="true" /> {{ saving ? 'Menyimpan...' : 'Simpan Pembayaran' }}
        </button>
      </template>
    </BaseModal>

    <!-- Unit Payment Timeline Modal -->
    <BaseModal
      :open="showTimelineModal"
      :title="timelineAsset ? `Riwayat Pembayaran ${timelineAsset.code} : ${timelineAsset.name}` : 'Riwayat Pembayaran Unit'"
      size="lg"
      @close="showTimelineModal = false"
    >
      <div v-if="timelineAsset" class="detail-stack">
        <div class="asset-info-grid">
          <div class="asset-info-cell">
            <small>Harga Perolehan</small>
            <strong>{{ formatCurrency(timelineAsset.purchase_value || 0) }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Total Dibayar</small>
            <strong style="color:#0b7d72;">{{ formatCurrency(timelineAsset.paid_amount || 0) }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Sisa Tagihan</small>
            <strong>{{ formatCurrency(timelineAsset.remaining_amount || 0) }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Status Pembayaran</small>
            <strong>{{ assetPaymentStatusLabel(timelineAsset.payment_status) }}</strong>
          </div>
        </div>

        <div v-if="!timelinePayments.length" class="empty-state compact">
          Belum ada riwayat pembayaran untuk unit {{ timelineAsset.code }}.
        </div>
        <ul v-else class="payment-timeline-list">
          <li v-for="p in timelinePayments" :key="p.id" class="payment-timeline-item">
            <div>
              <strong>{{ p.payment_no }} · {{ assetPaymentTypeLabel(p.payment_type) }}</strong>
              <div class="table-sub">
                {{ formatDate(p.paid_at) }} · {{ p.payment_method === 'cash' ? 'Tunai' : 'Transfer' }}
                <template v-if="p.reference_no"> · Ref: {{ p.reference_no }}</template>
              </div>
              <div v-if="p.notes" class="table-sub">{{ p.notes }}</div>
            </div>
            <div style="text-align:right;">
              <strong style="color:#0b7d72;">{{ formatCurrency(p.amount) }}</strong>
              <div style="display:flex;gap:4px;justify-content:flex-end;margin-top:4px;">
                <a v-if="p.proof_key" :href="attachmentUrl(p.proof_key)" target="_blank" rel="noopener noreferrer" class="secondary-button xs">Bukti</a>
                <button type="button" class="icon-button" aria-label="Ubah pembayaran" @click="openEditPayment(p)"><Edit3 :size="13" aria-hidden="true" /></button>
                <button type="button" class="icon-button danger" aria-label="Hapus pembayaran" @click="removePayment(p)"><Trash2 :size="13" aria-hidden="true" /></button>
              </div>
            </div>
          </li>
        </ul>
      </div>
      <template v-if="timelineAsset" #footer>
        <button type="button" class="secondary-button" @click="showTimelineModal = false">Tutup</button>
        <button type="button" class="primary-button" @click="() => { showTimelineModal = false; openCreatePayment(timelineAsset!) }">
          <Plus :size="14" aria-hidden="true" /> Tambah Pembayaran Unit Ini
        </button>
      </template>
    </BaseModal>
  </div>
</template>
