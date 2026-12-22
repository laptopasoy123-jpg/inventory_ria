<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  AlertTriangle,
  Archive,
  Building2,
  Edit3,
  MapPin,
  Package,
  Plus,
  RefreshCw,
  Save,
  Search,
  ShoppingBag,
  Tag,
  Trash2,
  Truck,
  UserCheck,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import { useToast } from '@/composables/useToast'
import { api, formatDate, getApiCacheVersion, invalidateApiCache } from '@/lib/api'
import {
  assetArchiveReasonLabel,
  type AssetCategory,
  type AssetCodeArchive,
  type AssetDepartment,
  type AssetItemName,
  type AssetRecord,
  type AssetRefOption,
  type AssetSummaryPayload,
  type AssetSupplier,
} from '@/lib/asset-helpers'

type SettingsTab =
  | 'categories'
  | 'item_names'
  | 'locations'
  | 'pics'
  | 'departments'
  | 'suppliers'
  | 'online_shops'
  | 'archives'

const route = useRoute()
const toast = useToast()

const activeTab = ref<SettingsTab>('categories')
const loading = ref(true)
const saving = ref(false)
const loadError = ref('')
const search = ref('')
const page = ref(1)
const PAGE_SIZE = 10
let lastCacheVer = -1

const categories = ref<AssetCategory[]>([])
const itemNames = ref<AssetItemName[]>([])
const locations = ref<AssetRefOption[]>([])
const pics = ref<AssetRefOption[]>([])
const departments = ref<AssetDepartment[]>([])
const suppliers = ref<AssetSupplier[]>([])
const assets = ref<AssetRecord[]>([])
const codeArchives = ref<AssetCodeArchive[]>([])
const nextCodes = ref<Record<string, string>>({})
const byCategory = ref<AssetSummaryPayload['stats']['byCategory']>([])

const showModal = ref(false)
const editingId = ref<string | null>(null)

const form = reactive({
  prefix: '',
  code: '',
  name: '',
  categoryId: '',
  contactName: '',
  phone: '',
  address: '',
  active: true,
})

const activeOptions = [
  { value: true, label: 'Aktif', badge: 'Tampil di dropdown' },
  { value: false, label: 'Nonaktif', badge: 'Disembunyikan' },
]

const categoryOptionalOptions = computed(() => [
  { value: '', label: 'Semua / Tidak terikat kategori' },
  ...categories.value.map((c) => ({ value: c.id, label: `${c.prefix} : ${c.name}` })),
])

const tabs: Array<{ key: SettingsTab; label: string; icon: unknown }> = [
  { key: 'categories', label: 'Kategori & Kode', icon: Tag },
  { key: 'item_names', label: 'Nama Barang', icon: Package },
  { key: 'locations', label: 'Lokasi Aset', icon: MapPin },
  { key: 'pics', label: 'Daftar PIC', icon: UserCheck },
  { key: 'departments', label: 'Departemen', icon: Building2 },
  { key: 'suppliers', label: 'Supplier Resmi', icon: Truck },
  { key: 'online_shops', label: 'Toko Online', icon: ShoppingBag },
  { key: 'archives', label: 'Arsip Kode', icon: Archive },
]

watch(
  () => route.query.tab,
  (t) => {
    const valid: SettingsTab[] = ['categories', 'item_names', 'locations', 'pics', 'departments', 'suppliers', 'online_shops', 'archives']
    if (typeof t === 'string' && valid.includes(t as SettingsTab)) {
      activeTab.value = t as SettingsTab
    }
  },
  { immediate: true },
)

watch([activeTab, search], () => {
  page.value = 1
})

async function load(force = false) {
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
    departments.value = res.data.departments || []
    suppliers.value = res.data.suppliers || []
    assets.value = res.data.assets || []
    codeArchives.value = res.data.codeArchives || []
    nextCodes.value = res.data.nextCodes || {}
    byCategory.value = res.data.stats?.byCategory || []
    lastCacheVer = getApiCacheVersion()
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Gagal memuat pengaturan aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load(true))
onActivated(() => void load(false))

