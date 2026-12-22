<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArchiveX,
  ArrowRightLeft,
  BadgeDollarSign,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  FileText,
  Flame,
  Hash,
  ImagePlus,
  Landmark,
  LogOut,
  Plus,
  ReceiptText,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Trash2,
} from '@lucide/vue'
import AssetPdfExportModal from '@/components/AssetPdfExportModal.vue'
import BaseModal from '@/components/BaseModal.vue'
import CurrencyInput from '@/components/CurrencyInput.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import StatCard from '@/components/StatCard.vue'
import { useToast } from '@/composables/useToast'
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
  assetArchiveReasonLabel,
  assetAuditLabel,
  assetExitLabel,
  assetStatusLabel,
  todayIso,
  type AssetCategory,
  type AssetCodeArchive,
  type AssetExitType,
  type AssetItemName,
  type AssetRecord,
  type AssetRefOption,
  type AssetStatus,
  type AssetSummaryPayload,
} from '@/lib/asset-helpers'

type AssetTab = 'list' | 'archives' | 'exits'

const route = useRoute()
const router = useRouter()
const toast = useToast()

const activeTab = ref<AssetTab>('list')
const loading = ref(true)
const loadError = ref('')
const saving = ref(false)
let lastCacheVer = -1

const categories = ref<AssetCategory[]>([])
const itemNames = ref<AssetItemName[]>([])
const locations = ref<AssetRefOption[]>([])
const pics = ref<AssetRefOption[]>([])
const assets = ref<AssetRecord[]>([])
const codeArchives = ref<AssetCodeArchive[]>([])
const nextCodes = ref<Record<string, string>>({})
const stats = ref<AssetSummaryPayload['stats']>({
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
})

// Filters & pagination
const search = ref('')
const categoryFilter = ref<string>('all')
const locationFilter = ref<string>('all')
const statusFilter = ref<'all' | AssetStatus>('all')
const exitTypeFilter = ref<'all' | AssetExitType>('all')
const page = ref(1)
const PAGE_SIZE = 10

// Asset Create / Edit Modal
const showAssetModal = ref(false)
const editingAsset = ref<AssetRecord | null>(null)
const uploadingPhoto = ref(false)
const isDraggingPhoto = ref(false)
const showPdfModal = ref(false)
const assetForm = reactive({
  categoryId: '',
  name: '',
  brandType: '',
  pic: '',
  location: '',
  entryDate: todayIso(),
  purchaseValue: 0,
  photoKey: '',
  notes: '',
})

// Asset Exit Modal (Dijual / Dimusnahkan / Lainnya)
const showExitModal = ref(false)
const editingExitAsset = ref<AssetRecord | null>(null)
const exitForm = reactive({
  assetId: '',
  exitType: 'sold' as AssetExitType,
  exitDate: todayIso(),
  exitValue: 0,
  exitNotes: '',
})
const selectedExitAsset = computed<AssetRecord | null>(() => {
  if (exitForm.assetId) {
    const found = assets.value.find((a) => a.id === exitForm.assetId)
    if (found) return found
  }
  return editingExitAsset.value
})

// Asset Detail Modal
const showDetailModal = ref(false)
const detailAsset = ref<AssetRecord | null>(null)

function syncFromRoute() {
  if (route.name === 'assets-out' || route.meta.tab === 'exits') {
    activeTab.value = 'exits'
  } else if (route.query.tab === 'archives') {
    activeTab.value = 'archives'
  } else {
    activeTab.value = 'list'
  }
  if (typeof route.query.search === 'string' && route.query.search.trim()) {
    search.value = route.query.search.trim()
  }
  if (typeof route.query.category === 'string' && route.query.category) {
    categoryFilter.value = route.query.category
  }
  if (typeof route.query.location === 'string' && route.query.location) {
    locationFilter.value = route.query.location
  }
  if (typeof route.query.status === 'string' && ['active', 'missing', 'sold', 'disposed', 'other_out'].includes(route.query.status)) {
    statusFilter.value = route.query.status as AssetStatus
  }
  if (typeof route.query.exitType === 'string' && ['sold', 'disposed', 'other_out'].includes(route.query.exitType)) {
    exitTypeFilter.value = route.query.exitType as AssetExitType
  }
}

function goTab(tab: AssetTab) {
  activeTab.value = tab
  page.value = 1
  if (tab === 'exits') {
    if (route.name !== 'assets-out') void router.push({ name: 'assets-out' })
  } else if (tab === 'archives') {
    void router.push({ name: 'assets', query: { tab: 'archives' } })
  } else {
    if (route.name !== 'assets' || route.query.tab === 'archives') {
      void router.push({ name: 'assets' })
    }
  }
}

watch(
  () => [route.name, route.query.tab, route.query.search, route.query.category, route.query.location, route.query.status, route.query.exitType, route.query.action],
  () => {
    syncFromRoute()
    page.value = 1
    if (route.query.action === 'new' && !loading.value) {
      openCreateAsset()
      void router.replace({ name: 'assets' })
    } else if (route.query.action === 'exit' && !loading.value) {
      openExitModal()
      void router.replace({ name: 'assets-out' })
    }
  },
  { immediate: true },
)

watch([search, categoryFilter, locationFilter, statusFilter, exitTypeFilter, activeTab], () => {
  page.value = 1
})

