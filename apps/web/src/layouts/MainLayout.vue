<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  AlertTriangle, ArrowRightLeft, ArrowUpRight, Bell, Boxes, ChevronDown, ClipboardCheck,
  FileBarChart, FolderKanban, Landmark, LayoutDashboard, LogOut, Menu, PackageCheck,
  PackageMinus, PackagePlus, ReceiptText, RefreshCw, Search, Settings2, ShieldCheck,
  ShoppingBag, UserCheck, UsersRound, X,
} from '@lucide/vue'
import BaseModal from '@/components/BaseModal.vue'
import LiveClock from '@/components/LiveClock.vue'
import { api, attachmentUrl, conditionLabel, formatDate, formatNumber, invalidateApiCache, prefetchApi, variantLabel } from '@/lib/api'
import { useToast } from '@/composables/useToast'
import { useAuthStore } from '@/stores/auth'
import { useMasterStore } from '@/stores/master'

const route = useRoute()
const router = useRouter()
const toast = useToast()
const auth = useAuthStore()
const master = useMasterStore()
const sidebarOpen = ref(false)
const quickQuery = ref('')
const currentYear = new Date().getFullYear()

// Activity & Notification Center state
const showActivityModal = ref(false)
const loadingActivity = ref(false)
const activityError = ref('')
const activityTab = ref<'feed' | 'alerts'>('feed')
const activityTypeFilter = ref<'all' | 'receipt' | 'issuance' | 'return' | 'stocktake_adjustment' | 'other'>('all')
const activitySearch = ref('')
const recentMovements = ref<Array<{
  id: number; occurred_at: string; movement_type: string; condition: string;
  quantity_delta: number; balance_after: number; notes: string | null;
  item_variants?: { size: string; items?: { code?: string; name: string; unit: string } | null } | null
}>>([])

interface NavChildItem {
  name: string
  label: string
  icon?: unknown
}

interface NavTreeNode {
  key: string
  label: string
  icon: unknown
  to?: string
  children?: NavChildItem[]
}

interface NavSectionGroup {
  section: string
  nodes: NavTreeNode[]
}

const inventoryNavGroups: NavSectionGroup[] = [
  {
    section: 'Ringkasan',
    nodes: [
      { key: 'inv-dash', label: 'Dashboard', icon: LayoutDashboard, to: 'dashboard' },
    ],
  },
  {
    section: 'Operasional',
    nodes: [
      {
        key: 'inv-stok',
        label: 'Inventory & Audit',
        icon: Boxes,
        children: [
          { name: 'inventory', label: 'Stok Inventaris' },
          { name: 'stocktakes', label: 'Stok Opname (+/-)' },
        ],
      },
      {
        key: 'inv-arus',
        label: 'Pengadaan & Arus APD',
        icon: ShoppingBag,
        children: [
          { name: 'procurements', label: 'Pengadaan Barang' },
          { name: 'receipts', label: 'Barang Masuk' },
          { name: 'issuances', label: 'Barang Keluar' },
          { name: 'returns', label: 'Pengembalian APD' },
          { name: 'employees', label: 'Karyawan & APD' },
        ],
      },
      {
        key: 'inv-keuangan',
        label: 'Keuangan & Laporan',
        icon: ReceiptText,
        children: [
          { name: 'payments', label: 'History Pembayaran' },
          { name: 'reports', label: 'Laporan' },
        ],
      },
    ],
  },
  {
    section: 'Konfigurasi',
    nodes: [
      {
        key: 'inv-config',
        label: 'Pengaturan',
        icon: Settings2,
        children: [
          { name: 'master', label: 'Master & Pengaturan' },
          { name: 'users-approval', label: 'Persetujuan User' },
        ],
      },
    ],
  },
]

