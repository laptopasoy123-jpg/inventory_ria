<script setup lang="ts">
import { computed, onActivated, onMounted, ref } from 'vue'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  UsersRound,
  XCircle,
} from '@lucide/vue'
import StatCard from '@/components/StatCard.vue'
import { useToast } from '@/composables/useToast'
import { api, formatDate, formatNumber } from '@/lib/api'
import { useAuthStore } from '@/stores/auth'

interface ManagedUser {
  id: string
  email: string
  fullName: string
  role: 'admin' | 'officer' | 'inspector'
  avatarUrl: string | null
  active: boolean
  approvalStatus: 'pending' | 'approved' | 'rejected'
  canViewInventory: boolean
  canViewAssets: boolean
  createdAt?: string
  approvedAt?: string | null
}

interface UsersStats {
  total: number
  masters: number
  staff: number
  pending: number
  approved: number
  rejected: number
}

const toast = useToast()
const auth = useAuthStore()

const loading = ref(true)
const loadError = ref('')
const busyId = ref('')
const activeTab = ref<'pending' | 'approved' | 'all'>('pending')
const search = ref('')
const users = ref<ManagedUser[]>([])
const stats = ref<UsersStats>({
  total: 0,
  masters: 0,
  staff: 0,
  pending: 0,
  approved: 0,
  rejected: 0,
})

const filteredUsers = computed(() => {
  const q = search.value.trim().toLowerCase()
  return users.value.filter((u) => {
    if (activeTab.value === 'pending' && (u.role === 'admin' || u.approvalStatus !== 'pending')) return false
    if (activeTab.value === 'approved' && (u.role === 'admin' || u.approvalStatus !== 'approved')) return false
    if (!q) return true
    return (
      u.fullName.toLowerCase().includes(q) ||
      u.email.toLowerCase().includes(q) ||
      u.role.toLowerCase().includes(q)
    )
  })
})

function statusLabel(u: ManagedUser) {
  if (u.role === 'admin') return 'Master'
  if (u.approvalStatus === 'approved') return 'Disetujui'
  if (u.approvalStatus === 'rejected') return 'Ditolak'
  return 'Menunggu Ceklis'
}

function statusClass(u: ManagedUser) {
  if (u.role === 'admin') return 'master'
  if (u.approvalStatus === 'approved') return 'active'
  if (u.approvalStatus === 'rejected') return 'disposed'
  return 'other_out'
}

async function fetchUsers() {
  loading.value = true
  loadError.value = ''
  try {
    const res = await api<{ data: { users: ManagedUser[]; stats: UsersStats } }>('/api/auth/users')
    users.value = res.data.users || []
    stats.value = res.data.stats
    auth.pendingUsersCount = res.data.stats.pending || 0
    if (activeTab.value === 'pending' && res.data.stats.pending === 0 && res.data.stats.total > 0) {
      activeTab.value = 'all'
    }
  } catch (err) {
    loadError.value = err instanceof Error ? err.message : 'Gagal memuat daftar pengguna'
  } finally {
    loading.value = false
  }
}