async function fetchAssets(force = false) {
  const curVer = getApiCacheVersion()
  if (!force && lastCacheVer === curVer && !loading.value) return
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  loadError.value = ''
  try {
    const res = await api<{ data: AssetSummaryPayload }>('/api/assets/summary')
    categories.value = res.data.categories || []
    itemNames.value = res.data.itemNames || []
    locations.value = res.data.locations || []
    pics.value = res.data.pics || []
    assets.value = res.data.assets || []
    codeArchives.value = res.data.codeArchives || []
    nextCodes.value = res.data.nextCodes || {}
    stats.value = res.data.stats
    lastCacheVer = getApiCacheVersion()
    if (route.query.action === 'new') {
      openCreateAsset()
      void router.replace({ name: 'assets' })
    } else if (route.query.action === 'exit') {
      openExitModal()
      void router.replace({ name: 'assets-out' })
    }
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Gagal memuat data aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void fetchAssets(true))
onActivated(() => void fetchAssets(false))

const statusLabel = assetStatusLabel
const exitDirectionLabel = assetExitLabel

function categoryNameOf(asset: AssetRecord) {
  if (asset.asset_categories) {
    return `${asset.asset_categories.prefix} · ${asset.asset_categories.name}`
  }
  const cat = categories.value.find((c) => c.id === asset.category_id)
  return cat ? `${cat.prefix} · ${cat.name}` : '-'
}

// Compute latest used code & next sequential code per category considering BOTH live assets AND codeArchives
function formatAssetCode(prefix: string, seq: number) {
  return `${prefix.toUpperCase()}-${String(seq).padStart(3, '0')}`
}

const categoryCodeStats = computed(() => {
  const map = new Map<string, { lastSeq: number; lastCode: string | null; nextCode: string; archivedCount: number }>()
  const usedCodes = new Set<string>()
  for (const a of assets.value) usedCodes.add(String(a.code || '').toUpperCase())
  for (const arch of codeArchives.value) usedCodes.add(String(arch.code || '').toUpperCase())

  for (const c of categories.value) {
    const pfx = c.prefix.toUpperCase()
    let maxSeq = 0
    let lastCode: string | null = null
    let archivedCount = 0

    for (const a of assets.value) {
      const upper = String(a.code || '').toUpperCase()
      const pMatch = upper.match(/^([A-Z]+)-(\d+)$/)
      if (a.category_id !== c.id && pMatch?.[1] !== pfx) continue
      const seq = Math.max(Number(a.sequence_no || 0), pMatch ? Number(pMatch[2]) : 0)
      if (seq > maxSeq) {
        maxSeq = seq
        lastCode = a.code
      }
    }

    for (const arch of codeArchives.value) {
      const upper = String(arch.code || '').toUpperCase()
      const pMatch = upper.match(/^([A-Z]+)-(\d+)$/)
      if (arch.category_id !== c.id && arch.prefix.toUpperCase() !== pfx && pMatch?.[1] !== pfx) continue
      archivedCount += 1
      const seq = Math.max(Number(arch.sequence_no || 0), pMatch ? Number(pMatch[2]) : 0)
      if (seq > maxSeq) {
        maxSeq = seq
        lastCode = `${arch.code} (Arsip)`
      }
    }

    const serverNext = nextCodes.value[c.id]
    const serverMatch = serverNext ? serverNext.match(/(\d+)$/) : null
    const serverNextSeq = serverMatch ? Number(serverMatch[1]) : 0
    let nextSeq = Math.max(maxSeq + 1, serverNextSeq || 1)
    let nextCode = formatAssetCode(pfx, nextSeq)
    while (usedCodes.has(nextCode)) {
      nextSeq += 1
      nextCode = formatAssetCode(pfx, nextSeq)
    }

    map.set(c.id, { lastSeq: maxSeq, lastCode, nextCode, archivedCount })
  }
  return map
})

// Dropdown options sourced from Pengaturan Aset
const categorySelectOptions = computed(() =>
  categories.value
    .filter((c) => c.active || (editingAsset.value && editingAsset.value.category_id === c.id))
    .map((c) => {
      const info = categoryCodeStats.value.get(c.id)
      return {
        value: c.id,
        label: `${c.prefix} : ${c.name}`,
        sublabel: info?.lastCode ? `Kode terakhir: ${info.lastCode}` : 'Belum ada aset di kategori ini',
        badge: info?.nextCode || `${c.prefix}-001`,
      }
    }),
)

const activeAssetsList = computed(() => assets.value.filter((a) => a.status === 'active' || a.status === 'missing'))

const exitAssetSelectOptions = computed(() => {
  const list = [...activeAssetsList.value]
  if (editingExitAsset.value && !list.some((a) => a.id === editingExitAsset.value!.id)) {
    list.unshift(editingExitAsset.value)
  }
  return list.map((a) => ({
    value: a.id,
    label: `${a.code} : ${a.name}`,
    sublabel: `${a.brand_type ? `${a.brand_type} · ` : ''}${a.pic} · ${a.location}`,
    badge: categoryNameOf(a),
  }))
})

const locationSelectOptions = computed(() => {
  const opts = locations.value
    .filter((l) => l.active)
    .map((l) => ({ value: l.name, label: l.name }))
  if (editingAsset.value?.location && !opts.some((o) => o.value === editingAsset.value!.location)) {
    opts.unshift({ value: editingAsset.value.location, label: editingAsset.value.location })
  }
  return opts
})

const picSelectOptions = computed(() => {
  const opts = pics.value
    .filter((p) => p.active)
    .map((p) => ({ value: p.name, label: p.name }))
  if (editingAsset.value?.pic && !opts.some((o) => o.value === editingAsset.value!.pic)) {
    opts.unshift({ value: editingAsset.value.pic, label: editingAsset.value.pic })
  }
  return opts
})

const itemNameSelectOptions = computed(() => {
  const opts = itemNames.value
    .filter((i) => i.active)
    .map((i) => ({
      value: i.name,
      label: i.name,
      badge: i.asset_categories ? `${i.asset_categories.prefix} · ${i.asset_categories.name}` : undefined,
    }))
  if (editingAsset.value?.name && !opts.some((o) => o.value === editingAsset.value!.name)) {
    opts.unshift({ value: editingAsset.value.name, label: editingAsset.value.name, badge: undefined })
  }
  return opts
})

function onAssetItemNamePicked(pickedName: string) {
  assetForm.name = pickedName
  if (!editingAsset.value) {
    const meta = itemNames.value.find((i) => i.name === pickedName)
    if (meta?.category_id) {
      assetForm.categoryId = meta.category_id
    }
  }
}

const categoryFilterOptions = computed(() => [
  { value: 'all', label: 'Semua Kategori' },
  ...categories.value.map((c) => ({
    value: c.id,
    label: `${c.prefix} : ${c.name}`,
    badge: String(stats.value.byCategory.find((b) => b.category_id === c.id)?.total ?? 0),
  })),
])

const locationFilterOptions = computed(() => {
  const names = new Set<string>(locations.value.map((l) => l.name))
  for (const a of assets.value) if (a.location) names.add(a.location)
  return [
    { value: 'all', label: 'Semua Lokasi' },
    ...[...names].sort((a, b) => a.localeCompare(b)).map((name) => ({ value: name, label: name })),
  ]
})

const statusFilterOptions = [
  { value: 'all', label: 'Semua Status' },
  { value: 'active', label: 'Aktif' },
  { value: 'missing', label: 'Hilang (Opname)' },
  { value: 'sold', label: 'Dijual' },
  { value: 'disposed', label: 'Dimusnahkan' },
  { value: 'other_out', label: 'Keluar Lainnya' },
]

const exitTypeFilterOptions = [
  { value: 'all', label: 'Semua Arah Keluar' },
  { value: 'sold', label: 'Dijual' },
  { value: 'disposed', label: 'Dimusnahkan' },
  { value: 'other_out', label: 'Keluar Lainnya' },
]

const lastCodeForFormCategory = computed(() => {
  if (!assetForm.categoryId) return null
  return categoryCodeStats.value.get(assetForm.categoryId)?.lastCode || null
})

const previewAutoCode = computed(() => {
  if (!assetForm.categoryId) return 'Pilih kategori'
  if (editingAsset.value && editingAsset.value.category_id === assetForm.categoryId) {
    return editingAsset.value.code
  }
  const info = categoryCodeStats.value.get(assetForm.categoryId)
  if (info?.nextCode) return info.nextCode
  const cat = categories.value.find((c) => c.id === assetForm.categoryId)
  return nextCodes.value[assetForm.categoryId] || (cat ? `${cat.prefix}-001` : '—')
})

const selectedCategoryForForm = computed(() =>
  categories.value.find((c) => c.id === assetForm.categoryId) || null,
)

const filteredAssets = computed(() => {
  const q = search.value.trim().toLowerCase()
  return assets.value.filter((a) => {
    if (categoryFilter.value !== 'all' && a.category_id !== categoryFilter.value) return false
    if (locationFilter.value !== 'all' && a.location !== locationFilter.value) return false
    if (statusFilter.value !== 'all' && a.status !== statusFilter.value) return false
    if (!q) return true
    return (
      a.code.toLowerCase().includes(q) ||
      a.name.toLowerCase().includes(q) ||
      (a.brand_type || '').toLowerCase().includes(q) ||
      a.pic.toLowerCase().includes(q) ||
      a.location.toLowerCase().includes(q) ||
      (a.notes || '').toLowerCase().includes(q) ||
      categoryNameOf(a).toLowerCase().includes(q)
    )
  })
})

const exitedAssets = computed(() => {
  const q = search.value.trim().toLowerCase()
  return assets.value
    .filter((a) => a.status === 'sold' || a.status === 'disposed' || a.status === 'other_out')
    .filter((a) => {
      if (categoryFilter.value !== 'all' && a.category_id !== categoryFilter.value) return false
      if (exitTypeFilter.value !== 'all' && a.exit_type !== exitTypeFilter.value) return false
      if (!q) return true
      return (
        a.code.toLowerCase().includes(q) ||
        a.name.toLowerCase().includes(q) ||
        (a.brand_type || '').toLowerCase().includes(q) ||
        a.pic.toLowerCase().includes(q) ||
        a.location.toLowerCase().includes(q) ||
        (a.exit_destination || '').toLowerCase().includes(q) ||
        (a.exit_notes || '').toLowerCase().includes(q)
      )
    })
    .sort((a, b) => (b.exit_date || '').localeCompare(a.exit_date || ''))
})

const filteredArchives = computed(() => {
  const q = search.value.trim().toLowerCase()
  return codeArchives.value.filter((arch) => {
    if (categoryFilter.value !== 'all' && arch.category_id !== categoryFilter.value) return false
    if (!q) return true
    return (
      arch.code.toLowerCase().includes(q) ||
      arch.asset_name.toLowerCase().includes(q) ||
      (arch.new_code || '').toLowerCase().includes(q) ||
      (arch.current_code || '').toLowerCase().includes(q) ||
      (arch.notes || '').toLowerCase().includes(q)
    )
  })
})

const activeRowsCount = computed(() => {
  if (activeTab.value === 'exits') return exitedAssets.value.length
  if (activeTab.value === 'archives') return filteredArchives.value.length
  return filteredAssets.value.length
})

const pagedAssets = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredAssets.value.slice(start, start + PAGE_SIZE)
})

