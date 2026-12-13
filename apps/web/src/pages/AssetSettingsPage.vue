<script setup lang="ts">
import { computed, onActivated, onMounted, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  AlertTriangle,
  Edit3,
  MapPin,
  Plus,
  RefreshCw,
  Save,
  Search,
  Tag,
  Trash2,
  UserCheck,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import ModernSelect from '@/components/ModernSelect.vue'
import PaginationBar from '@/components/PaginationBar.vue'
import { useToast } from '@/composables/useToast'
import { api, invalidateApiCache } from '@/lib/api'

type SettingsTab = 'categories' | 'locations' | 'pics'

interface AssetCategory {
  id: string
  prefix: string
  name: string
  active: boolean
}

interface AssetRefOption {
  id: string
  name: string
  active: boolean
}

interface AssetRecord {
  id: string
  category_id: string
  location: string
  pic: string
  status: string
}

interface AssetSummaryPayload {
  categories: AssetCategory[]
  locations: AssetRefOption[]
  pics: AssetRefOption[]
  assets: AssetRecord[]
  nextCodes: Record<string, string>
  stats: {
    byCategory: Array<{ category_id: string; total: number; active: number; exited: number }>
  }
}

const route = useRoute()
const toast = useToast()

const activeTab = ref<SettingsTab>('categories')
const loading = ref(true)
const saving = ref(false)
const loadError = ref('')
const search = ref('')
const page = ref(1)
const PAGE_SIZE = 10

const categories = ref<AssetCategory[]>([])
const locations = ref<AssetRefOption[]>([])
const pics = ref<AssetRefOption[]>([])
const assets = ref<AssetRecord[]>([])
const nextCodes = ref<Record<string, string>>({})
const byCategory = ref<AssetSummaryPayload['stats']['byCategory']>([])

const showModal = ref(false)
const editingId = ref<string | null>(null)

const form = reactive({
  prefix: '',
  name: '',
  active: true,
})

const activeOptions = [
  { value: true, label: 'Aktif', badge: 'Tampil di dropdown' },
  { value: false, label: 'Nonaktif', badge: 'Disembunyikan' },
]

const tabs = [
  { key: 'categories' as SettingsTab, label: 'Kategori & Kode', icon: Tag },
  { key: 'locations' as SettingsTab, label: 'Lokasi Aset', icon: MapPin },
  { key: 'pics' as SettingsTab, label: 'Daftar PIC', icon: UserCheck },
]

watch(
  () => route.query.tab,
  (t) => {
    if (t === 'locations' || t === 'pics' || t === 'categories') {
      activeTab.value = t
    }
  },
  { immediate: true },
)

watch([activeTab, search], () => {
  page.value = 1
})

async function load(force = false) {
  if (force) invalidateApiCache('/api/assets')
  loading.value = true
  loadError.value = ''
  try {
    const res = await api<{ data: AssetSummaryPayload }>('/api/assets/summary')
    categories.value = res.data.categories || []
    locations.value = res.data.locations || []
    pics.value = res.data.pics || []
    assets.value = res.data.assets || []
    nextCodes.value = res.data.nextCodes || {}
    byCategory.value = res.data.stats?.byCategory || []
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : 'Gagal memuat pengaturan aset'
  } finally {
    loading.value = false
  }
}

onMounted(() => void load())
onActivated(() => void load())

const filteredCategories = computed(() => {
  const q = search.value.trim().toLowerCase()
  return categories.value.filter(
    (c) => !q || c.prefix.toLowerCase().includes(q) || c.name.toLowerCase().includes(q),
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

const activeCount = computed(() => {
  if (activeTab.value === 'locations') return filteredLocations.value.length
  if (activeTab.value === 'pics') return filteredPics.value.length
  return filteredCategories.value.length
})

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

function openCreate() {
  editingId.value = null
  form.name = ''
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

function openEdit(row: AssetCategory | AssetRefOption) {
  editingId.value = row.id
  form.name = row.name
  form.active = row.active !== false
  form.prefix = 'prefix' in row ? row.prefix : ''
  showModal.value = true
}

const modalTitle = computed(() => {
  const act = editingId.value ? 'Ubah' : 'Tambah'
  if (activeTab.value === 'locations') return `${act} Lokasi Aset`
  if (activeTab.value === 'pics') return `${act} PIC Aset`
  return `${act} Kategori & Kode Aset`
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
    } else if (activeTab.value === 'locations') {
      await api(`/api/assets/locations${suffix}`, {
        method,
        body: JSON.stringify({
          name: form.name.trim(),
          active: form.active,
        }),
      })
    } else {
      await api(`/api/assets/pics${suffix}`, {
        method,
        body: JSON.stringify({
          name: form.name.trim(),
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

async function removeRow(row: AssetCategory | AssetRefOption) {
  const label = 'prefix' in row ? `${row.prefix} — ${row.name}` : row.name
  if (!window.confirm(`Hapus "${label}" secara permanen?`)) return
  try {
    const path =
      activeTab.value === 'categories'
        ? `/api/assets/categories/${row.id}`
        : activeTab.value === 'locations'
          ? `/api/assets/locations/${row.id}`
          : `/api/assets/pics/${row.id}`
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
        <h2>Pengaturan Aset</h2>
        <p>Kelola pilihan dropdown untuk Kategori &amp; Kode Otomatis, Lokasi Aset, serta Daftar PIC.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Muat ulang" @click="load(true)">
          <RefreshCw :size="16" :class="{ spinning: loading }" />
        </button>
        <button type="button" class="primary-button" @click="openCreate">
          <Plus :size="16" /> Tambah {{ tabs.find((t) => t.key === activeTab)?.label }}
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" /> {{ loadError }}
      <button type="button" @click="load(true)">Coba lagi</button>
    </div>

    <!-- 3 Summary Selector Cards -->
    <section class="asset-settings-summary-grid">
      <button
        v-for="t in tabs"
        :key="t.key"
        type="button"
        class="master-stat-card"
        :class="{ active: activeTab === t.key }"
        @click="activeTab = t.key"
      >
        <span class="mini-icon teal"><component :is="t.icon" :size="18" /></span>
        <div>
          <small>{{ t.label }}</small>
          <strong>
            {{ t.key === 'categories' ? categories.length : t.key === 'locations' ? locations.length : pics.length }}
          </strong>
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
          {{ t.label }}
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" />
          <input
            v-model="search"
            :placeholder="
              activeTab === 'categories'
                ? 'Cari huruf kode atau nama kategori...'
                : activeTab === 'locations'
                  ? 'Cari nama lokasi aset...'
                  : 'Cari nama PIC...'
            "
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
              <th>Jumlah Aset</th>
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
                <strong>{{ byCategory.find((b) => b.category_id === c.id)?.total ?? 0 }}</strong> aset
              </td>
              <td>
                <span class="status-pill" :class="c.active ? 'safe' : 'out'">{{ c.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah kategori" @click="openEdit(c)">
                    <Edit3 :size="15" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus kategori" @click="removeRow(c)">
                    <Trash2 :size="15" />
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

      <!-- Tab 2: Lokasi Aset -->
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
              <td><strong>{{ countAssetsByLocation(l.name) }}</strong> aset</td>
              <td>
                <span class="status-pill" :class="l.active ? 'safe' : 'out'">{{ l.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah lokasi" @click="openEdit(l)">
                    <Edit3 :size="15" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus lokasi" @click="removeRow(l)">
                    <Trash2 :size="15" />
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

      <!-- Tab 3: Daftar PIC -->
      <div v-else class="table-wrap">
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
              <td><strong>{{ countAssetsByPic(p.name) }}</strong> aset</td>
              <td>
                <span class="status-pill" :class="p.active ? 'safe' : 'out'">{{ p.active ? 'Aktif' : 'Nonaktif' }}</span>
              </td>
              <td>
                <div class="row-actions">
                  <button type="button" class="icon-button" title="Ubah PIC" @click="openEdit(p)">
                    <Edit3 :size="15" />
                  </button>
                  <button type="button" class="icon-button danger" title="Hapus PIC" @click="removeRow(p)">
                    <Trash2 :size="15" />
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

      <PaginationBar v-model:page="page" :total-items="activeCount" :page-size="PAGE_SIZE" />
    </section>

    <!-- Create / Edit Modal -->
    <BaseModal
      :open="showModal"
      :title="modalTitle"
      size="sm"
      @close="showModal = false"
    >
      <form id="asset-settings-form" class="modal-form asset-modal-form" @submit.prevent="submit">
        <template v-if="activeTab === 'categories'">
          <div class="form-grid-2">
            <label class="field">
              <span>Huruf Awalan Kode (A–Z) *</span>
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

        <template v-else-if="activeTab === 'locations'">
          <label class="field">
            <span>Nama Lokasi *</span>
            <input v-model="form.name" required placeholder="Contoh: Gudang Utama / Ruang Meeting Lt. 2" />
          </label>
        </template>

        <template v-else>
          <label class="field">
            <span>Nama PIC / Penanggung Jawab *</span>
            <input v-model="form.name" required placeholder="Contoh: General Affairs (GA) / Budi Santoso" />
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
          <Save :size="15" /> {{ saving ? 'Menyimpan...' : 'Simpan' }}
        </button>
      </template>
    </BaseModal>
  </div>
</template>