const assetNavGroups: NavSectionGroup[] = [
  {
    section: 'Ringkasan',
    nodes: [
      { key: 'ast-dash', label: 'Dashboard Aset', icon: LayoutDashboard, to: 'assets-dashboard' },
    ],
  },
  {
    section: 'Operasional',
    nodes: [
      {
        key: 'ast-unit',
        label: 'Aset & Stok Opname',
        icon: FolderKanban,
        children: [
          { name: 'assets', label: 'Daftar Aset & Arsip' },
          { name: 'assets-stocktakes', label: 'Stok Opname Aset' },
        ],
      },
      {
        key: 'ast-arus',
        label: 'Pengadaan & Arus Aset',
        icon: ShoppingBag,
        children: [
          { name: 'assets-procurements', label: 'Pengadaan Aset' },
          { name: 'assets-receipts', label: 'Barang Masuk Aset' },
          { name: 'assets-out', label: 'Aset Keluar' },
        ],
      },
      {
        key: 'ast-keuangan',
        label: 'Keuangan',
        icon: ReceiptText,
        children: [
          { name: 'assets-payments', label: 'History Pembayaran' },
        ],
      },
    ],
  },
  {
    section: 'Konfigurasi',
    nodes: [
      {
        key: 'ast-config',
        label: 'Pengaturan',
        icon: Settings2,
        children: [
          { name: 'assets-settings', label: 'Master & Pengaturan Aset' },
          { name: 'users-approval', label: 'Persetujuan User' },
        ],
      },
    ],
  },
]

const openNavGroups = ref<Record<string, boolean>>({
  'inv-stok': true,
  'inv-arus': true,
  'inv-keuangan': true,
  'inv-config': true,
  'ast-unit': true,
  'ast-arus': true,
  'ast-keuangan': true,
  'ast-config': true,
})

function toggleNavGroup(key: string) {
  openNavGroups.value[key] = !openNavGroups.value[key]
}

function isNodeActive(node: NavTreeNode): boolean {
  const cur = String(route.name || '')
  if (node.to) return cur === node.to
  return Boolean(node.children?.some((c) => c.name === cur))
}

watch(
  () => route.name,
  (rName) => {
    const cur = String(rName || '')
    for (const grp of [...inventoryNavGroups, ...assetNavGroups]) {
      for (const node of grp.nodes) {
        if (node.children?.some((c) => c.name === cur)) {
          openNavGroups.value[node.key] = true
        }
      }
    }
  },
  { immediate: true },
)

const activeModule = computed<'inventory' | 'asset'>(() =>
  route.meta.module === 'asset' || String(route.name || '').startsWith('assets') ? 'asset' : 'inventory',
)

const navGroups = computed(() => (activeModule.value === 'asset' ? assetNavGroups : inventoryNavGroups))

function switchModule(mod: 'inventory' | 'asset') {
  sidebarOpen.value = false
  if (mod === 'asset') {
    prefetchNav('assets-dashboard')
    if (activeModule.value !== 'asset') {
      void router.push({ name: 'assets-dashboard' })
    }
  } else {
    if (activeModule.value !== 'inventory') {
      void router.push({ name: 'dashboard' })
    }
  }
}

const prefetched = new Set<string>()
function prefetchNav(name: string) {
  if (prefetched.has(name)) return
  prefetched.add(name)
  if (name === 'inventory') {
    void import('@/pages/InventoryPage.vue')
    prefetchApi('/api/inventory?page=1&limit=200&search=')
  } else if (name === 'stocktakes') {
    void import('@/pages/StocktakesPage.vue')
    prefetchApi('/api/transactions/stocktakes')
  } else if (name === 'procurements') {
    void import('@/pages/ProcurementsPage.vue')
    prefetchApi('/api/procurements')
  } else if (name === 'receipts') {
    void import('@/pages/ReceiptsPage.vue')
    prefetchApi('/api/transactions/purchases')
  } else if (name === 'issuances') {
    void import('@/pages/IssuancesPage.vue')
    prefetchApi('/api/transactions/issuances')
  } else if (name === 'returns') {
    void import('@/pages/ReturnsPage.vue')
    prefetchApi('/api/transactions/returns')
  } else if (name === 'employees') {
    void import('@/pages/EmployeesPage.vue')
    prefetchApi('/api/transactions/issuances')
    prefetchApi('/api/transactions/returns')
  } else if (name === 'payments') {
    void import('@/pages/PaymentsPage.vue')
    prefetchApi('/api/procurements')
    prefetchApi('/api/transactions/purchases')
  } else if (name === 'reports') {
    void import('@/pages/ReportsPage.vue')
    prefetchApi('/api/inventory/movements?limit=300')
  } else if (name === 'master') {
    void import('@/pages/MasterDataPage.vue')
  } else if (name === 'users-approval') {
    void import('@/pages/UserApprovalsPage.vue')
  } else if (name === 'assets-dashboard') {
    void import('@/pages/AssetDashboardPage.vue')
    prefetchApi('/api/assets/summary')
  } else if (name === 'assets' || name === 'assets-out') {
    void import('@/pages/AssetsPage.vue')
    prefetchApi('/api/assets/summary')
  } else if (name === 'assets-procurements') {
    void import('@/pages/AssetProcurementsPage.vue')
    prefetchApi('/api/assets/procurements')
  } else if (name === 'assets-receipts') {
    void import('@/pages/AssetReceiptsPage.vue')
    prefetchApi('/api/assets/receipts')
  } else if (name === 'assets-stocktakes') {
    void import('@/pages/AssetStocktakesPage.vue')
    prefetchApi('/api/assets/stocktakes')
  } else if (name === 'assets-payments') {
    void import('@/pages/AssetPaymentsPage.vue')
    prefetchApi('/api/assets/procurements')
    prefetchApi('/api/assets/receipts')
  } else if (name === 'assets-settings') {
    void import('@/pages/AssetSettingsPage.vue')
    prefetchApi('/api/assets/summary')
  }
}