async function patchUser(
  u: ManagedUser,
  patch: {
    approvalStatus?: 'pending' | 'approved' | 'rejected'
    canViewInventory?: boolean
    canViewAssets?: boolean
    active?: boolean
  },
  successMsg: string,
) {
  busyId.value = u.id
  try {
    await api(`/api/auth/users/${u.id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    })
    toast.success(successMsg)
    await fetchUsers()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal memperbarui status pengguna')
  } finally {
    busyId.value = ''
  }
}

function toggleApproval(u: ManagedUser) {
  const next = u.approvalStatus === 'approved' ? 'pending' : 'approved'
  void patchUser(
    u,
    { approvalStatus: next },
    next === 'approved'
      ? `${u.fullName} disetujui — kini dapat melihat Inventory & Aset.`
      : `Persetujuan ${u.fullName} dicabut (kembali menunggu ceklis).`,
  )
}

function toggleInventoryView(u: ManagedUser) {
  const next = !u.canViewInventory
  void patchUser(
    u,
    { canViewInventory: next },
    `Akses lihat Inventory untuk ${u.fullName} ${next ? 'diaktifkan' : 'dinonaktifkan'}.`,
  )
}

function toggleAssetView(u: ManagedUser) {
  const next = !u.canViewAssets
  void patchUser(
    u,
    { canViewAssets: next },
    `Akses lihat Aset untuk ${u.fullName} ${next ? 'diaktifkan' : 'dinonaktifkan'}.`,
  )
}

function rejectUser(u: ManagedUser) {
  void patchUser(u, { approvalStatus: 'rejected' }, `Pendaftaran ${u.fullName} ditolak.`)
}

async function removeUser(u: ManagedUser) {
  if (!window.confirm(`Hapus akun ${u.fullName} (${u.email}) secara permanen?`)) return
  busyId.value = u.id
  try {
    await api(`/api/auth/users/${u.id}`, { method: 'DELETE' })
    toast.success(`Akun ${u.fullName} berhasil dihapus`)
    await fetchUsers()
  } catch (err) {
    toast.error(err instanceof Error ? err.message : 'Gagal menghapus akun pengguna')
  } finally {
    busyId.value = ''
  }
}

onMounted(() => void fetchUsers())
onActivated(() => void fetchUsers())
</script>

<template>
  <div>
    <section class="page-intro">
      <div>
        <h2>Persetujuan &amp; Akses User</h2>
        <p>Ceklis persetujuan pendaftaran Staff dan atur akses lihat data Inventory APD maupun Lokasi Aset.</p>
      </div>
      <div class="intro-actions">
        <button type="button" class="secondary-button square" aria-label="Segarkan" @click="fetchUsers">
          <RefreshCw :size="16" :class="{ spinning: loading }" />
        </button>
      </div>
    </section>

    <div v-if="loadError" class="inline-alert">
      <AlertTriangle :size="16" /> {{ loadError }}
      <button type="button" @click="fetchUsers">Coba lagi</button>
    </div>

    <section class="stats-grid stats-grid-4">
      <StatCard
        label="Menunggu Ceklis"
        :value="formatNumber(stats.pending)"
        hint="Pendaftar baru menunggu persetujuan"
        :value-tone="stats.pending > 0 ? 'red' : 'default'"
        :icon="Clock"
        clickable
        @click="activeTab = 'pending'"
      />
      <StatCard
        label="Staff Disetujui"
        :value="formatNumber(stats.approved)"
        hint="Dapat melihat Inventory & Aset"
        value-tone="teal"
        :icon="CheckCircle2"
        clickable
        @click="activeTab = 'approved'"
      />
      <StatCard
        label="Akun Master"
        :value="formatNumber(stats.masters)"
        hint="Pengelola penuh sistem"
        :icon="ShieldCheck"
        clickable
        @click="activeTab = 'all'"
      />
      <StatCard
        label="Total Akun"
        :value="formatNumber(stats.total)"
        hint="Seluruh akun terdaftar"
        :icon="UsersRound"
        clickable
        @click="activeTab = 'all'"
      />
    </section>

    <section class="panel data-panel">
      <div class="record-tabs">
        <button type="button" :class="{ active: activeTab === 'pending' }" @click="activeTab = 'pending'">
          Menunggu Ceklis ({{ stats.pending }})
        </button>
        <button type="button" :class="{ active: activeTab === 'approved' }" @click="activeTab = 'approved'">
          Disetujui ({{ stats.approved }})
        </button>
        <button type="button" :class="{ active: activeTab === 'all' }" @click="activeTab = 'all'">
          Semua Akun ({{ stats.total }})
        </button>
      </div>

      <div class="table-toolbar filter-toolbar-rich">
        <label class="search-field">
          <Search :size="16" />
          <input v-model="search" placeholder="Cari nama atau email pengguna..." />
        </label>
      </div>

      <div class="table-wrap">
        <div v-if="loading" class="loading-row">Memuat daftar pengguna...</div>
        <div v-else-if="!filteredUsers.length" class="empty-state compact">
          <UsersRound :size="26" />
          <strong>
            {{ activeTab === 'pending' ? 'Tidak ada pendaftaran yang menunggu persetujuan.' : 'Belum ada akun pada filter ini.' }}
          </strong>
          <span>Pendaftaran Staff baru akan otomatis muncul di sini untuk Anda ceklis.</span>
        </div>

        <table v-else>
          <thead>
            <tr>
              <th>Pengguna</th>
              <th>Status</th>
              <th>Ceklis Setujui</th>
              <th>Lihat Inventory</th>
              <th>Lihat Aset</th>
              <th>Terdaftar</th>
              <th />
            </tr>
          </thead>
          <tbody>
            <tr v-for="u in filteredUsers" :key="u.id">
              <td>
                <div class="asset-item-cell">
                  <span class="approval-avatar">
                    <img v-if="u.avatarUrl" :src="u.avatarUrl" :alt="u.fullName" width="32" height="32" referrerpolicy="no-referrer" />
                    <template v-else>{{ (u.fullName || u.email || 'U').slice(0, 2).toUpperCase() }}</template>
                  </span>
                  <div>
                    <strong>{{ u.fullName }}</strong>
                    <div class="table-sub">{{ u.email || '—' }}</div>
                  </div>
                </div>
              </td>
              <td>
                <span class="asset-status-pill" :class="statusClass(u)">{{ statusLabel(u) }}</span>
              </td>
              <td>
                <span v-if="u.role === 'admin'" class="table-sub">Otomatis (Master)</span>
                <label v-else class="approval-check-label" :class="{ checked: u.approvalStatus === 'approved' }">
                  <input
                    type="checkbox"
                    :checked="u.approvalStatus === 'approved'"
                    :disabled="busyId === u.id"
                    @change="toggleApproval(u)"
                  />
                  <span class="approval-check-box"><Check :size="12" /></span>
                  <span>{{ u.approvalStatus === 'approved' ? 'Disetujui' : 'Setujui' }}</span>
                </label>
              </td>
              <td>
                <span v-if="u.role === 'admin'" class="table-sub">Penuh</span>
                <label v-else class="approval-check-label" :class="{ checked: u.canViewInventory }">
                  <input
                    type="checkbox"
                    :checked="u.canViewInventory"
                    :disabled="busyId === u.id"
                    @change="toggleInventoryView(u)"
                  />
                  <span class="approval-check-box"><Check :size="12" /></span>
                  <span>Inventory</span>
                </label>
              </td>
              <td>
                <span v-if="u.role === 'admin'" class="table-sub">Penuh</span>
                <label v-else class="approval-check-label" :class="{ checked: u.canViewAssets }">
                  <input
                    type="checkbox"
                    :checked="u.canViewAssets"
                    :disabled="busyId === u.id"
                    @change="toggleAssetView(u)"
                  />
                  <span class="approval-check-box"><Check :size="12" /></span>
                  <span>Aset</span>
                </label>
              </td>
              <td style="white-space:nowrap;">
                <span class="table-sub">{{ formatDate(u.createdAt) }}</span>
              </td>
              <td>
                <div v-if="u.role !== 'admin'" class="row-actions">
                  <button
                    v-if="u.approvalStatus !== 'rejected'"
                    type="button"
                    class="icon-button"
                    title="Tolak persetujuan"
                    :disabled="busyId === u.id"
                    @click="rejectUser(u)"
                  >
                    <XCircle :size="15" />
                  </button>
                  <button
                    type="button"
                    class="icon-button danger"
                    title="Hapus akun"
                    :disabled="busyId === u.id"
                    @click="removeUser(u)"
                  >
                    <Trash2 :size="15" />
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  </div>
</template>
