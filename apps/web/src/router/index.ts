import { createRouter, createWebHistory } from 'vue-router'
import MainLayout from '@/layouts/MainLayout.vue'
import { useAuthStore } from '@/stores/auth'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/login',
      name: 'login',
      component: () => import('@/pages/LoginPage.vue'),
      meta: { public: true },
    },
    {
      path: '/portal',
      name: 'user-portal',
      component: () => import('@/pages/UserPortalPage.vue'),
      meta: { portal: true },
    },
    {
      path: '/',
      component: MainLayout,
      meta: { masterOnly: true },
      children: [
        { path: '', name: 'dashboard', component: () => import('@/pages/DashboardPage.vue') },
        { path: 'master-data', name: 'master', component: () => import('@/pages/MasterDataPage.vue') },
        { path: 'pengguna', name: 'users-approval', component: () => import('@/pages/UserApprovalsPage.vue') },
        { path: 'pengadaan', name: 'procurements', component: () => import('@/pages/ProcurementsPage.vue') },
        { path: 'barang-masuk', name: 'receipts', component: () => import('@/pages/ReceiptsPage.vue') },
        { path: 'pembelian', redirect: '/barang-masuk' },
        { path: 'barang-keluar', name: 'issuances', component: () => import('@/pages/IssuancesPage.vue') },
        { path: 'pengembalian', name: 'returns', component: () => import('@/pages/ReturnsPage.vue') },
        { path: 'karyawan', name: 'employees', component: () => import('@/pages/EmployeesPage.vue') },
        { path: 'stok', name: 'inventory', component: () => import('@/pages/InventoryPage.vue') },
        { path: 'stok-opname', name: 'stocktakes', component: () => import('@/pages/StocktakesPage.vue') },
        { path: 'pembayaran', name: 'payments', component: () => import('@/pages/PaymentsPage.vue') },
        { path: 'laporan', name: 'reports', component: () => import('@/pages/ReportsPage.vue') },
        { path: 'asset', name: 'assets-dashboard', component: () => import('@/pages/AssetDashboardPage.vue'), meta: { module: 'asset' } },
        { path: 'asset/daftar', name: 'assets', component: () => import('@/pages/AssetsPage.vue'), meta: { module: 'asset', tab: 'list' } },
        { path: 'asset/stok-opname', name: 'assets-stocktakes', component: () => import('@/pages/AssetStocktakesPage.vue'), meta: { module: 'asset' } },
        { path: 'asset/pengadaan', name: 'assets-procurements', component: () => import('@/pages/AssetProcurementsPage.vue'), meta: { module: 'asset' } },
        { path: 'asset/barang-masuk', name: 'assets-receipts', component: () => import('@/pages/AssetReceiptsPage.vue'), meta: { module: 'asset' } },
        { path: 'asset/keluar', name: 'assets-out', component: () => import('@/pages/AssetsPage.vue'), meta: { module: 'asset', tab: 'exits' } },
        { path: 'asset/pembayaran', name: 'assets-payments', component: () => import('@/pages/AssetPaymentsPage.vue'), meta: { module: 'asset' } },
        { path: 'asset/pengaturan', name: 'assets-settings', component: () => import('@/pages/AssetSettingsPage.vue'), meta: { module: 'asset' } },
        { path: 'asset/kategori', redirect: '/asset/pengaturan' },
      ],
    },
  ],
})

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  if (!auth.initialized) {
    await auth.init()
  }

  const isPublic = Boolean(to.meta.public)
  if (!isPublic && !auth.isAuthenticated) {
    return {
      name: 'login',
      query: to.fullPath && to.fullPath !== '/' ? { redirect: to.fullPath } : undefined,
    }
  }

  if (to.name === 'login' && auth.isAuthenticated && to.query.mode !== 'reset' && !auth.passwordRecovery) {
    return auth.isMaster ? { path: '/' } : { name: 'user-portal' }
  }

  // Staff / User accounts are routed exclusively to the clean read-only Viewer Portal
  if (!isPublic && auth.isAuthenticated && !auth.isMaster && !to.meta.portal) {
    return { name: 'user-portal' }
  }

  return true
})

export default router