const allNav = [...inventoryNavGroups, ...assetNavGroups].flatMap((g) =>
  g.nodes.flatMap((node) =>
    node.to
      ? [{ name: node.to, label: node.label, section: g.section }]
      : (node.children || []).map((c) => ({ name: c.name, label: c.label, section: node.label })),
  ),
)
const activeNav = computed(() => allNav.find((item) => item.name === route.name))
const pageTitle = computed(() => activeNav.value?.label || 'Inventaris APD')
const pageSection = computed(() => activeNav.value?.section || 'Operasional')
const alertCount = computed(() => master.variants.filter((v) => v.stock_status !== 'safe').length)
const lowVariants = computed(() =>
  master.variants
    .filter((v) => v.stock_status !== 'safe')
    .sort((a, b) => (a.stock_status === 'out' ? -1 : 1) - (b.stock_status === 'out' ? -1 : 1)),
)

const filteredMovements = computed(() => {
  const q = activitySearch.value.trim().toLowerCase()
  return recentMovements.value.filter((m) => {
    if (activityTypeFilter.value === 'other') {
      if (['receipt', 'issuance', 'return', 'stocktake_adjustment'].includes(m.movement_type)) return false
    } else if (activityTypeFilter.value !== 'all' && m.movement_type !== activityTypeFilter.value) {
      return false
    }
    if (!q) return true
    const itemName = variantLabel({ name: m.item_variants?.items?.name, size: m.item_variants?.size }).toLowerCase()
    const typeName = movementLabel(m.movement_type).toLowerCase()
    const notes = (m.notes || '').toLowerCase()
    const code = (m.item_variants?.items?.code || '').toLowerCase()
    return itemName.includes(q) || typeName.includes(q) || notes.includes(q) || code.includes(q)
  })
})

function movementLabel(t: string) {
  const map: Record<string, string> = {
    opening_stock: 'Stok Awal',
    receipt: 'Barang Masuk',
    issuance: 'Barang Keluar',
    return: 'Pengembalian APD',
    stocktake_adjustment: 'Stok Opname',
    condition_transfer: 'Pindah Kondisi',
  }
  return map[t] || t
}

function movementIcon(t: string) {
  if (t === 'receipt' || t === 'opening_stock') return PackagePlus
  if (t === 'issuance') return PackageMinus
  if (t === 'return') return PackageCheck
  if (t === 'stocktake_adjustment') return ClipboardCheck
  if (t === 'condition_transfer') return ArrowRightLeft
  return Boxes
}

async function fetchActivity(force = false) {
  if (force) invalidateApiCache('/api/inventory/movements')
  loadingActivity.value = true
  activityError.value = ''
  try {
    const [movRes] = await Promise.all([
      api<{ data: typeof recentMovements.value }>('/api/inventory/movements?limit=30'),
      master.refresh(force),
    ])
    recentMovements.value = movRes.data
  } catch (e) {
    activityError.value = e instanceof Error ? e.message : 'Gagal memuat pergerakan terbaru'
  } finally {
    loadingActivity.value = false
  }
}