const pagedArchives = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return filteredArchives.value.slice(start, start + PAGE_SIZE)
})

const pagedExitedAssets = computed(() => {
  const start = (page.value - 1) * PAGE_SIZE
  return exitedAssets.value.slice(start, start + PAGE_SIZE)
})

const hasFilters = computed(() =>
  Boolean(
    search.value.trim() ||
    categoryFilter.value !== 'all' ||
    (activeTab.value === 'list' && (locationFilter.value !== 'all' || statusFilter.value !== 'all')) ||
    (activeTab.value === 'exits' && exitTypeFilter.value !== 'all'),
  ),
)

function resetFilters() {
  search.value = ''
  categoryFilter.value = 'all'
  locationFilter.value = 'all'
  statusFilter.value = 'all'
  exitTypeFilter.value = 'all'
  page.value = 1
}

function openCreateAsset() {
  if (!categories.value.length) {
    toast.error('Tambahkan kategori aset terlebih dahulu di menu Pengaturan Aset.')
    void router.push({ name: 'assets-settings' })
    return
  }
  editingAsset.value = null
  assetForm.categoryId = ''
  assetForm.name = ''
  assetForm.brandType = ''
  assetForm.pic = ''
  assetForm.location = ''
  assetForm.entryDate = todayIso()
  assetForm.purchaseValue = 0
  assetForm.photoKey = ''
  assetForm.notes = ''
  showAssetModal.value = true
}

function openEditAsset(a: AssetRecord) {
  editingAsset.value = a
  assetForm.categoryId = a.category_id
  assetForm.name = a.name
  assetForm.brandType = (a.brand_type || '').toUpperCase()
  assetForm.pic = a.pic
  assetForm.location = a.location
  assetForm.entryDate = a.entry_date || todayIso()
  assetForm.purchaseValue = Number(a.purchase_value || 0)
  assetForm.photoKey = a.photo_key || ''
  assetForm.notes = a.notes || ''
  showAssetModal.value = true
}

async function processAssetPhotoFile(file: File | null | undefined) {
  if (!file) return
  if (!file.type.startsWith('image/')) {
    toast.error('File harus berupa gambar (JPG, PNG, atau WebP).')
    return
  }
  if (file.size > 5 * 1024 * 1024) {
    toast.error('Ukuran foto maksimal 5 MB.')
    return
  }
  uploadingPhoto.value = true
  try {
    const uploaded = await uploadAttachment(file)
    assetForm.photoKey = uploaded.key
    toast.success(`Foto aset "${uploaded.name}" berhasil diunggah`)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal mengunggah foto aset')
  } finally {
    uploadingPhoto.value = false
  }
}

async function handleAssetPhotoChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  await processAssetPhotoFile(file)
  input.value = ''
}

async function handleAssetPhotoDrop(e: DragEvent) {
  isDraggingPhoto.value = false
  const file = e.dataTransfer?.files?.[0]
  await processAssetPhotoFile(file)
}

