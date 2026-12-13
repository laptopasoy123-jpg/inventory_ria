<script setup lang="ts">
defineProps<{
  visible: boolean
  progress: number
  status?: string
}>()
</script>

<template>
  <Transition name="splash-fade">
    <div v-if="visible" class="splash-screen" role="status" aria-live="polite" aria-label="Memuat aplikasi">
      <div class="splash-card">
        <div class="splash-brand-row">
          <div class="splash-logo-frame">
            <img
              src="/daysheet-logo.png"
              alt="DaySheet.id"
              width="38"
              height="38"
              fetchpriority="high"
            />
          </div>
          <div class="splash-brand-copy">
            <strong>INVENTRA</strong>
            <span>powered by daysheet.id</span>
          </div>
        </div>

        <div class="splash-progress-block">
          <div class="splash-progress-meta">
            <span>{{ status || 'Menyiapkan workspace...' }}</span>
            <strong>{{ Math.min(100, Math.max(0, Math.round(progress))) }}%</strong>
          </div>
          <div class="splash-progress-track">
            <div
              class="splash-progress-fill"
              :style="{ width: `${Math.min(100, Math.max(4, progress))}%` }"
            />
          </div>
        </div>

        <div class="splash-foot">
          <span>daysheet.id</span>
          <span>Inventory &amp; Asset Control</span>
        </div>
      </div>
    </div>
  </Transition>
</template>