function openActivityModal() {
  showActivityModal.value = true
  activityTab.value = 'feed'
  activityTypeFilter.value = 'all'
  activitySearch.value = ''
  void fetchActivity(true)
}

function goToAlertItem(stockStatus: 'low' | 'out') {
  showActivityModal.value = false
  void router.push({ name: 'inventory', query: { status: stockStatus } })
}

function goToReports() {
  showActivityModal.value = false
  void router.push({ name: 'reports' })
}

async function handleSignOut() {
  sidebarOpen.value = false
  await auth.signOut()
  toast.info('Anda telah keluar dari sistem.', 'Sesi Berakhir')
  await router.replace({ name: 'login' })
}

function onQuickSearch() {
  const q = quickQuery.value.trim()
  if (!q) return
  if (activeModule.value === 'asset') {
    void router.push({ name: 'assets', query: { search: q } })
  } else {
    void router.push({ name: 'inventory', query: { search: q } })
  }
  quickQuery.value = ''
}

function onGlobalKeydown(e: KeyboardEvent) {
  if (e.key === 'Escape' && sidebarOpen.value) {
    sidebarOpen.value = false
  }
}

onMounted(() => {
  window.addEventListener('keydown', onGlobalKeydown)
  master.refresh().catch(() => {})
  if (auth.isMaster) {
    void auth.refreshPendingCount()
  }
  // Gently preload primary page chunks during browser idle time for instant tab switching
  const warmChunks = () => {
    if (activeModule.value === 'asset') {
      void import('@/pages/AssetDashboardPage.vue')
      void import('@/pages/AssetsPage.vue')
      void import('@/pages/AssetProcurementsPage.vue')
      void import('@/pages/AssetReceiptsPage.vue')
      void import('@/pages/AssetStocktakesPage.vue')
      void import('@/pages/AssetPaymentsPage.vue')
    } else {
      void import('@/pages/InventoryPage.vue')
      void import('@/pages/ProcurementsPage.vue')
      void import('@/pages/ReceiptsPage.vue')
      void import('@/pages/IssuancesPage.vue')
    }
  }
  if (typeof window !== 'undefined') {
    const win = window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }
    if (typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(warmChunks, { timeout: 2500 })
    } else {
      window.setTimeout(warmChunks, 1200)
    }
  }
})

onUnmounted(() => {
  window.removeEventListener('keydown', onGlobalKeydown)
})
</script>