async function submitAsset() {
  if (!assetForm.categoryId) {
    toast.error('Pilih kategori barang terlebih dahulu.')
    return
  }
  if (!assetForm.pic) {
    toast.error('Pilih PIC terlebih dahulu (tambah di Pengaturan Aset bila belum ada).')
    return
  }
  if (!assetForm.location) {
    toast.error('Pilih lokasi terlebih dahulu (tambah di Pengaturan Aset bila belum ada).')
    return
  }
  saving.value = true
  try {
    const payload = {
      categoryId: assetForm.categoryId,
      name: assetForm.name.trim(),
      brandType: assetForm.brandType.trim().toUpperCase() || null,
      pic: assetForm.pic.trim(),
      location: assetForm.location.trim(),
      entryDate: assetForm.entryDate,
      purchaseValue: Number(assetForm.purchaseValue || 0),
      photoKey: assetForm.photoKey || null,
      notes: assetForm.notes.trim() || null,
    }
    const res = editingAsset.value
      ? await api<{ data: AssetRecord; message?: string }>(`/api/assets/${editingAsset.value.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
      : await api<{ data: AssetRecord; message?: string }>('/api/assets', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
    showAssetModal.value = false
    toast.success(
      res.message || `Aset ${res.data.code} berhasil disimpan`,
      editingAsset.value ? 'Aset Diperbarui' : 'Aset Ditambahkan',
    )
    await fetchAssets(true)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal menyimpan data aset')
  } finally {
    saving.value = false
  }
}

async function removeAsset(a: AssetRecord) {
  if (!window.confirm(`Hapus aset ${a.code} (${a.name}) secara permanen? Kode ${a.code} akan dikunci di Arsip Kode Terpakai.`)) return
  try {
    await api(`/api/assets/${a.id}`, { method: 'DELETE' })
    toast.success(`Aset ${a.code} berhasil dihapus`, 'Aset Dihapus')
    if (detailAsset.value?.id === a.id) showDetailModal.value = false
    await fetchAssets(true)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal menghapus aset')
  }
}

function openExitModal(a?: AssetRecord) {
  if (a) {
    editingExitAsset.value = a.status !== 'active' ? a : null
    exitForm.assetId = a.id
    exitForm.exitType = a.exit_type || 'sold'
    exitForm.exitDate = a.exit_date || todayIso()
    exitForm.exitValue = Number(a.exit_value || 0)
    exitForm.exitNotes = a.exit_notes || ''
  } else {
    editingExitAsset.value = null
    exitForm.assetId = ''
    exitForm.exitType = 'sold'
    exitForm.exitDate = todayIso()
    exitForm.exitValue = 0
    exitForm.exitNotes = ''
  }
  showExitModal.value = true
}

function selectExitType(type: AssetExitType) {
  exitForm.exitType = type
  if (type !== 'sold') exitForm.exitValue = 0
}

async function submitAssetExit() {
  const target = selectedExitAsset.value
  if (!target) {
    toast.error('Pilih aset yang akan dicatat keluar terlebih dahulu.')
    return
  }
  saving.value = true
  try {
    await api(`/api/assets/${target.id}/exit`, {
      method: 'POST',
      body: JSON.stringify({
        exitType: exitForm.exitType,
        exitDate: exitForm.exitDate,
        exitValue: exitForm.exitType === 'sold' ? Number(exitForm.exitValue || 0) : 0,
        exitNotes: exitForm.exitNotes.trim() || null,
      }),
    })
    showExitModal.value = false
    showDetailModal.value = false
    toast.success(
      `Aset ${target.code} dicatat keluar (${exitDirectionLabel(exitForm.exitType)})`,
      'Aset Keluar Tercatat',
    )
    await fetchAssets(true)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal mencatat aset keluar')
  } finally {
    saving.value = false
  }
}

async function restoreAssetToActive(a: AssetRecord) {
  if (!window.confirm(`Kembalikan aset ${a.code} (${a.name}) ke status Aktif?`)) return
  try {
    await api(`/api/assets/${a.id}/restore`, { method: 'POST' })
    showDetailModal.value = false
    toast.success(`Aset ${a.code} kembali berstatus Aktif`, 'Status Dipulihkan')
    await fetchAssets(true)
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal mengembalikan status aset')
  }
}

function openDetail(a: AssetRecord) {
  detailAsset.value = a
  showDetailModal.value = true
}

function exportAssetsCsv() {
  if (activeTab.value === 'exits') {
    downloadCsv(
      `rekap-aset-keluar-${todayIso()}.csv`,
      ['Kode', 'Kategori', 'Nama Barang', 'Merk / Tipe', 'PIC', 'Lokasi Awal', 'Tgl Masuk', 'Nilai Awal (Rp)', 'Tgl Keluar', 'Arah Keluar', 'Nilai Jual (Rp)', 'Keterangan Keluar'],
      exitedAssets.value.map((a) => [
        a.code, categoryNameOf(a), a.name, a.brand_type || '-', a.pic, a.location,
        a.entry_date, Number(a.purchase_value || 0), a.exit_date || '-', exitDirectionLabel(a.exit_type),
        a.exit_type === 'sold' ? a.exit_value : 0, a.exit_notes || '-',
      ]),
    )
    toast.success('Rekap aset keluar diunduh (CSV)')
    return
  }
  downloadCsv(
    `daftar-aset-${todayIso()}.csv`,
    ['Kode', 'Kategori', 'Nama Barang', 'Merk / Tipe', 'PIC', 'Lokasi', 'Tgl Masuk', 'Nilai Aset (Rp)', 'Status', 'Tgl Keluar', 'Arah Keluar', 'Keterangan'],
    filteredAssets.value.map((a) => [
      a.code, categoryNameOf(a), a.name, a.brand_type || '-', a.pic, a.location,
      a.entry_date, Number(a.purchase_value || 0), statusLabel(a.status), a.exit_date || '-', exitDirectionLabel(a.exit_type),
      a.notes || '-',
    ]),
  )
  toast.success('Daftar aset diunduh (CSV)')
}
</script>

<template>
  <div>
    <!-- Page Header -->
    <section class="page-intro">
      <div>
        <h2>{{ activeTab === 'exits' ? 'Rekap Aset Keluar' : 'Daftar & Input Aset' }}</h2>
        <p>
          {{
            activeTab === 'exits'
              ? 'Rekap arah keluar aset (dijual, dimusnahkan, atau lainnya) lengkap dengan tanggal masuk & keluar.'
              : 'Kelola aset perusahaan dengan kode otomatis per kategori, dropdown lokasi & PIC, serta pelacakan status.'
          }}
        </p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Segarkan" @click="fetchAssets(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" />
        </button>
        <button
          type="button"
          class="secondary-button"
          :disabled="stats.total === 0"
          @click="showPdfModal = true"
        >
          <FileText :size="15" /> Download PDF
        </button>
        <button
          type="button"
          class="secondary-button"
          :disabled="activeRowsCount === 0"
          @click="exportAssetsCsv"
        >
          <Download :size="15" /> Export CSV
        </button>
        <button
          v-if="activeTab === 'exits'"
          type="button"
          class="secondary-button"
          @click="openCreateAsset"
        >
          <Plus :size="15" /> Aset Baru
        </button>
        <button
          v-if="activeTab === 'exits'"
          type="button"
          class="primary-button"
          @click="openExitModal()"
        >
          <LogOut :size="16" /> Catat Aset Keluar
        </button>
        <template v-else>
          <button
            type="button"
            class="secondary-button"
            @click="openExitModal()"
          >
            <LogOut :size="15" /> Catat Aset Keluar
          </button>
          <button type="button" class="primary-button" @click="openCreateAsset">
            <Plus :size="16" /> Masukkan Aset Baru
          </button>
        </template>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" /> {{ loadError }}
      <button type="button" @click="fetchAssets(true)">Coba lagi</button>
    </div>

    <!-- 4-Column Horizontal KPI Cards -->
    <section v-if="activeTab === 'list'" class="stats-grid stats-grid-4">
      <StatCard
        label="Total Aset"
        :value="formatNumber(stats.total)"
        :hint="`${categories.length} kategori kode`"
        :icon="Landmark"
        clickable
        @click="statusFilter = 'all'"
      />
      <StatCard
        label="Aset Aktif"
        :value="formatNumber(stats.active)"
        :hint="stats.activeAssetValue ? `Nilai aktif ${formatCurrency(stats.activeAssetValue)}` : 'Tersedia & beroperasi di lokasi'"
        value-tone="teal"
        :icon="CheckCircle2"
        clickable
        @click="statusFilter = 'active'"
      />
      <StatCard
        label="Aset Dijual"
        :value="formatNumber(stats.sold)"
        :hint="stats.totalSoldValue > 0 ? formatCurrency(stats.totalSoldValue) : 'Klik lihat rekap keluar'"
        :icon="BadgeDollarSign"
        clickable
        @click="() => { goTab('exits'); exitTypeFilter = 'sold' }"
      />
      <StatCard
        label="Dimusnahkan / Lainnya"
        :value="formatNumber(stats.disposed + stats.other_out)"
        :hint="`Musnah ${stats.disposed} · Lain ${stats.other_out}`"
        :value-tone="stats.disposed > 0 ? 'red' : 'default'"
        :icon="Flame"
        clickable
        @click="() => { goTab('exits'); exitTypeFilter = 'disposed' }"
      />
    </section>

    <section v-else class="stats-grid stats-grid-4">
      <StatCard
        label="Total Aset Keluar"
        :value="formatNumber(stats.exited)"
        hint="Seluruh aset keluar tercatat"
        :icon="LogOut"
        clickable
        @click="exitTypeFilter = 'all'"
      />
      <StatCard
        label="Dijual"
        :value="formatNumber(stats.sold)"
        :hint="stats.totalSoldValue > 0 ? formatCurrency(stats.totalSoldValue) : 'Belum ada nilai jual'"
        value-tone="teal"
        :icon="BadgeDollarSign"
        clickable
        @click="exitTypeFilter = 'sold'"
      />
      <StatCard
        label="Dimusnahkan"
        :value="formatNumber(stats.disposed)"
        hint="Rusak berat / dihapusbukukan"
        value-tone="red"
        :icon="Flame"
        clickable
        @click="exitTypeFilter = 'disposed'"
      />
      <StatCard
        label="Keluar Lainnya"
        :value="formatNumber(stats.other_out)"
        hint="Hibah / dipindahkan"
        value-tone="amber"
        :icon="ArrowRightLeft"
        clickable
        @click="exitTypeFilter = 'other_out'"
      />
    </section>

    <!-- Main Data Panel -->
    <section class="panel data-panel">
      <div class="record-tabs">
        <button type="button" :class="{ active: activeTab === 'list' }" @click="goTab('list')">
          Daftar Aset ({{ stats.total }})
        </button>
        <button type="button" :class="{ active: activeTab === 'archives' }" @click="goTab('archives')">
          Arsip Kode ({{ codeArchives.length }})
        </button>
        <button type="button" :class="{ active: activeTab === 'exits' }" @click="goTab('exits')">
          Rekap Aset Keluar ({{ stats.exited }})
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" aria-hidden="true" />
          <input
            v-model="search"
            :placeholder="
              activeTab === 'exits'
                ? 'Cari kode, nama barang, PIC, lokasi, keterangan...'
                : activeTab === 'archives'
                  ? 'Cari kode arsip (E-001, A-004), nama barang, atau kode baru...'
                  : 'Cari kode (A-001), nama barang, merk, PIC, lokasi...'
            "
          />
        </label>
        <ModernSelect v-model="categoryFilter" :options="categoryFilterOptions" compact searchable search-placeholder="Cari kategori..." />
        <template v-if="activeTab === 'list'">
          <ModernSelect v-model="locationFilter" :options="locationFilterOptions" compact searchable search-placeholder="Cari lokasi..." />
          <ModernSelect v-model="statusFilter" :options="statusFilterOptions" compact />
        </template>
        <ModernSelect v-else-if="activeTab === 'exits'" v-model="exitTypeFilter" :options="exitTypeFilterOptions" compact />
        <button v-if="hasFilters" type="button" class="secondary-button xs" @click="resetFilters">
          <RotateCcw :size="13" aria-hidden="true" /> Reset
        </button>
      </div>

      <!-- TAB 1: COMPACT DAFTAR ASET -->
      <div v-if="activeTab === 'list'" class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat daftar aset...</div>
        <div v-else-if="!pagedAssets.length" class="empty-state compact">
          <Landmark :size="28" />
          <strong>Belum ada data aset yang sesuai.</strong>
          <span>Klik "Masukkan Aset Baru" untuk mulai mendaftarkan aset dengan kode otomatis.</span>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>Kode &amp; Barang</th>
              <th>PIC &amp; Lokasi</th>
              <th>Nilai Aset (Rp)</th>
              <th>Tanggal</th>
              <th>Status</th>
              <th>Keterangan</th>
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
                    title="Lihat foto aset"
                    @click="openDetail(a)"
                  >
                    <img :src="attachmentUrl(a.photo_key)" :alt="a.name" class="asset-thumb-img" loading="lazy" />
                  </button>
                  <span class="asset-code-pill">{{ a.code }}</span>
                  <div>
                    <strong>{{ a.name }}</strong>
                    <div class="table-sub">
                      {{ a.brand_type || 'Tanpa merk/tipe' }} · {{ categoryNameOf(a) }}
                    </div>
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
              <td style="white-space:nowrap;">
                <div><small class="muted-label">Masuk:</small> {{ formatDate(a.entry_date) }}</div>
                <div v-if="a.exit_date" class="table-sub">Keluar: {{ formatDate(a.exit_date) }}</div>
              </td>
              <td>
                <span class="asset-status-pill" :class="a.status">{{ statusLabel(a.status) }}</span>
              </td>
              <td>
                <span class="table-sub asset-ellipsis" :title="a.notes || ''">{{ a.notes || '—' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Detail informasi aset" @click="openDetail(a)">
                    <Eye :size="15" />
                  </button>
                  <button type="button" class="icon-button" title="Ubah data aset" @click="openEditAsset(a)">
                    <Edit3 :size="15" />
                  </button>
                  <button
                    v-if="a.status === 'active'"
                    type="button"
                    class="icon-button"
                    title="Catat aset keluar (Dijual / Dimusnahkan)"
                    @click="openExitModal(a)"
                  >
                    <LogOut :size="15" />
                  </button>
                  <button
                    v-else
                    type="button"
                    class="icon-button"
                    title="Kembalikan ke status Aktif"
                    @click="restoreAssetToActive(a)"
                  >
                    <RotateCcw :size="15" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus aset" @click="removeAsset(a)">
                    <Trash2 :size="15" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- TAB 2: ARSIP KODE TERPAKAI -->
      <div v-else-if="activeTab === 'archives'" class="table-wrap">
        <div class="archive-rule-banner">
          <Archive :size="16" aria-hidden="true" />
          <span>
            Setiap kode aset yang pernah dipakai lalu pindah kategori, berubah prefix, atau dihapus dikunci permanen di sini agar
            <strong>tidak pernah terpakai ulang</strong> dan tetap memiliki riwayat arsip.
          </span>
        </div>
        <div v-if="loading" class="loading-row">Memuat arsip kode aset...</div>
        <div v-else-if="!pagedArchives.length" class="empty-state compact">
          <Archive :size="28" aria-hidden="true" />
          <strong>Belum ada kode yang masuk arsip.</strong>
          <span>Kode otomatis masuk arsip ketika unit aset dipindah kategori atau dihapus.</span>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>Kode Arsip (Terkunci)</th>
              <th>Nama Aset</th>
              <th>Alasan Arsip</th>
              <th>Kode Baru / Tujuan</th>
              <th>Waktu Arsip &amp; Keterangan</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="arch in pagedArchives" :key="arch.id">
              <td>
                <span class="asset-code-pill archived">{{ arch.code }}</span>
              </td>
              <td>
                <strong>{{ arch.asset_name }}</strong>
                <div class="table-sub">Kategori asal: {{ arch.prefix }} · {{ arch.category_name || '-' }}</div>
              </td>
              <td>
                <span class="tag-pill">{{ assetArchiveReasonLabel(arch.reason) }}</span>
              </td>
              <td>
                <span v-if="arch.current_code || arch.new_code" class="asset-code-pill">{{ arch.current_code || arch.new_code }}</span>
                <span v-else class="table-sub">Dihapus permanen</span>
              </td>
              <td>
                <div>{{ formatDate(arch.archived_at) }}</div>
                <div class="table-sub">{{ arch.notes || '-' }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- TAB 3: COMPACT REKAP ASET KELUAR -->
      <div v-else class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat rekap aset keluar...</div>
        <div v-else-if="!pagedExitedAssets.length" class="empty-state compact">
          <ArchiveX :size="28" />
          <strong>Belum ada catatan aset keluar.</strong>
          <span>Klik tombol Catat Aset Keluar untuk mencatat aset yang dijual, dimusnahkan, atau dikeluarkan.</span>
          <button type="button" class="primary-button xs" style="margin-top:6px;" @click="openExitModal()">
            <LogOut :size="14" /> Catat Aset Keluar
          </button>
        </div>
        <table v-else>
          <thead>
            <tr>
              <th>Kode &amp; Barang</th>
              <th>PIC &amp; Lokasi Awal</th>
              <th>Tgl Masuk / Keluar</th>
              <th>Arah Keluar</th>
              <th>Nilai &amp; Keterangan Keluar</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="a in pagedExitedAssets" :key="a.id">
              <td>
                <div class="asset-item-cell">
                  <button
                    v-if="a.photo_key"
                    type="button"
                    class="asset-thumb-btn"
                    title="Lihat foto aset"
                    @click="openDetail(a)"
                  >
                    <img :src="attachmentUrl(a.photo_key)" :alt="a.name" class="asset-thumb-img" loading="lazy" />
                  </button>
                  <span class="asset-code-pill">{{ a.code }}</span>
                  <div>
                    <strong>{{ a.name }}</strong>
                    <div class="table-sub">{{ a.brand_type || '—' }} · {{ categoryNameOf(a) }}</div>
                  </div>
                </div>
              </td>
              <td>
                <strong>{{ a.pic }}</strong>
                <div class="table-sub">{{ a.location }}</div>
              </td>
              <td style="white-space:nowrap;">
                <div class="table-sub">Masuk: {{ formatDate(a.entry_date) }}</div>
                <div><strong>Keluar: {{ formatDate(a.exit_date) }}</strong></div>
              </td>
              <td>
                <span class="asset-status-pill" :class="a.exit_type || a.status">
                  {{ exitDirectionLabel(a.exit_type) }}
                </span>
              </td>
              <td>
                <div v-if="a.exit_type === 'sold' && Number(a.exit_value) > 0" style="margin-bottom:2px;">
                  <span class="asset-sold-tag" style="margin-left:0;">{{ formatCurrency(a.exit_value) }}</span>
                </div>
                <div class="table-sub asset-ellipsis" :title="a.exit_notes || ''">{{ a.exit_notes || '—' }}</div>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Detail aset" @click="openDetail(a)">
                    <Eye :size="15" />
                  </button>
                  <button type="button" class="icon-button" title="Ubah catatan keluar" @click="openExitModal(a)">
                    <Edit3 :size="15" />
                  </button>
                  <button type="button" class="icon-button" title="Batalkan keluar (Aktifkan lagi)" @click="restoreAssetToActive(a)">
                    <RotateCcw :size="15" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar v-model:page="page" :total-items="activeRowsCount" :page-size="PAGE_SIZE" />
    </section>

    <!-- MODAL 1: INPUT / EDIT ASET -->
    <BaseModal
      :open="showAssetModal"
      :title="editingAsset ? `Ubah Data Aset (${editingAsset.code})` : 'Masukkan Aset Baru'"
      subtitle="Pilih kategori terlebih dahulu. Kode barang otomatis berurutan dan kode lama yang dipindah masuk Arsip Kode."
      size="lg"
      @close="showAssetModal = false"
    >
      <form id="asset-entry-form" class="modal-form asset-modal-form" @submit.prevent="submitAsset">
        <!-- 1. Kategori Dropdown + Preview Kode Otomatis -->
        <div class="field">
          <div class="field-label-row">
            <span>1. Kategori Barang *</span>
            <button
              type="button"
              class="inline-link-btn"
              @click="() => { showAssetModal = false; router.push({ name: 'assets-settings', query: { tab: 'categories' } }) }"
            >
              <Settings2 :size="12" aria-hidden="true" /> Atur Kategori
            </button>
          </div>
          <ModernSelect
            v-model="assetForm.categoryId"
            :options="categorySelectOptions"
            placeholder="Pilih kategori barang..."
            searchable
            required
          />
        </div>

        <div class="asset-code-preview-box" :class="{ 'is-moving': editingAsset && editingAsset.category_id !== assetForm.categoryId }">
          <div class="asset-code-preview-left">
            <span>
              {{
                editingAsset && editingAsset.category_id !== assetForm.categoryId
                  ? 'Perpindahan Kategori & Arsip Kode'
                  : editingAsset
                    ? 'Kode Aset & Kode Terakhir'
                    : 'Kode Barang Otomatis'
              }}
            </span>
            <small v-if="editingAsset && editingAsset.category_id !== assetForm.categoryId">
              Kode lama <strong>{{ editingAsset.code }}</strong> akan dikunci di <strong>Arsip Kode Terpakai</strong> (tidak bisa dipakai ulang),
              dan aset ini otomatis mendapat kode baru <strong>{{ previewAutoCode }}</strong>.
            </small>
            <small v-else-if="editingAsset && editingAsset.category_id === assetForm.categoryId">
              Kode aset ini <strong>{{ editingAsset.code }}</strong> · Kode terakhir di kategori
              <strong>{{ selectedCategoryForForm?.name || 'ini' }}</strong>:
              <strong>{{ lastCodeForFormCategory || editingAsset.code }}</strong>.
            </small>
            <small v-else-if="selectedCategoryForForm">
              <template v-if="lastCodeForFormCategory">
                Kode terakhir (aktif/arsip): <strong>{{ lastCodeForFormCategory }}</strong> · Aset baru otomatis menjadi
                <strong>{{ previewAutoCode }}</strong>.
              </template>
              <template v-else>
                Belum ada aset di kategori <strong>{{ selectedCategoryForForm.name }}</strong> · Dimulai dari
                <strong>{{ previewAutoCode }}</strong>.
              </template>
            </small>
            <small v-else>Pilih kategori untuk melihat kode terakhir dan kode otomatis berikutnya.</small>
          </div>
          <div class="asset-code-preview-right">
            <span v-if="editingAsset && editingAsset.category_id !== assetForm.categoryId" class="asset-last-code-chip archived-hint">
              Arsip: {{ editingAsset.code }}
            </span>
            <span v-else-if="selectedCategoryForForm" class="asset-last-code-chip" title="Kode terakhir di daftar atau arsip untuk kategori ini">
              Terakhir: {{ lastCodeForFormCategory || '-' }}
            </span>
            <div class="asset-code-badge">
              <Hash :size="14" aria-hidden="true" />
              <span>{{ previewAutoCode }}</span>
            </div>
          </div>
        </div>

        <!-- 2. Nama Barang (Dropdown dari Pengaturan Aset) & Merk/Tipe (KAPITAL) -->
        <div class="form-grid-2">
          <div class="field">
            <div class="field-label-row">
              <span>Nama Barang *</span>
              <button
                type="button"
                class="inline-link-btn"
                @click="() => { showAssetModal = false; router.push({ name: 'assets-settings', query: { tab: 'item_names' } }) }"
              >
                <Settings2 :size="12" aria-hidden="true" /> Atur Nama Barang
              </button>
            </div>
            <ModernSelect
              :model-value="assetForm.name"
              :options="itemNameSelectOptions"
              placeholder="Pilih nama barang aset..."
              searchable
              required
              @update:model-value="onAssetItemNamePicked(String($event || ''))"
            />
          </div>
          <label class="field">
            <span>Merk / Tipe (HURUF KAPITAL)</span>
            <input
              v-model="assetForm.brandType"
              placeholder="CONTOH: DAIKIN FTKC50 / DELL LATITUDE"
              style="text-transform:uppercase;"
              @input="assetForm.brandType = assetForm.brandType.toUpperCase()"
            />
            <small class="caps-alert-hint">
              <AlertCircle :size="12" aria-hidden="true" /> Perhatian: Wajib menggunakan HURUF KAPITAL.
            </small>
          </label>
        </div>

        <!-- 3. PIC & Lokasi (Dropdown dari Pengaturan Aset) -->
        <div class="form-grid-2">
          <div class="field">
            <div class="field-label-row">
              <span>PIC (Penanggung Jawab) *</span>
              <button
                type="button"
                class="inline-link-btn"
                @click="() => { showAssetModal = false; router.push({ name: 'assets-settings', query: { tab: 'pics' } }) }"
              >
                <Settings2 :size="12" /> Atur PIC
              </button>
            </div>
            <ModernSelect
              v-model="assetForm.pic"
              :options="picSelectOptions"
              placeholder="Pilih PIC..."
              searchable
              required
            />
          </div>

          <div class="field">
            <div class="field-label-row">
              <span>Lokasi *</span>
              <button
                type="button"
                class="inline-link-btn"
                @click="() => { showAssetModal = false; router.push({ name: 'assets-settings', query: { tab: 'locations' } }) }"
              >
                <Settings2 :size="12" /> Atur Lokasi
              </button>
            </div>
            <ModernSelect
              v-model="assetForm.location"
              :options="locationSelectOptions"
              placeholder="Pilih lokasi..."
              searchable
              required
            />
          </div>
        </div>

        <!-- 4. Tanggal Barang Masuk & Nilai Aset (Rp) -->
        <div class="form-grid-2">
          <label class="field">
            <span>Tanggal Barang Masuk *</span>
            <input v-model="assetForm.entryDate" type="date" required />
          </label>
          <label class="field">
            <span>Nilai Aset / Perolehan (Rp)</span>
            <CurrencyInput v-model="assetForm.purchaseValue" placeholder="0" />
          </label>
        </div>

        <!-- 5. Foto Aset (Tarik Gambar / Upload) -->
        <div class="field">
          <span>Foto Aset (Opsional)</span>
          <div
            class="photo-upload-card asset-photo-dropzone"
            :class="{ dragging: isDraggingPhoto }"
            @dragover.prevent="isDraggingPhoto = true"
            @dragleave.prevent="isDraggingPhoto = false"
            @drop.prevent="handleAssetPhotoDrop"
          >
            <div class="photo-preview-box">
              <img v-if="assetForm.photoKey" :src="attachmentUrl(assetForm.photoKey)" alt="Preview foto aset" />
              <ImagePlus v-else :size="24" />
            </div>
            <div class="photo-upload-meta">
              <strong>{{ assetForm.photoKey ? 'Foto aset terpasang' : 'Tarik gambar ke sini atau pilih foto' }}</strong>
              <small>Format JPG, PNG, atau WebP (maks. 5 MB). Foto ikut tampil di tabel, detail, dan laporan PDF.</small>
              <div class="photo-upload-actions">
                <label class="secondary-button xs" style="cursor:pointer;">
                  <ImagePlus :size="14" /> {{ uploadingPhoto ? 'Mengunggah...' : (assetForm.photoKey ? 'Ganti Foto' : 'Pilih Foto') }}
                  <input type="file" accept=".jpg,.jpeg,.png,.webp" hidden :disabled="uploadingPhoto" @change="handleAssetPhotoChange" />
                </label>
                <button
                  v-if="assetForm.photoKey"
                  type="button"
                  class="icon-button danger"
                  title="Hapus foto"
                  @click="assetForm.photoKey = ''"
                >
                  <Trash2 :size="14" />
                </button>
              </div>
            </div>
          </div>
        </div>

        <!-- 6. Keterangan -->
        <label class="field">
          <span>Keterangan</span>
          <textarea v-model="assetForm.notes" rows="3" placeholder="Kondisi awal, nomor seri, garansi, atau catatan tambahan..." />
        </label>
      </form>

      <template #footer>
        <button type="button" class="secondary-button" :disabled="saving" @click="showAssetModal = false">Batal</button>
        <button type="submit" form="asset-entry-form" class="primary-button" :disabled="saving || !assetForm.categoryId">
          <Save :size="15" />
          {{ saving ? 'Menyimpan...' : editingAsset ? 'Simpan Perubahan' : `Simpan Aset (${previewAutoCode})` }}
        </button>
      </template>
    </BaseModal>

    <!-- MODAL 2: CATAT ASET KELUAR -->
    <BaseModal
      :open="showExitModal"
      :title="selectedExitAsset ? `Catat Aset Keluar — ${selectedExitAsset.code}` : 'Catat Aset Keluar'"
      subtitle="Pilih aset yang keluar, arah keluar (Dijual, Dimusnahkan, atau Lainnya), beserta tanggal & keterangan."
      size="lg"
      @close="showExitModal = false"
    >
      <form id="asset-exit-form" class="modal-form asset-modal-form" @submit.prevent="submitAssetExit">
        <div class="field">
          <span>1. Pilih Aset yang Keluar *</span>
          <ModernSelect
            v-model="exitForm.assetId"
            :options="exitAssetSelectOptions"
            :disabled="Boolean(editingExitAsset)"
            placeholder="Cari dan pilih kode / nama aset aktif..."
            searchable
            search-placeholder="Cari kode (A-001), nama barang, PIC, lokasi..."
            required
          />
          <small v-if="!exitAssetSelectOptions.length" class="field-hint" style="color:#e8481c;">
            Belum ada aset berstatus Aktif yang bisa dicatat keluar. Tambahkan aset terlebih dahulu di Daftar Aset.
          </small>
        </div>

        <div v-if="selectedExitAsset" class="asset-info-grid">
          <div class="asset-info-cell">
            <small>Kode &amp; Nama Aset</small>
            <strong>{{ selectedExitAsset.code }} · {{ selectedExitAsset.name }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>PIC · Lokasi · Tgl Masuk</small>
            <strong>{{ selectedExitAsset.pic }} · {{ selectedExitAsset.location }} · {{ formatDate(selectedExitAsset.entry_date) }}</strong>
          </div>
        </div>

        <div class="field">
          <span>2. Arah Barang Keluar *</span>
          <div class="asset-exit-type-grid">
            <button type="button" class="asset-exit-card sold" :class="{ selected: exitForm.exitType === 'sold' }" @click="selectExitType('sold')">
              <BadgeDollarSign :size="18" style="color:#2563eb;" />
              <strong>Dijual</strong>
              <small>Aset dilepas / dijual ke pembeli</small>
            </button>
            <button type="button" class="asset-exit-card disposed" :class="{ selected: exitForm.exitType === 'disposed' }" @click="selectExitType('disposed')">
              <Flame :size="18" style="color:#e8481c;" />
              <strong>Dimusnahkan</strong>
              <small>Rusak berat / scrap / pemusnahan</small>
            </button>
            <button type="button" class="asset-exit-card other_out" :class="{ selected: exitForm.exitType === 'other_out' }" @click="selectExitType('other_out')">
              <ArrowRightLeft :size="18" style="color:#d97706;" />
              <strong>Keluar Lainnya</strong>
              <small>Hibah, mutasi luar, dll.</small>
            </button>
          </div>
        </div>

        <div :class="exitForm.exitType === 'sold' ? 'form-grid-2' : ''">
          <label class="field">
            <span>Tanggal Barang Keluar *</span>
            <input v-model="exitForm.exitDate" type="date" required />
          </label>

          <label v-if="exitForm.exitType === 'sold'" class="field">
            <span>Nilai Penjualan (Rp, Opsional)</span>
            <CurrencyInput v-model="exitForm.exitValue" placeholder="0" />
          </label>
        </div>

        <label class="field">
          <span>Keterangan Keluar / Berita Acara</span>
          <textarea v-model="exitForm.exitNotes" rows="3" placeholder="Alasan keluar, nomor berita acara, atau catatan lainnya..." />
        </label>
      </form>

      <template #footer>
        <button type="button" class="secondary-button" :disabled="saving" @click="showExitModal = false">Batal</button>
        <button type="submit" form="asset-exit-form" class="primary-button" :disabled="saving || !exitForm.assetId">
          <Save :size="15" /> {{ saving ? 'Menyimpan...' : `Simpan (${exitDirectionLabel(exitForm.exitType)})` }}
        </button>
      </template>
    </BaseModal>

    <!-- MODAL 3: DETAIL INFORMASI ASET -->
    <BaseModal
      :open="showDetailModal"
      :title="detailAsset ? `${detailAsset.code} : ${detailAsset.name}` : 'Detail Aset'"
      size="lg"
      @close="showDetailModal = false"
    >
      <div v-if="detailAsset" class="detail-stack">
        <div class="asset-detail-banner">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <span class="asset-code-badge" style="font-size:14px;padding:5px 12px;">{{ detailAsset.code }}</span>
            <span class="tag-pill">{{ categoryNameOf(detailAsset) }}</span>
            <span class="tag-pill">
              {{ detailAsset.acquisition_source === 'procurement' ? `Via PO${detailAsset.po_number ? ` ${detailAsset.po_number}` : ''}` : 'Masuk Langsung' }}
            </span>
          </div>
          <span class="asset-status-pill" :class="detailAsset.status">{{ statusLabel(detailAsset.status) }}</span>
        </div>

        <div v-if="detailAsset.photo_key" class="asset-detail-photo-card">
          <a :href="attachmentUrl(detailAsset.photo_key)" target="_blank" rel="noopener noreferrer" title="Buka gambar ukuran penuh">
            <img :src="attachmentUrl(detailAsset.photo_key)" :alt="detailAsset.name" />
          </a>
        </div>

        <div class="asset-info-grid">
          <div class="asset-info-cell">
            <small>Nama Barang</small>
            <strong>{{ detailAsset.name }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Merk / Tipe</small>
            <strong>{{ detailAsset.brand_type || '-' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>PIC (Penanggung Jawab)</small>
            <strong>{{ detailAsset.pic }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Lokasi</small>
            <strong>{{ detailAsset.location }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Tanggal Masuk &amp; Supplier</small>
            <strong>{{ formatDate(detailAsset.entry_date) }} · {{ detailAsset.supplier_name || 'Tanpa supplier' }}</strong>
          </div>
          <div class="asset-info-cell">
            <small>Nilai Perolehan (Rp)</small>
            <strong style="color:#0b7d72;">
              {{ formatCurrency(detailAsset.purchase_value || 0) }}
              <span class="table-sub" style="display:block;font-weight:600;">
                {{ detailAsset.acquisition_source === 'procurement' ? `Via Pengadaan (${detailAsset.po_number || detailAsset.procurement_no || 'PO'})` : 'Masuk Langsung (Non-PO)' }}
              </span>
            </strong>
          </div>
          <div class="asset-info-cell">
            <small>Verifikasi Stok Opname</small>
            <strong>
              {{ assetAuditLabel(detailAsset.audit_status) }}
              <span v-if="detailAsset.last_audited_at" class="table-sub" style="display:block;">
                {{ formatDate(detailAsset.last_audited_at) }}
              </span>
            </strong>
          </div>
          <div class="asset-info-cell">
            <small>Status Saat Ini</small>
            <strong>{{ statusLabel(detailAsset.status) }}</strong>
          </div>
          <div class="asset-info-cell" style="grid-column:1 / -1;">
            <small>Keterangan Aset</small>
            <strong>{{ detailAsset.notes || '-' }}</strong>
          </div>
        </div>

        <!-- Riwayat Arsip Kode Unit Ini -->
        <div v-if="detailAsset.code_history?.length" class="asset-code-history-box">
          <div style="display:flex;align-items:center;gap:6px;margin-bottom:8px;">
            <Archive :size="14" aria-hidden="true" />
            <strong>Riwayat Perpindahan / Arsip Kode Unit Ini</strong>
          </div>
          <div v-for="h in detailAsset.code_history" :key="h.id" class="code-history-row">
            <span class="asset-code-pill archived xs">{{ h.code }}</span>
            <span>&rarr;</span>
            <span class="asset-code-pill xs">{{ h.new_code || detailAsset.code }}</span>
            <span class="tag-pill">{{ assetArchiveReasonLabel(h.reason) }}</span>
            <small class="table-sub">{{ formatDate(h.archived_at) }}{{ h.notes ? ` · ${h.notes}` : '' }}</small>
          </div>
        </div>

        <div v-if="detailAsset.status === 'sold' || detailAsset.status === 'disposed' || detailAsset.status === 'other_out'" class="asset-exit-detail-box">
          <strong>Informasi Barang Keluar</strong>
          <div class="asset-info-grid">
            <div class="asset-info-cell">
              <small>Arah Keluar</small>
              <strong>{{ exitDirectionLabel(detailAsset.exit_type) }}</strong>
            </div>
            <div class="asset-info-cell">
              <small>Tanggal Keluar</small>
              <strong>{{ detailAsset.exit_date ? formatDate(detailAsset.exit_date) : '-' }}</strong>
            </div>
            <div v-if="detailAsset.exit_type === 'sold'" class="asset-info-cell">
              <small>Nilai Penjualan</small>
              <strong style="color:#0b7d72;">{{ formatCurrency(detailAsset.exit_value) }}</strong>
            </div>
            <div
              class="asset-info-cell"
              :style="detailAsset.exit_type !== 'sold' ? 'grid-column:1 / -1;' : ''"
            >
              <small>Keterangan Keluar</small>
              <strong>{{ detailAsset.exit_notes || '-' }}</strong>
            </div>
          </div>
        </div>
      </div>

      <template v-if="detailAsset" #footer>
        <button
          type="button"
          class="secondary-button"
          @click="() => { showDetailModal = false; router.push({ name: 'assets-payments' }) }"
        >
          <ReceiptText :size="14" aria-hidden="true" /> History Pembayaran
        </button>
        <button type="button" class="secondary-button" @click="() => { showDetailModal = false; openEditAsset(detailAsset!) }">
          <Edit3 :size="14" aria-hidden="true" /> Ubah Aset
        </button>
        <button
          v-if="detailAsset.status === 'active'"
          type="button"
          class="primary-button"
          @click="() => { showDetailModal = false; openExitModal(detailAsset!) }"
        >
          <LogOut :size="14" aria-hidden="true" /> Catat Aset Keluar
        </button>
        <template v-else>
          <button
            v-if="detailAsset.status !== 'missing'"
            type="button"
            class="secondary-button"
            @click="() => { showDetailModal = false; openExitModal(detailAsset!) }"
          >
            <Edit3 :size="14" aria-hidden="true" /> Ubah Info Keluar
          </button>
          <button type="button" class="primary-button" @click="restoreAssetToActive(detailAsset!)">
            <RotateCcw :size="14" aria-hidden="true" /> {{ detailAsset.status === 'missing' ? 'Tandai Ditemukan (Aktif)' : 'Kembalikan ke Aktif' }}
          </button>
        </template>
      </template>
    </BaseModal>

    <!-- MODAL 4: DOWNLOAD LAPORAN PDF ASET (PILIH LAPORAN & RENTANG TANGGAL) -->
    <AssetPdfExportModal
      :open="showPdfModal"
      :assets="assets"
      :categories="categories"
      :locations="locations"
      :default-scope="activeTab === 'exits' ? 'exits' : 'all'"
      @close="showPdfModal = false"
    />
  </div>
</template>