const officialSuppliers = computed(() => suppliers.value.filter((s) => (s.vendor_type || 'supplier') === 'supplier'))
const onlineShops = computed(() => suppliers.value.filter((s) => s.vendor_type === 'online_shop'))

const filteredCategories = computed(() => {
  const q = search.value.trim().toLowerCase()
  return categories.value.filter((c) => !q || c.prefix.toLowerCase().includes(q) || c.name.toLowerCase().includes(q))
})
const filteredItemNames = computed(() => {
  const q = search.value.trim().toLowerCase()
  return itemNames.value.filter(
    (i) => !q || i.name.toLowerCase().includes(q) || (i.asset_categories?.name || '').toLowerCase().includes(q),
  )
})
const filteredLocations = computed(() => {
  const q = search.value.trim().toLowerCase()
  return locations.value.filter((l) => !q || l.name.toLowerCase().includes(q))
})
const filteredPics = computed(() => {
  const q = search.value.trim().toLowerCase()
  return pics.value.filter((p) => !q || p.name.toLowerCase().includes(q))
})
const filteredDepartments = computed(() => {
  const q = search.value.trim().toLowerCase()
  return departments.value.filter((d) => !q || d.code.toLowerCase().includes(q) || d.name.toLowerCase().includes(q))
})
const filteredSuppliers = computed(() => {
  const q = search.value.trim().toLowerCase()
  return officialSuppliers.value.filter(
    (s) => !q || s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || (s.contact_name || '').toLowerCase().includes(q),
  )
})
const filteredOnlineShops = computed(() => {
  const q = search.value.trim().toLowerCase()
  return onlineShops.value.filter(
    (s) => !q || s.code.toLowerCase().includes(q) || s.name.toLowerCase().includes(q) || (s.address || '').toLowerCase().includes(q),
  )
})
const filteredArchives = computed(() => {
  const q = search.value.trim().toLowerCase()
  return codeArchives.value.filter(
    (a) =>
      !q ||
      a.code.toLowerCase().includes(q) ||
      a.asset_name.toLowerCase().includes(q) ||
      (a.new_code || '').toLowerCase().includes(q) ||
      (a.notes || '').toLowerCase().includes(q),
  )
})

const activeCount = computed(() => {
  if (activeTab.value === 'item_names') return filteredItemNames.value.length
  if (activeTab.value === 'locations') return filteredLocations.value.length
  if (activeTab.value === 'pics') return filteredPics.value.length
  if (activeTab.value === 'departments') return filteredDepartments.value.length
  if (activeTab.value === 'suppliers') return filteredSuppliers.value.length
  if (activeTab.value === 'online_shops') return filteredOnlineShops.value.length
  if (activeTab.value === 'archives') return filteredArchives.value.length
  return filteredCategories.value.length
})

function tabCount(key: SettingsTab): number {
  if (key === 'categories') return categories.value.length
  if (key === 'item_names') return itemNames.value.length
  if (key === 'locations') return locations.value.length
  if (key === 'pics') return pics.value.length
  if (key === 'departments') return departments.value.length
  if (key === 'suppliers') return officialSuppliers.value.length
  if (key === 'online_shops') return onlineShops.value.length
  return codeArchives.value.length
}

const paginate = <T>(list: T[]) => {
  const start = (page.value - 1) * PAGE_SIZE
  return list.slice(start, start + PAGE_SIZE)
}

function countAssetsByLocation(name: string) {
  return assets.value.filter((a) => a.location === name).length
}
function countAssetsByPic(name: string) {
  return assets.value.filter((a) => a.pic === name).length
}
function countAssetsByName(name: string) {
  return assets.value.filter((a) => a.name.toLowerCase() === name.toLowerCase()).length
}
function countArchivesByCategory(catId: string) {
  return codeArchives.value.filter((a) => a.category_id === catId).length
}

