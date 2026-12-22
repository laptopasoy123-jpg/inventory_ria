<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { Calendar, Check, Download, FileText, Image as ImageIcon } from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import { useToast } from '@/composables/useToast'
import { attachmentUrl, formatCurrency, formatDate, formatNumber, imageUrlToDataUrl } from '@/lib/api'
import { useMasterStore } from '@/stores/master'

export interface ExportableAsset {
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
  status: 'active' | 'missing' | 'sold' | 'disposed' | 'other_out'
  exit_date: string | null
  exit_type: 'sold' | 'disposed' | 'other_out' | null
  exit_value: number
  exit_notes?: string | null
  asset_categories?: { id: string; prefix: string; name: string } | null
}

const props = withDefaults(
  defineProps<{
    open: boolean
    assets: ExportableAsset[]
    categories: Array<{ id: string; prefix: string; name: string }>
    locations: Array<{ id: string; name: string }>
    defaultScope?: 'all' | 'list' | 'exits'
  }>(),
  {
    defaultScope: 'all',
  },
)

const emit = defineEmits<{ close: [] }>()

const toast = useToast()
const master = useMasterStore()
const exporting = ref(false)
const activePreset = ref<'all' | 'month' | '3months' | 'year' | 'custom'>('all')

const form = reactive({
  dateFrom: '',
  dateTo: '',
  categoryId: 'all',
  location: 'all',
  listStatus: 'all' as 'all' | 'active' | 'exited',
  includeBalanceSheet: true,
  includeList: true,
  includeExits: true,
  includeDistribution: true,
  includePhotos: true,
})

