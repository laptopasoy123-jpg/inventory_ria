<script setup lang="ts">
import { onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'
import AppSplashLoader from '@/components/AppSplashLoader.vue'
import ToastContainer from '@/components/ToastContainer.vue'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()
const navProgress = ref(0)
let navTimer: number | null = null

router.beforeEach(() => {
  if (!auth.initialized) return
  navProgress.value = 32
  if (navTimer) window.clearInterval(navTimer)
  navTimer = window.setInterval(() => {
    if (navProgress.value < 86) navProgress.value += 14
  }, 120)
})

router.afterEach(() => {
  if (navTimer) {
    window.clearInterval(navTimer)
    navTimer = null
  }
  if (navProgress.value > 0) {
    navProgress.value = 100
    window.setTimeout(() => {
      navProgress.value = 0
    }, 220)
  }
})

onMounted(() => {
  void auth.init()
})
</script>

<template>
  <div v-if="navProgress > 0" class="route-top-progress" aria-hidden="true">
    <div class="route-top-progress-fill" :style="{ width: `${navProgress}%` }" />
  </div>
  <RouterView />
  <AppSplashLoader :visible="auth.booting" :progress="auth.bootProgress" :status="auth.bootStatus" />
  <ToastContainer />
</template>