function openCreate() {
  if (activeTab.value === 'archives') return
  editingId.value = null
  form.name = ''
  form.code = ''
  form.categoryId = ''
  form.contactName = ''
  form.phone = ''
  form.address = ''
  form.active = true
  if (activeTab.value === 'categories') {
    const used = new Set(categories.value.map((c) => c.prefix.toUpperCase()))
    let suggested = ''
    for (const ch of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      if (!used.has(ch)) {
        suggested = ch
        break
      }
    }
    form.prefix = suggested
  } else {
    form.prefix = ''
  }
  showModal.value = true
}

function openEdit(row: Record<string, unknown>) {
  editingId.value = String(row.id)
  form.name = String(row.name || '')
  form.active = row.active !== false
  form.prefix = typeof row.prefix === 'string' ? row.prefix : ''
  form.code = typeof row.code === 'string' ? row.code : ''
  form.categoryId = typeof row.category_id === 'string' ? row.category_id : ''
  form.contactName = typeof row.contact_name === 'string' ? row.contact_name : ''
  form.phone = typeof row.phone === 'string' ? row.phone : ''
  form.address = typeof row.address === 'string' ? row.address : ''
  showModal.value = true
}

const modalTitle = computed(() => {
  const act = editingId.value ? 'Ubah' : 'Tambah'
  const map: Record<SettingsTab, string> = {
    categories: 'Kategori & Kode Aset',
    item_names: 'Nama Barang Aset',
    locations: 'Lokasi Aset',
    pics: 'PIC Aset',
    departments: 'Departemen Aset',
    suppliers: 'Supplier Resmi Aset',
    online_shops: 'Toko Online Aset',
    archives: 'Arsip Kode',
  }
  return `${act} ${map[activeTab.value]}`
})

