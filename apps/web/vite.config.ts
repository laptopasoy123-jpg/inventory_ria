import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import { fileURLToPath, URL } from 'node:url'

const emptyStub = fileURLToPath(new URL('./src/lib/empty-stub.ts', import.meta.url))

export default defineConfig({
  envDir: '../..',
  plugins: [vue() as any],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
      html2canvas: emptyStub,
      canvg: emptyStub,
    },
  },
  build: {
    target: 'es2022',
    cssMinify: 'esbuild',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          'vue-vendor': ['vue', 'vue-router', 'pinia'],
          'ui-icons': ['@lucide/vue'],
          'pdf-vendor': ['jspdf', 'jspdf-autotable'],
        },
      },
    },
  },
  server: {
    port: 8081,
    proxy: {
      '/api': 'http://127.0.0.1:8190',
      '/health': 'http://127.0.0.1:8190',
    },
  },
})