function isoDate(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function applyPreset(preset: 'all' | 'month' | '3months' | 'year') {
  activePreset.value = preset
  const now = new Date()
  if (preset === 'all') {
    form.dateFrom = ''
    form.dateTo = ''
    return
  }
  form.dateTo = isoDate(now)
  if (preset === 'month') {
    form.dateFrom = isoDate(new Date(now.getFullYear(), now.getMonth(), 1))
  } else if (preset === '3months') {
    form.dateFrom = isoDate(new Date(now.getFullYear(), now.getMonth() - 2, 1))
  } else {
    form.dateFrom = `${now.getFullYear()}-01-01`
  }
}

watch(
  () => props.open,
  (isOpen) => {
    if (!isOpen) return
    if (props.defaultScope === 'exits') {
      form.includeBalanceSheet = true
      form.includeList = false
      form.includeExits = true
      form.includeDistribution = false
    } else if (props.defaultScope === 'list') {
      form.includeBalanceSheet = true
      form.includeList = true
      form.includeExits = false
      form.includeDistribution = true
    } else {
      form.includeBalanceSheet = true
      form.includeList = true
      form.includeExits = true
      form.includeDistribution = true
    }
    form.includePhotos = true
    form.listStatus = 'all'
    form.categoryId = 'all'
    form.location = 'all'
  },
)

const categoryOptions = computed(() => [
  { value: 'all', label: 'Semua Kategori' },
  ...props.categories.map((c) => ({ value: c.id, label: `${c.prefix} — ${c.name}` })),
])

const locationOptions = computed(() => {
  const names = new Set<string>(props.locations.map((l) => l.name))
  for (const a of props.assets) if (a.location) names.add(a.location)
  return [
    { value: 'all', label: 'Semua Lokasi' },
    ...[...names].sort((a, b) => a.localeCompare(b)).map((n) => ({ value: n, label: n })),
  ]
})

const listStatusOptions = [
  { value: 'all', label: 'Semua Status' },
  { value: 'active', label: 'Hanya Aktif' },
  { value: 'exited', label: 'Hanya Keluar' },
]

function inDateRange(dateStr?: string | null): boolean {
  if (!form.dateFrom && !form.dateTo) return true
  if (!dateStr) return false
  const iso = String(dateStr).slice(0, 10)
  if (form.dateFrom && iso < form.dateFrom) return false
  if (form.dateTo && iso > form.dateTo) return false
  return true
}

const baseScoped = computed(() =>
  props.assets.filter((a) => {
    if (form.categoryId !== 'all' && a.category_id !== form.categoryId) return false
    if (form.location !== 'all' && a.location !== form.location) return false
    return true
  }),
)

const matchedListAssets = computed(() =>
  baseScoped.value.filter((a) => {
    if (!inDateRange(a.entry_date)) return false
    if (form.listStatus === 'active' && a.status !== 'active') return false
    if (form.listStatus === 'exited' && a.status === 'active') return false
    return true
  }),
)

const matchedExitedAssets = computed(() =>
  baseScoped.value
    .filter((a) => a.status !== 'active' && inDateRange(a.exit_date))
    .sort((a, b) => (b.exit_date || '').localeCompare(a.exit_date || '')),
)

// Balance Sheet / Neraca Posisi Nilai Aset per tanggal cutoff (dateTo or today)
const balanceSheet = computed(() => {
  const cutoffIso = form.dateTo || isoDate(new Date())
  const startIso = form.dateFrom || ''

  const valOf = (a: ExportableAsset) => Number(a.purchase_value || 0)
  const entryOf = (a: ExportableAsset) => String(a.entry_date || '').slice(0, 10)
  const exitOf = (a: ExportableAsset) => (a.status !== 'active' && a.exit_date ? String(a.exit_date).slice(0, 10) : '')

  // Opening balance: entered before startIso and still active at startIso
  const openingRows = startIso
    ? baseScoped.value.filter((a) => {
        const e = entryOf(a)
        const x = exitOf(a)
        return Boolean(e) && e < startIso && (!x || x >= startIso)
      })
    : []

  // Additions during [startIso, cutoffIso]
  const additionRows = baseScoped.value.filter((a) => {
    const e = entryOf(a)
    if (!e) return false
    if (startIso && e < startIso) return false
    return e <= cutoffIso
  })

  // Disposals during [startIso, cutoffIso]
  const disposalRows = baseScoped.value.filter((a) => {
    const x = exitOf(a)
    if (!x) return false
    if (startIso && x < startIso) return false
    return x <= cutoffIso
  })

  // Closing active assets as of cutoffIso
  const closingRows = baseScoped.value.filter((a) => {
    const e = entryOf(a)
    const x = exitOf(a)
    return Boolean(e) && e <= cutoffIso && (!x || x > cutoffIso)
  })

  const openingValue = openingRows.reduce((s, a) => s + valOf(a), 0)
  const additionsValue = additionRows.reduce((s, a) => s + valOf(a), 0)
  const disposalsBookValue = disposalRows.reduce((s, a) => s + valOf(a), 0)
  const soldProceeds = disposalRows
    .filter((a) => a.exit_type === 'sold')
    .reduce((s, a) => s + Number(a.exit_value || 0), 0)
  const closingValue = closingRows.reduce((s, a) => s + valOf(a), 0)

  const byCategory = props.categories
    .map((c) => {
      const rows = closingRows.filter((a) => a.category_id === c.id)
      const value = rows.reduce((s, a) => s + valOf(a), 0)
      return {
        prefix: c.prefix,
        name: c.name,
        count: rows.length,
        value,
        sharePct: closingValue > 0 ? Math.round((value / closingValue) * 100) : 0,
      }
    })
    .filter((r) => r.count > 0)

  const locMap = new Map<string, { location: string; count: number; value: number }>()
  for (const a of closingRows) {
    const loc = (a.location || 'Lainnya').trim()
    const entry = locMap.get(loc) || { location: loc, count: 0, value: 0 }
    entry.count += 1
    entry.value += valOf(a)
    locMap.set(loc, entry)
  }
  const byLocation = [...locMap.values()].sort((a, b) => b.value - a.value || b.count - a.count)

  return {
    cutoffLabel: formatDate(cutoffIso),
    hasRangeStart: Boolean(startIso),
    openingCount: openingRows.length,
    openingValue,
    additionsCount: additionRows.length,
    additionsValue,
    disposalsCount: disposalRows.length,
    disposalsBookValue,
    soldProceeds,
    closingCount: closingRows.length,
    closingValue,
    byCategory,
    byLocation,
  }
})

const matchedDistributionPool = computed(() => {
  if (!form.dateFrom && !form.dateTo) return baseScoped.value
  const map = new Map<string, ExportableAsset>()
  for (const a of matchedListAssets.value) map.set(a.id, a)
  for (const a of matchedExitedAssets.value) map.set(a.id, a)
  return [...map.values()]
})

const computedByCategory = computed(() => {
  return props.categories
    .map((c) => {
      const rows = matchedDistributionPool.value.filter((a) => a.category_id === c.id)
      const active = rows.filter((a) => a.status === 'active').length
      return { prefix: c.prefix, name: c.name, total: rows.length, active, exited: rows.length - active }
    })
    .filter((r) => r.total > 0)
})

const computedByLocation = computed(() => {
  const map = new Map<string, { location: string; total: number; active: number; exited: number }>()
  for (const a of matchedDistributionPool.value) {
    const loc = (a.location || 'Lainnya').trim()
    const entry = map.get(loc) || { location: loc, total: 0, active: 0, exited: 0 }
    entry.total += 1
    if (a.status === 'active') entry.active += 1
    else entry.exited += 1
    map.set(loc, entry)
  }
  return [...map.values()].sort((a, b) => b.total - a.total)
})

const periodLabel = computed(() => {
  if (form.dateFrom && form.dateTo) {
    return `${formatDate(form.dateFrom)} – ${formatDate(form.dateTo)}`
  }
  if (form.dateFrom) return `Mulai ${formatDate(form.dateFrom)}`
  if (form.dateTo) return `Sampai ${formatDate(form.dateTo)}`
  return `Per ${formatDate(isoDate(new Date()))}`
})

const hasSelectedSection = computed(
  () => form.includeBalanceSheet || form.includeList || form.includeExits || form.includeDistribution,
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

function exitDirectionLabel(t?: string | null) {
  const map: Record<string, string> = {
    sold: 'Dijual',
    disposed: 'Dimusnahkan',
    other_out: 'Keluar Lainnya',
  }
  return (t && map[t]) || '—'
}

function categoryNameOf(a: ExportableAsset) {
  if (a.asset_categories) return `${a.asset_categories.prefix} · ${a.asset_categories.name}`
  const found = props.categories.find((c) => c.id === a.category_id)
  return found ? `${found.prefix} · ${found.name}` : '—'
}

async function handleDownload() {
  if (!hasSelectedSection.value) {
    toast.error('Pilih minimal satu jenis laporan untuk diunduh.')
    return
  }
  if (form.dateFrom && form.dateTo && form.dateFrom > form.dateTo) {
    toast.error('Tanggal awal tidak boleh lebih besar dari tanggal akhir.')
    return
  }

  exporting.value = true
  try {
    const [{ generateAssetPdf }, logoDataUrl] = await Promise.all([
      import('@/lib/asset-pdf-report'),
      master.company.logoKey ? imageUrlToDataUrl(attachmentUrl(master.company.logoKey)) : Promise.resolve(null),
    ])

    const photoMap = new Map<string, string | null>()
    if (form.includePhotos) {
      const relevantAssets: ExportableAsset[] = []
      if (form.includeList) relevantAssets.push(...matchedListAssets.value)
      if (form.includeExits) relevantAssets.push(...matchedExitedAssets.value)
      const uniqueKeys = Array.from(new Set(relevantAssets.map((a) => a.photo_key).filter((k): k is string => Boolean(k))))
      await Promise.all(
        uniqueKeys.map(async (key) => {
          photoMap.set(key, await imageUrlToDataUrl(attachmentUrl(key)))
        }),
      )
    }

    const toRow = (a: ExportableAsset) => ({
      code: a.code,
      category: categoryNameOf(a),
      name: a.name,
      brandType: a.brand_type || '—',
      pic: a.pic,
      location: a.location,
      entryDate: formatDate(a.entry_date),
      purchaseValue: formatCurrency(a.purchase_value || 0),
      status: statusLabel(a.status),
      exitDate: a.exit_date ? formatDate(a.exit_date) : '—',
      exitType: exitDirectionLabel(a.exit_type),
      exitValue: a.exit_type === 'sold' && Number(a.exit_value) > 0 ? formatCurrency(a.exit_value) : '—',
      notes: a.notes || '—',
      exitNotes: a.exit_notes || '—',
      photoDataUrl: form.includePhotos && a.photo_key ? photoMap.get(a.photo_key) || null : null,
    })

    const bs = balanceSheet.value
    const reportTitle =
      form.includeBalanceSheet && !form.includeList && !form.includeExits && !form.includeDistribution
        ? 'Laporan Neraca Nilai Aset'
        : form.includeExits && !form.includeList && !form.includeBalanceSheet && !form.includeDistribution
          ? 'Laporan Rekap Aset Keluar'
          : 'Laporan Manajemen & Neraca Aset'

    const suffix = form.dateFrom || form.dateTo ? `${form.dateFrom || 'awal'}_sd_${form.dateTo || 'akhir'}` : isoDate(new Date())

    generateAssetPdf({
      filename: `laporan-aset-${suffix}.pdf`,
      reportTitle,
      periodLabel: periodLabel.value,
      companyName: master.company.name,
      companyTagline: master.company.tagline,
      companyLogoDataUrl: logoDataUrl,
      summaryStats: [
        { label: `Nilai Aset Aktif (Per ${bs.cutoffLabel})`, value: formatCurrency(bs.closingValue) },
        { label: 'Aset Aktif', value: `${formatNumber(bs.closingCount)} aset` },
        { label: 'Nilai Keluar (Periode)', value: formatCurrency(bs.disposalsBookValue) },
        { label: 'Hasil Penjualan', value: formatCurrency(bs.soldProceeds) },
      ],
      allAssets: matchedListAssets.value.map(toRow),
      exitedAssets: matchedExitedAssets.value.map(toRow),
      byCategory: computedByCategory.value,
      byLocation: computedByLocation.value,
      balanceSheet: bs,
      includeBalanceSheet: form.includeBalanceSheet,
      includeList: form.includeList,
      includeExits: form.includeExits,
      includeDistribution: form.includeDistribution,
      includePhotos: form.includePhotos,
    })

    toast.success('Laporan PDF aset berhasil diunduh')
    emit('close')
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal membuat laporan PDF aset')
  } finally {
    exporting.value = false
  }
}
</script>

<template>
  <BaseModal
    :open="open"
    title="Download Laporan & Neraca PDF Aset"
    subtitle="Pilih rentang tanggal dan jenis laporan (termasuk Neraca Nilai Aset per tanggal akhir) yang ingin diunduh."
    size="lg"
    @close="emit('close')"
  >
    <form id="asset-pdf-export-form" class="modal-form asset-modal-form" @submit.prevent="handleDownload">
      <!-- 1. Rentang Tanggal + Preset Cepat -->
      <div class="field">
        <div class="field-label-row">
          <span>1. Rentang Tanggal Laporan</span>
          <div class="pdf-preset-row">
            <button type="button" class="pdf-preset-btn" :class="{ active: activePreset === 'all' }" @click="applyPreset('all')">
              Semua
            </button>
            <button type="button" class="pdf-preset-btn" :class="{ active: activePreset === 'month' }" @click="applyPreset('month')">
              Bulan Ini
            </button>
            <button type="button" class="pdf-preset-btn" :class="{ active: activePreset === '3months' }" @click="applyPreset('3months')">
              3 Bulan
            </button>
            <button type="button" class="pdf-preset-btn" :class="{ active: activePreset === 'year' }" @click="applyPreset('year')">
              Tahun Ini
            </button>
          </div>
        </div>

        <div class="form-grid-2">
          <label class="field">
            <span>Dari Tanggal</span>
            <input v-model="form.dateFrom" type="date" @input="activePreset = 'custom'" />
          </label>
          <label class="field">
            <span>Sampai Tanggal (Cutoff Neraca)</span>
            <input v-model="form.dateTo" type="date" @input="activePreset = 'custom'" />
          </label>
        </div>
      </div>

      <!-- 2. Filter Tambahan (Kategori & Lokasi) -->
      <div class="form-grid-2">
        <div class="field">
          <span>Filter Kategori</span>
          <ModernSelect v-model="form.categoryId" :options="categoryOptions" searchable search-placeholder="Cari kategori..." />
        </div>
        <div class="field">
          <span>Filter Lokasi</span>
          <ModernSelect v-model="form.location" :options="locationOptions" searchable search-placeholder="Cari lokasi..." />
        </div>
      </div>

      <!-- 3. Pilih Jenis Laporan yang Ingin Diunduh -->
      <div class="field">
        <span>2. Pilih Laporan yang Disertakan *</span>
        <div class="pdf-section-checklist">
          <label class="pdf-check-card pdf-check-main" :class="{ checked: form.includeBalanceSheet }">
            <input v-model="form.includeBalanceSheet" type="checkbox" />
            <span class="approval-check-box"><Check :size="12" /></span>
            <div class="pdf-check-copy">
              <strong>Laporan Neraca &amp; Posisi Nilai Aset (Rp)</strong>
              <small>
                Saldo awal, penambahan aset masuk, pengurangan aset keluar, dan total posisi nilai aset aktif per
                <strong>{{ balanceSheet.cutoffLabel }}</strong> beserta rincian nilai per kategori &amp; lokasi.
              </small>
            </div>
            <span class="pdf-count-pill">{{ formatCurrency(balanceSheet.closingValue) }}</span>
          </label>

          <div class="pdf-check-card" :class="{ checked: form.includeList }">
            <label class="pdf-check-main">
              <input v-model="form.includeList" type="checkbox" />
              <span class="approval-check-box"><Check :size="12" /></span>
              <div class="pdf-check-copy">
                <strong>Daftar Aset Perusahaan</strong>
                <small>Menampilkan aset masuk pada periode terpilih lengkap dengan nilai rupiah, PIC, lokasi, dan status.</small>
              </div>
              <span class="pdf-count-pill">{{ matchedListAssets.length }} aset</span>
            </label>
            <div v-if="form.includeList" class="pdf-check-sub">
              <span>Status di Daftar:</span>
              <div class="pdf-sub-pills">
                <button
                  v-for="opt in listStatusOptions"
                  :key="opt.value"
                  type="button"
                  class="pdf-preset-btn"
                  :class="{ active: form.listStatus === opt.value }"
                  @click="form.listStatus = opt.value as 'all' | 'active' | 'exited'"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </div>

          <label class="pdf-check-card pdf-check-main" :class="{ checked: form.includeExits }">
            <input v-model="form.includeExits" type="checkbox" />
            <span class="approval-check-box"><Check :size="12" /></span>
            <div class="pdf-check-copy">
              <strong>Rekap Aset Keluar</strong>
              <small>Aset yang dijual, dimusnahkan, atau keluar lainnya beserta nilai awal dan nilai penjualan.</small>
            </div>
            <span class="pdf-count-pill">{{ matchedExitedAssets.length }} aset</span>
          </label>

          <label class="pdf-check-card pdf-check-main" :class="{ checked: form.includeDistribution }">
            <input v-model="form.includeDistribution" type="checkbox" />
            <span class="approval-check-box"><Check :size="12" /></span>
            <div class="pdf-check-copy">
              <strong>Ringkasan Distribusi Unit Kategori &amp; Lokasi</strong>
              <small>Tabel rekap jumlah unit aset aktif dan keluar per kategori kode dan per lokasi penempatan.</small>
            </div>
            <span class="pdf-count-pill">{{ computedByCategory.length }} kat · {{ computedByLocation.length }} lok</span>
          </label>
        </div>
      </div>

      <!-- 4. Opsi Foto & Ringkasan Periode -->
      <div class="pdf-export-footer-strip">
        <label class="approval-check-label" :class="{ checked: form.includePhotos }">
          <input v-model="form.includePhotos" type="checkbox" />
          <span class="approval-check-box"><Check :size="12" /></span>
          <ImageIcon :size="13" />
          <span>Sertakan foto aset di PDF</span>
        </label>
        <span class="pdf-period-tag">
          <Calendar :size="13" /> {{ periodLabel }}
        </span>
      </div>
    </form>

    <template #footer>
      <button type="button" class="secondary-button" :disabled="exporting" @click="emit('close')">Batal</button>
      <button
        type="submit"
        form="asset-pdf-export-form"
        class="primary-button"
        :disabled="exporting || !hasSelectedSection"
      >
        <Download v-if="!exporting" :size="15" />
        <FileText v-else :size="15" />
        {{ exporting ? 'Menyiapkan PDF...' : 'Download PDF Sekarang' }}
      </button>
    </template>
  </BaseModal>
</template>