async function submit() {
  saving.value = true
  try {
    const id = editingId.value
    const method = id ? 'PUT' : 'POST'
    const suffix = id ? `/${id}` : ''

    if (activeTab.value === 'categories') {
      await api(`/api/assets/categories${suffix}`, {
        method,
        body: JSON.stringify({
          prefix: form.prefix.trim().toUpperCase(),
          name: form.name.trim(),
          active: form.active,
        }),
      })
    } else if (activeTab.value === 'item_names') {
      await api(`/api/assets/item-names${suffix}`, {
        method,
        body: JSON.stringify({
          name: form.name.trim(),
          categoryId: form.categoryId || null,
          active: form.active,
        }),
      })
    } else if (activeTab.value === 'locations') {
      await api(`/api/assets/locations${suffix}`, {
        method,
        body: JSON.stringify({ name: form.name.trim(), active: form.active }),
      })
    } else if (activeTab.value === 'pics') {
      await api(`/api/assets/pics${suffix}`, {
        method,
        body: JSON.stringify({ name: form.name.trim(), active: form.active }),
      })
    } else if (activeTab.value === 'departments') {
      await api(`/api/assets/departments${suffix}`, {
        method,
        body: JSON.stringify({
          code: form.code.trim().toUpperCase(),
          name: form.name.trim(),
          active: form.active,
        }),
      })
    } else if (activeTab.value === 'suppliers' || activeTab.value === 'online_shops') {
      await api(`/api/assets/suppliers${suffix}`, {
        method,
        body: JSON.stringify({
          code: form.code.trim(),
          name: form.name.trim(),
          vendorType: activeTab.value === 'online_shops' ? 'online_shop' : 'supplier',
          contactName: form.contactName.trim() || null,
          phone: form.phone.trim() || null,
          address: form.address.trim() || null,
          active: form.active,
        }),
      })
    }

    showModal.value = false
    toast.success(`${modalTitle.value} berhasil disimpan`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menyimpan pengaturan aset')
  } finally {
    saving.value = false
  }
}

async function removeRow(row: { id: string; name: string; prefix?: string }) {
  const label = row.prefix ? `${row.prefix} : ${row.name}` : row.name
  if (!window.confirm(`Hapus "${label}" secara permanen?`)) return
  try {
    const pathMap: Partial<Record<SettingsTab, string>> = {
      categories: `/api/assets/categories/${row.id}`,
      item_names: `/api/assets/item-names/${row.id}`,
      locations: `/api/assets/locations/${row.id}`,
      pics: `/api/assets/pics/${row.id}`,
      departments: `/api/assets/departments/${row.id}`,
      suppliers: `/api/assets/suppliers/${row.id}`,
      online_shops: `/api/assets/suppliers/${row.id}`,
    }
    const path = pathMap[activeTab.value]
    if (!path) return
    await api(path, { method: 'DELETE' })
    toast.success(`"${label}" berhasil dihapus`)
    await load(true)
  } catch (e) {
    toast.error(e instanceof Error ? e.message : 'Gagal menghapus data')
  }
}
</script>

<template>
  <div>
    <section class="page-intro">
      <div>
        <h2>Pengaturan &amp; Master Aset</h2>
        <p>Kelola Kategori, Nama Barang, Lokasi, PIC, Departemen, Supplier Resmi, Toko Online, dan Arsip Kode Terpakai khusus modul Aset.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Muat ulang pengaturan aset" @click="load(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" aria-hidden="true" />
        </button>
        <button v-if="activeTab !== 'archives'" type="button" class="primary-button" @click="openCreate">
          <Plus :size="16" aria-hidden="true" /> Tambah {{ tabs.find((t) => t.key === activeTab)?.label }}
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" aria-hidden="true" /> {{ loadError }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <!-- 8 Summary Selector Cards (4x2 Grid on Desktop) -->
    <section class="asset-settings-summary-grid cols-4">
      <button
        v-for="t in tabs"
        :key="t.key"
        type="button"
        class="master-stat-card"
        :class="{ active: activeTab === t.key }"
        @click="activeTab = t.key"
      >
        <span class="mini-icon teal"><component :is="t.icon" :size="18" aria-hidden="true" /></span>
        <div>
          <small>{{ t.label }}</small>
          <strong>{{ tabCount(t.key) }}</strong>
        </div>
      </button>
    </section>

    <section class="panel data-panel">
      <div class="record-tabs">
        <button
          v-for="t in tabs"
          :key="t.key"
          type="button"
          :class="{ active: activeTab === t.key }"
          @click="activeTab = t.key"
        >
          {{ t.label }} ({{ tabCount(t.key) }})
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" aria-hidden="true" />
          <input
            v-model="search"
            :placeholder="`Cari di ${tabs.find((t) => t.key === activeTab)?.label || 'Pengaturan Aset'}...`"
          />
        </label>
      </div>

      <!-- Tab 1: Kategori & Kode -->
      <div v-if="activeTab === 'categories'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Huruf Kode</th>
              <th>Nama Kategori</th>
              <th>Kode Berikutnya</th>
              <th>Aset / Arsip</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="c in paginate(filteredCategories)" :key="c.id">
              <td><span class="asset-prefix-chip">{{ c.prefix }}</span></td>
              <td><strong>{{ c.name }}</strong></td>
              <td><span class="asset-code-pill">{{ nextCodes[c.id] || `${c.prefix}-001` }}</span></td>
              <td>
                <strong>{{ byCategory.find((b) => b.category_id === c.id)?.total ?? 0 }}</strong> tercatat
                <div class="table-sub">{{ countArchivesByCategory(c.id) }} kode arsip terkunci</div>
              </td>
              <td>
                <span class="status-pill" :class="c.active ? 'safe' : 'out'">{{ c.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah kategori" aria-label="Ubah kategori" @click="openEdit(c as any)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus kategori" aria-label="Hapus kategori" @click="removeRow(c)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredCategories.length">
              <td colspan="6"><div class="empty-state compact">Belum ada kategori aset.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 2: Master Nama Barang Aset -->
      <div v-else-if="activeTab === 'item_names'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nama Barang Aset</th>
              <th>Kategori Default</th>
              <th>Unit Tercatat</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="item in paginate(filteredItemNames)" :key="item.id">
              <td><strong>{{ item.name }}</strong></td>
              <td>
                <span v-if="item.asset_categories" class="tag-pill">
                  {{ item.asset_categories.prefix }} · {{ item.asset_categories.name }}
                </span>
                <span v-else class="table-sub">Bebas kategori</span>
              </td>
              <td><strong>{{ countAssetsByName(item.name) }}</strong> unit</td>
              <td>
                <span class="status-pill" :class="item.active ? 'safe' : 'out'">{{ item.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah nama barang" aria-label="Ubah nama barang" @click="openEdit(item as any)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus nama barang" aria-label="Hapus nama barang" @click="removeRow(item)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredItemNames.length">
              <td colspan="5"><div class="empty-state compact">Belum ada master nama barang aset.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 3: Lokasi Aset -->
      <div v-else-if="activeTab === 'locations'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nama Lokasi</th>
              <th>Aset Ditempatkan</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="l in paginate(filteredLocations)" :key="l.id">
              <td><strong>{{ l.name }}</strong></td>
              <td><strong>{{ countAssetsByLocation(l.name) }}</strong> unit</td>
              <td>
                <span class="status-pill" :class="l.active ? 'safe' : 'out'">{{ l.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah lokasi" aria-label="Ubah lokasi" @click="openEdit(l as any)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus lokasi" aria-label="Hapus lokasi" @click="removeRow(l)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredLocations.length">
              <td colspan="4"><div class="empty-state compact">Belum ada lokasi aset terdaftar.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 4: Daftar PIC -->
      <div v-else-if="activeTab === 'pics'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Nama PIC / Penanggung Jawab</th>
              <th>Aset Dipegang</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="p in paginate(filteredPics)" :key="p.id">
              <td><strong>{{ p.name }}</strong></td>
              <td><strong>{{ countAssetsByPic(p.name) }}</strong> unit</td>
              <td>
                <span class="status-pill" :class="p.active ? 'safe' : 'out'">{{ p.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah PIC" aria-label="Ubah PIC" @click="openEdit(p as any)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus PIC" aria-label="Hapus PIC" @click="removeRow(p)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredPics.length">
              <td colspan="4"><div class="empty-state compact">Belum ada daftar PIC aset.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 5: Departemen Aset -->
      <div v-else-if="activeTab === 'departments'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kode</th>
              <th>Nama Departemen</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in paginate(filteredDepartments)" :key="d.id">
              <td><span class="asset-code-pill">{{ d.code }}</span></td>
              <td><strong>{{ d.name }}</strong></td>
              <td>
                <span class="status-pill" :class="d.active ? 'safe' : 'out'">{{ d.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah departemen" aria-label="Ubah departemen" @click="openEdit(d as any)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus departemen" aria-label="Hapus departemen" @click="removeRow(d)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredDepartments.length">
              <td colspan="4"><div class="empty-state compact">Belum ada daftar departemen aset.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 6: Supplier Resmi Aset -->
      <div v-else-if="activeTab === 'suppliers'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kode</th>
              <th>Nama Supplier</th>
              <th>Kontak &amp; Telepon</th>
              <th>Alamat</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in paginate(filteredSuppliers)" :key="s.id">
              <td><span class="asset-code-pill">{{ s.code }}</span></td>
              <td><strong>{{ s.name }}</strong></td>
              <td>
                <div>{{ s.contact_name || '-' }}</div>
                <div class="table-sub">{{ s.phone || '-' }}</div>
              </td>
              <td><span class="table-sub">{{ s.address || '-' }}</span></td>
              <td>
                <span class="status-pill" :class="s.active ? 'safe' : 'out'">{{ s.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah supplier" aria-label="Ubah supplier" @click="openEdit(s as any)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus supplier" aria-label="Hapus supplier" @click="removeRow(s)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredSuppliers.length">
              <td colspan="6"><div class="empty-state compact">Belum ada supplier resmi aset terdaftar.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 7: Toko Online Aset -->
      <div v-else-if="activeTab === 'online_shops'" class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Kode / Marketplace</th>
              <th>Nama Toko Online</th>
              <th>PIC / Akun</th>
              <th>Link / Keterangan</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="s in paginate(filteredOnlineShops)" :key="s.id">
              <td><span class="asset-code-pill">{{ s.code }}</span></td>
              <td><strong>{{ s.name }}</strong></td>
              <td>
                <div>{{ s.contact_name || '-' }}</div>
                <div class="table-sub">{{ s.phone || '-' }}</div>
              </td>
              <td><span class="table-sub">{{ s.address || '-' }}</span></td>
              <td>
                <span class="status-pill" :class="s.active ? 'safe' : 'out'">{{ s.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah toko online" aria-label="Ubah toko online" @click="openEdit(s as any)">
                    <Edit3 :size="15" aria-hidden="true" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus toko online" aria-label="Hapus toko online" @click="removeRow(s)">
                    <Trash2 :size="15" aria-hidden="true" />
                  </button>
                </div>
              </td>
            </tr>
            <tr v-if="!filteredOnlineShops.length">
              <td colspan="6"><div class="empty-state compact">Belum ada toko online aset terdaftar.</div></td>
            </tr>
          </tbody>
        </table>
      </div>

      <!-- Tab 8: Arsip Kode Terpakai -->
      <div v-else class="table-wrap">
        <div class="archive-rule-banner">
          <Archive :size="16" aria-hidden="true" />
          <span>
            Setiap kode aset yang pernah dipakai lalu pindah kategori, berubah prefix, atau dihapus akan dikunci permanen di sini agar
            <strong>tidak pernah terpakai ulang</strong> dan tetap memiliki riwayat audit.
          </span>
        </div>
        <table>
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
            <tr v-for="arch in paginate(filteredArchives)" :key="arch.id">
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
            <tr v-if="!filteredArchives.length">
              <td colspan="5">
                <div class="empty-state compact">
                  Belum ada kode yang masuk arsip. Kode otomatis masuk arsip saat aset dipindah kategori atau dihapus.
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <PaginationBar v-model:page="page" :total-items="activeCount" :page-size="PAGE_SIZE" />
    </section>

    <!-- Create / Edit Modal -->
    <BaseModal
      :open="showModal"
      :title="modalTitle"
      size="md"
      @close="showModal = false"
    >
      <form id="asset-settings-form" class="modal-form asset-modal-form" @submit.prevent="submit">
        <template v-if="activeTab === 'categories'">
          <div class="form-grid-2">
            <label class="field">
              <span>Huruf Awalan Kode (A-Z) *</span>
              <input
                v-model="form.prefix"
                required
                maxlength="4"
                placeholder="Contoh: A"
                style="text-transform:uppercase;font-family:monospace;font-weight:800;font-size:15px;"
                @input="form.prefix = form.prefix.replace(/[^a-zA-Z]/g, '').toUpperCase()"
              />
              <small class="field-hint">
                Hasil: <strong>{{ (form.prefix || 'A').toUpperCase() }}-001</strong>, dst.
              </small>
            </label>
            <label class="field">
              <span>Nama Kategori *</span>
              <input v-model="form.name" required placeholder="Contoh: Elektronik" />
            </label>
          </div>
        </template>

        <template v-else-if="activeTab === 'item_names'">
          <label class="field">
            <span>Nama Barang Aset *</span>
            <input v-model="form.name" required placeholder="Contoh: AC Split / Laptop Kerja / Mobil Operasional" />
          </label>
          <div class="field">
            <span>Kategori Default (Opsional)</span>
            <ModernSelect v-model="form.categoryId" :options="categoryOptionalOptions" searchable />
            <small class="field-hint">Jika diisi, memilih nama barang ini di form aset akan otomatis mengisi kategorinya.</small>
          </div>
        </template>

        <template v-else-if="activeTab === 'locations'">
          <label class="field">
            <span>Nama Lokasi *</span>
            <input v-model="form.name" required placeholder="Contoh: Gudang Utama / Ruang Meeting Lt. 2" />
          </label>
        </template>

        <template v-else-if="activeTab === 'pics'">
          <label class="field">
            <span>Nama PIC / Penanggung Jawab *</span>
            <input v-model="form.name" required placeholder="Contoh: General Affairs (GA) / Budi Santoso" />
          </label>
        </template>

        <template v-else-if="activeTab === 'departments'">
          <div class="form-grid-2">
            <label class="field">
              <span>Kode Departemen</span>
              <input
                v-model="form.code"
                maxlength="20"
                placeholder="Contoh: OPS (Kosong = otomatis)"
                style="text-transform:uppercase;font-family:monospace;"
                @input="form.code = form.code.toUpperCase()"
              />
            </label>
            <label class="field">
              <span>Nama Departemen *</span>
              <input v-model="form.name" required placeholder="Contoh: Operasional Produksi" />
            </label>
          </div>
        </template>

        <template v-else-if="activeTab === 'suppliers' || activeTab === 'online_shops'">
          <div class="form-grid-2">
            <label class="field">
              <span>{{ activeTab === 'online_shops' ? 'Kode / Marketplace' : 'Kode Supplier' }}</span>
              <input
                v-model="form.code"
                :placeholder="activeTab === 'online_shops' ? 'Contoh: Shopee / AOL-04' : 'Contoh: ASUP-04 (Kosong = otomatis)'"
              />
            </label>
            <label class="field">
              <span>{{ activeTab === 'online_shops' ? 'Nama Toko Online *' : 'Nama Supplier Resmi *' }}</span>
              <input
                v-model="form.name"
                required
                :placeholder="activeTab === 'online_shops' ? 'Contoh: Tokopedia Official IT Store' : 'Contoh: PT Graha Teknologi Nusantara'"
              />
            </label>
          </div>
          <div class="form-grid-2">
            <label class="field">
              <span>{{ activeTab === 'online_shops' ? 'PIC / Akun' : 'Nama Kontak' }}</span>
              <input v-model="form.contactName" placeholder="Opsional" />
            </label>
            <label class="field">
              <span>Telepon / CS</span>
              <input v-model="form.phone" placeholder="08xx-xxxx-xxxx" />
            </label>
          </div>
          <label class="field">
            <span>{{ activeTab === 'online_shops' ? 'Link Toko / Keterangan' : 'Alamat Supplier' }}</span>
            <input
              v-model="form.address"
              :placeholder="activeTab === 'online_shops' ? 'https://...' : 'Alamat kantor / gudang supplier'"
            />
          </label>
        </template>

        <div class="field">
          <span>Status</span>
          <ModernSelect v-model="form.active" :options="activeOptions" :searchable="false" />
        </div>
      </form>

      <template #footer>
        <button type="button" class="secondary-button" :disabled="saving" @click="showModal = false">Batal</button>
        <button
          type="submit"
          form="asset-settings-form"
          class="primary-button"
          :disabled="saving || !form.name.trim() || (activeTab === 'categories' && !form.prefix.trim())"
        >
          <Save :size="15" aria-hidden="true" /> {{ saving ? 'Menyimpan...' : 'Simpan' }}
        </button>
      </template>
    </BaseModal>
  </div>
</template>