<template>
  <div class="app-shell">
    <div v-if="sidebarOpen" class="sidebar-backdrop" @click="sidebarOpen = false" />
    <aside class="sidebar" :class="{ open: sidebarOpen }">
      <div class="brand-panel">
        <div class="brand-top">
          <div class="brand-mark" :class="{ 'asset-mode': activeModule === 'asset' }">
            <Landmark v-if="activeModule === 'asset'" :size="20" />
            <ShieldCheck v-else :size="20" />
          </div>
          <div class="brand-titles">
            <strong>INVENTRA</strong>
            <span>{{ activeModule === 'asset' ? 'Asset Management' : 'APD Inventory Control' }}</span>
          </div>
          <button class="icon-button sidebar-close" aria-label="Tutup menu" @click="sidebarOpen = false"><X :size="18" /></button>
        </div>

        <RouterLink :to="{ name: 'master' }" class="workspace-pill" title="Ubah identitas & logo perusahaan" @click="sidebarOpen = false">
          <div class="workspace-icon" :class="{ 'has-logo': Boolean(master.company.logoKey) }">
            <img v-if="master.company.logoKey" :src="attachmentUrl(master.company.logoKey)" :alt="master.company.name" />
            <span v-else>{{ master.companyInitials }}</span>
          </div>
          <div class="workspace-meta">
            <strong>{{ master.company.name }}</strong>
            <small>{{ master.company.tagline }}</small>
          </div>
          <Settings2 :size="14" class="workspace-gear" />
        </RouterLink>
      </div>

      <nav class="nav-plots" aria-label="Navigasi Utama">
        <div v-for="group in navGroups" :key="group.section" class="nav-plot">
          <p class="nav-section">{{ group.section }}</p>
          <div class="nav-list">
            <template v-for="node in group.nodes" :key="node.key">
              <!-- Direct single link -->
              <RouterLink
                v-if="node.to"
                :to="{ name: node.to }"
                class="nav-tree-parent"
                @mouseenter="prefetchNav(node.to)"
                @focus="prefetchNav(node.to)"
                @click="sidebarOpen = false"
              >
                <component :is="node.icon" :size="17" aria-hidden="true" />
                <span>{{ node.label }}</span>
              </RouterLink>

              <!-- Collapsible Tree Group with L-shaped Sub-Menu Connector -->
              <div v-else class="nav-tree-group" :class="{ expanded: openNavGroups[node.key], 'has-active': isNodeActive(node) }">
                <button
                  type="button"
                  class="nav-tree-trigger"
                  :class="{ active: isNodeActive(node) }"
                  :aria-expanded="Boolean(openNavGroups[node.key])"
                  @click="toggleNavGroup(node.key)"
                >
                  <component :is="node.icon" :size="17" aria-hidden="true" />
                  <span class="nav-tree-label">{{ node.label }}</span>
                  <span
                    v-if="node.children?.some((c) => c.name === 'users-approval') && auth.pendingUsersCount > 0 && !openNavGroups[node.key]"
                    class="nav-pending-badge"
                  >
                    {{ auth.pendingUsersCount }}
                  </span>
                  <ChevronDown :size="15" class="nav-tree-chevron" :class="{ rotated: openNavGroups[node.key] }" aria-hidden="true" />
                </button>

                <div v-show="openNavGroups[node.key]" class="nav-sub-tree">
                  <RouterLink
                    v-for="(child, cIdx) in node.children"
                    :key="child.name"
                    :to="{ name: child.name }"
                    class="nav-sub-link"
                    :class="{ 'is-last': cIdx === (node.children?.length || 1) - 1 }"
                    @mouseenter="prefetchNav(child.name)"
                    @focus="prefetchNav(child.name)"
                    @click="sidebarOpen = false"
                  >
                    <span class="nav-sub-text">{{ child.label }}</span>
                    <span
                      v-if="child.name === 'users-approval' && auth.pendingUsersCount > 0"
                      class="nav-pending-badge"
                    >
                      {{ auth.pendingUsersCount }}
                    </span>
                  </RouterLink>
                </div>
              </div>
            </template>
          </div>
        </div>
      </nav>

      <div class="sidebar-foot">
        <div class="user-card">
          <span class="avatar" :class="{ 'has-photo': Boolean(auth.user?.avatarUrl) }">
            <img v-if="auth.user?.avatarUrl" :src="auth.user.avatarUrl" :alt="auth.user.fullName" width="34" height="34" referrerpolicy="no-referrer" />
            <template v-else>{{ auth.userInitials }}</template>
          </span>
          <span class="user-card-meta">
            <strong>{{ auth.user?.fullName || 'Pengguna' }}</strong>
            <small>{{ auth.roleLabel }} · {{ auth.user?.email || 'Aktif' }}</small>
          </span>
          <button
            type="button"
            class="sidebar-logout-btn"
            title="Keluar dari akun"
            aria-label="Keluar dari akun"
            @click="handleSignOut"
          >
            <LogOut :size="15" />
          </button>
        </div>
      </div>
    </aside>

    <main class="main-area">
      <header class="topbar">
        <div class="topbar-left">
          <button
            type="button"
            class="icon-button menu-button"
            aria-label="Buka menu navigasi"
            :aria-expanded="sidebarOpen"
            @click="sidebarOpen = true"
          >
            <Menu :size="20" />
          </button>

          <div class="module-switcher" role="tablist" aria-label="Pilih Modul Utama">
            <button
              type="button"
              role="tab"
              :aria-selected="activeModule === 'inventory'"
              class="module-switch-btn"
              :class="{ active: activeModule === 'inventory', 'is-inventory': true }"
              @click="switchModule('inventory')"
            >
              <span class="module-switch-icon"><Boxes :size="15" /></span>
              <span class="module-switch-label">Inventory</span>
            </button>
            <button
              type="button"
              role="tab"
              :aria-selected="activeModule === 'asset'"
              class="module-switch-btn"
              :class="{ active: activeModule === 'asset', 'is-asset': true }"
              @mouseenter="prefetchNav('assets')"
              @click="switchModule('asset')"
            >
              <span class="module-switch-icon"><Landmark :size="15" /></span>
              <span class="module-switch-label">Asset</span>
            </button>
          </div>

          <div class="topbar-breadcrumb">
            <span class="crumb-section">{{ pageSection }}</span>
            <span class="crumb-sep">/</span>
            <strong class="crumb-current">{{ pageTitle }}</strong>
          </div>
        </div>

        <div class="topbar-center">
          <LiveClock />
        </div>

        <div class="top-actions">
          <form class="global-search" @submit.prevent="onQuickSearch">
            <Search :size="16" />
            <input
              v-model="quickQuery"
              :placeholder="activeModule === 'asset' ? 'Cari kode, nama, PIC, lokasi aset...' : 'Cari barang di stok inventaris...'"
            />
          </form>
          <button
            class="icon-button notification"
            :title="`Pergerakan terbaru & ${alertCount} stok perlu perhatian`"
            aria-label="Notifikasi Pergerakan"
            @click="openActivityModal"
          >
            <Bell :size="18" />
            <i v-if="alertCount > 0" />
          </button>
          <button
            type="button"
            class="top-avatar-btn"
            :title="`${auth.user?.fullName || 'Akun'} (${auth.roleLabel}) — Klik untuk keluar`"
            aria-label="Keluar dari akun"
            @click="handleSignOut"
          >
            <img
              v-if="auth.user?.avatarUrl"
              :src="auth.user.avatarUrl"
              :alt="auth.user.fullName"
              width="32"
              height="32"
              referrerpolicy="no-referrer"
            />
            <span v-else>{{ auth.userInitials }}</span>
          </button>
        </div>
      </header>
      <div class="page-content">
        <RouterView v-slot="{ Component }">
          <KeepAlive :max="12">
            <component :is="Component" />
          </KeepAlive>
        </RouterView>
      </div>
      <footer class="app-footer">
        <a href="https://daysheet.id" target="_blank" rel="noopener noreferrer" class="footer-brand-bar" title="Kunjungi situs resmi DaySheet.id">
          <img src="/daysheet-logo.png" alt="DaySheet.id" width="22" height="22" class="footer-brand-logo" />
          <span class="footer-brand-sep" />
          <span class="footer-brand-copy">© {{ currentYear }} <strong>daysheet.id</strong> · All rights reserved</span>
        </a>
      </footer>
    </main>

    <BaseModal
      :open="showActivityModal"
      title="Pergerakan & Aktivitas Terbaru"
      subtitle="Pantau seluruh arus mutasi gudang terbaru dan peringatan stok menipis atau habis."
      size="xl"
      @close="showActivityModal = false"
    >
      <div class="activity-center-header">
        <div class="record-tabs" style="margin-bottom:0;">
          <button type="button" :class="{ active: activityTab === 'feed' }" @click="activityTab = 'feed'">
            Aktivitas Mutasi ({{ recentMovements.length }})
          </button>
          <button type="button" :class="{ active: activityTab === 'alerts' }" @click="activityTab = 'alerts'">
            Peringatan Stok ({{ lowVariants.length }})
          </button>
        </div>
        <div class="activity-center-actions">
          <button type="button" class="secondary-button xs" :disabled="loadingActivity" @click="fetchActivity(true)">
            <RefreshCw :size="14" :class="{ spinning: loadingActivity }" /> Segarkan
          </button>
          <button type="button" class="secondary-button xs" @click="goToReports">
            Buka Laporan <ArrowUpRight :size="14" />
          </button>
        </div>
      </div>

      <div v-if="activityError" class="inline-alert" style="margin-top:12px;">
        <AlertTriangle :size="16" /> {{ activityError }}
        <button type="button" @click="fetchActivity(true)">Coba lagi</button>
      </div>

      <!-- Tab 1: Modern Activity Feed -->
      <div v-if="activityTab === 'feed'" class="activity-feed-panel">
        <div class="activity-filter-bar">
          <label class="search-field" style="flex:1;min-width:200px;">
            <Search :size="15" />
            <input v-model="activitySearch" placeholder="Cari nama barang, jenis aktivitas, atau catatan..." />
          </label>
          <div class="activity-type-chips">
            <button type="button" :class="{ active: activityTypeFilter === 'all' }" @click="activityTypeFilter = 'all'">Semua</button>
            <button type="button" :class="{ active: activityTypeFilter === 'receipt' }" @click="activityTypeFilter = 'receipt'">Masuk</button>
            <button type="button" :class="{ active: activityTypeFilter === 'issuance' }" @click="activityTypeFilter = 'issuance'">Keluar</button>
            <button type="button" :class="{ active: activityTypeFilter === 'return' }" @click="activityTypeFilter = 'return'">Kembali</button>
            <button type="button" :class="{ active: activityTypeFilter === 'stocktake_adjustment' }" @click="activityTypeFilter = 'stocktake_adjustment'">Opname</button>
            <button type="button" :class="{ active: activityTypeFilter === 'other' }" @click="activityTypeFilter = 'other'">Lainnya</button>
          </div>
        </div>

        <div v-if="loadingActivity" class="loading-row">Memuat aktivitas mutasi terbaru...</div>

        <div v-else-if="!filteredMovements.length" class="empty-state compact">
          <Boxes :size="26" />
          <strong>Belum ada aktivitas mutasi yang cocok.</strong>
          <span>Coba ubah filter atau lakukan transaksi baru.</span>
        </div>

        <ul v-else class="activity-feed-list">
          <li v-for="m in filteredMovements" :key="m.id" class="activity-feed-item">
            <span class="activity-feed-icon">
              <component :is="movementIcon(m.movement_type)" :size="17" />
            </span>
            <div class="activity-feed-body">
              <div class="activity-feed-top">
                <strong>{{ variantLabel({ name: m.item_variants?.items?.name || 'Barang APD', size: m.item_variants?.size }) }}</strong>
                <span class="tag-pill">{{ movementLabel(m.movement_type) }}</span>
                <span class="tag-pill">{{ conditionLabel(m.condition) }}</span>
              </div>
              <p class="activity-feed-meta">
                <span>{{ formatDate(m.occurred_at) }}</span>
                <span v-if="m.notes" class="activity-feed-dot">·</span>
                <span v-if="m.notes">{{ m.notes }}</span>
              </p>
            </div>
            <div class="activity-feed-numbers">
              <span class="delta-pill" :class="Number(m.quantity_delta) >= 0 ? 'plus' : 'minus'">
                {{ Number(m.quantity_delta) >= 0 ? '+' : '' }}{{ formatNumber(m.quantity_delta) }} {{ m.item_variants?.items?.unit || '' }}
              </span>
              <small>Stok Akhir: <strong>{{ formatNumber(m.balance_after) }} {{ m.item_variants?.items?.unit || '' }}</strong></small>
            </div>
          </li>
        </ul>
      </div>

      <!-- Tab 2: Stock Alerts -->
      <div v-else class="activity-feed-panel">
        <div v-if="!lowVariants.length" class="empty-state compact">
          <ShieldCheck :size="28" />
          <strong>Semua stok berada dalam batas aman!</strong>
          <span>Tidak ada item APD yang menipis atau habis saat ini.</span>
        </div>
        <ul v-else class="activity-alert-list">
          <li v-for="v in lowVariants" :key="v.variant_id">
            <button type="button" class="activity-alert-row" @click="goToAlertItem(v.stock_status as 'low' | 'out')">
              <span class="activity-feed-icon"><AlertTriangle :size="17" /></span>
              <div class="activity-feed-body">
                <strong>{{ variantLabel(v) }}</strong>
                <small class="table-sub">Kode {{ v.code }} · Batas minimum {{ formatNumber(v.minimum_stock) }} {{ v.unit }}</small>
              </div>
              <div class="activity-feed-numbers">
                <span class="status-pill" :class="v.stock_status">
                  {{ v.stock_status === 'out' ? 'Habis' : 'Menipis' }} · {{ formatNumber(v.total_available) }} {{ v.unit }}
                </span>
                <small>Lihat di Stok Inventaris</small>
              </div>
            </button>
          </li>
        </ul>
      </div>
    </BaseModal>
  </div>
</template>
