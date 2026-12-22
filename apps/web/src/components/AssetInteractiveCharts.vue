<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import {
  ArrowUpRight,
  BarChart3,
  Landmark,
  MapPin,
  TrendingUp,
  Wallet,
  X,
} from '@lucide/vue'
import ModernSelect from '@/components/ModernSelect.vue'
import { formatCurrency, formatDate, formatNumber } from '@/lib/api'
import {
  assetStatusLabel,
  formatShortIdr,
  type AssetCategory,
  type AssetProcurement,
  type AssetReceiptRecord,
  type AssetRecord,
  type AssetSummaryPayload,
} from '@/lib/asset-helpers'

const props = defineProps<{
  summary: AssetSummaryPayload
  procurements: AssetProcurement[]
  receipts: AssetReceiptRecord[]
  year: number
}>()

const router = useRouter()

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des']

// Chart 1 controls
const selectedCategory = ref<string>('all')
const chartMetric = ref<'units' | 'value'>('units')
const chartStyle = ref<'bar' | 'area'>('bar')
const hoveredMonth = ref<number | null>(null)
const pinnedMonth = ref<number | null>(null)

// Chart 2 donut interaction
const activeDonutKey = ref<string | null>(null)

// Chart 3 distribution metric toggle
const distMetric = ref<'units' | 'value'>('units')
const hoveredCatId = ref<string | null>(null)

const categoryOptions = computed(() => [
  { value: 'all', label: 'Semua Kategori' },
  ...props.summary.categories.map((c: AssetCategory) => ({
    value: c.id,
    label: `${c.prefix} : ${c.name}`,
  })),
])

const scopedAssets = computed(() =>
  selectedCategory.value === 'all'
    ? props.summary.assets
    : props.summary.assets.filter((a) => a.category_id === selectedCategory.value),
)

interface MonthlyBucket {
  month: string
  monthIndex: number
  incoming: number
  outgoing: number
  acquisitionValue: number
  poValue: number
  incomingItems: AssetRecord[]
  outgoingItems: AssetRecord[]
}

const monthlySeries = computed<MonthlyBucket[]>(() => {
  const y = props.year
  const buckets: MonthlyBucket[] = MONTH_LABELS.map((month, idx) => ({
    month,
    monthIndex: idx,
    incoming: 0,
    outgoing: 0,
    acquisitionValue: 0,
    poValue: 0,
    incomingItems: [],
    outgoingItems: [],
  }))

  for (const a of scopedAssets.value) {
    if (a.entry_date) {
      const d = new Date(a.entry_date)
      if (!Number.isNaN(d.getTime()) && d.getFullYear() === y) {
        const b = buckets[d.getMonth()]!
        b.incoming += 1
        b.acquisitionValue += Number(a.purchase_value || 0)
        b.incomingItems.push(a)
      }
    }
    if ((a.status === 'sold' || a.status === 'disposed' || a.status === 'other_out') && a.exit_date) {
      const d = new Date(a.exit_date)
      if (!Number.isNaN(d.getTime()) && d.getFullYear() === y) {
        const b = buckets[d.getMonth()]!
        b.outgoing += 1
        b.outgoingItems.push(a)
      }
    }
  }

  for (const p of props.procurements) {
    if (p.status === 'cancelled' || !p.procurement_date) continue
    const d = new Date(p.procurement_date)
    if (!Number.isNaN(d.getTime()) && d.getFullYear() === y) {
      const matchedVal =
        selectedCategory.value === 'all'
          ? Number(p.total_amount || 0)
          : p.items
              .filter((it) => it.category_id === selectedCategory.value)
              .reduce((s, it) => s + Number(it.ordered_quantity || 0) * Number(it.unit_price || 0), 0)
      buckets[d.getMonth()]!.poValue += matchedVal
    }
  }

  return buckets
})

const activeMonthIndex = computed(() => {
  if (hoveredMonth.value !== null) return hoveredMonth.value
  if (pinnedMonth.value !== null) return pinnedMonth.value
  return null
})

const activeMonthBucket = computed(() =>
  activeMonthIndex.value !== null ? monthlySeries.value[activeMonthIndex.value] ?? null : null,
)

const pinnedBucket = computed(() =>
  pinnedMonth.value !== null ? monthlySeries.value[pinnedMonth.value] ?? null : null,
)

const totalsYear = computed(() => {
  let incoming = 0
  let outgoing = 0
  let acquisitionValue = 0
  let poValue = 0
  for (const b of monthlySeries.value) {
    incoming += b.incoming
    outgoing += b.outgoing
    acquisitionValue += b.acquisitionValue
    poValue += b.poValue
  }
  return { incoming, outgoing, acquisitionValue, poValue }
})

// SVG Geometry for Interactive 12-Month Chart
const SVG_W = 680
const SVG_H = 228
const PAD_L = 52
const PAD_R = 16
const PAD_T = 18
const PAD_B = 30
const PLOT_W = SVG_W - PAD_L - PAD_R
const PLOT_H = SVG_H - PAD_T - PAD_B

const yMax = computed(() => {
  const vals = monthlySeries.value.flatMap((b) =>
    chartMetric.value === 'units'
      ? [b.incoming, b.outgoing]
      : [b.acquisitionValue, b.poValue],
  )
  const rawMax = Math.max(1, ...vals)
  if (chartMetric.value === 'units') {
    return rawMax <= 4 ? 4 : Math.ceil(rawMax / 2) * 2
  }
  const mag = Math.pow(10, Math.floor(Math.log10(rawMax)))
  return Math.ceil(rawMax / mag) * mag
})

const yTicks = computed(() => {
  const max = yMax.value
  return [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const val = max * ratio
    const y = PAD_T + PLOT_H - ratio * PLOT_H
    return {
      val,
      y,
      label: chartMetric.value === 'units' ? String(Math.round(val)) : formatShortIdr(val),
    }
  })
})

function xSlotCenter(idx: number): number {
  const slotW = PLOT_W / 12
  return PAD_L + slotW * idx + slotW / 2
}

function yPos(val: number): number {
  return PAD_T + PLOT_H - (Math.max(0, val) / yMax.value) * PLOT_H
}

const primarySeriesPoints = computed(() =>
  monthlySeries.value.map((b, idx) => {
    const val = chartMetric.value === 'units' ? b.incoming : b.acquisitionValue
    return { x: xSlotCenter(idx), y: yPos(val), val, idx }
  }),
)

const secondarySeriesPoints = computed(() =>
  monthlySeries.value.map((b, idx) => {
    const val = chartMetric.value === 'units' ? b.outgoing : b.poValue
    return { x: xSlotCenter(idx), y: yPos(val), val, idx }
  }),
)

function buildSmoothLine(pts: Array<{ x: number; y: number }>): string {
  if (!pts.length) return ''
  let d = `M ${pts[0]!.x} ${pts[0]!.y}`
  for (let i = 1; i < pts.length; i += 1) {
    const prev = pts[i - 1]!
    const cur = pts[i]!
    const cx = (prev.x + cur.x) / 2
    d += ` C ${cx} ${prev.y}, ${cx} ${cur.y}, ${cur.x} ${cur.y}`
  }
  return d
}

function buildAreaPath(pts: Array<{ x: number; y: number }>): string {
  if (!pts.length) return ''
  const line = buildSmoothLine(pts)
  const baseY = PAD_T + PLOT_H
  return `${line} L ${pts[pts.length - 1]!.x} ${baseY} L ${pts[0]!.x} ${baseY} Z`
}

const primaryLinePath = computed(() => buildSmoothLine(primarySeriesPoints.value))
const primaryAreaPath = computed(() => buildAreaPath(primarySeriesPoints.value))
const secondaryLinePath = computed(() => buildSmoothLine(secondarySeriesPoints.value))
const secondaryAreaPath = computed(() => buildAreaPath(secondarySeriesPoints.value))

function togglePinMonth(idx: number) {
  pinnedMonth.value = pinnedMonth.value === idx ? null : idx
}

// Interactive Donut Chart
const DONUT_R = 54
const DONUT_C = 2 * Math.PI * DONUT_R

const donutSegments = computed(() => {
  const s = props.summary.stats
  const total = Math.max(1, s.total)
  const valByStatus = {
    active: 0,
    missing: 0,
    sold: 0,
    disposed: 0,
    other_out: 0,
  }
  for (const a of props.summary.assets) {
    const val = Number(a.purchase_value || 0)
    if (a.status in valByStatus) {
      valByStatus[a.status as keyof typeof valByStatus] += val
    }
  }

  const items = [
    { key: 'active', label: 'Aktif / Tersedia', count: s.active, value: valByStatus.active, color: '#0b7d72', route: { name: 'assets', query: { status: 'active' } } },
    { key: 'missing', label: 'Hilang (Opname)', count: s.missing || 0, value: valByStatus.missing, color: '#d97706', route: { name: 'assets-stocktakes', query: { tab: 'missing' } } },
    { key: 'sold', label: 'Dijual', count: s.sold, value: valByStatus.sold, color: '#0c1118', route: { name: 'assets-out', query: { exitType: 'sold' } } },
    { key: 'disposed', label: 'Dimusnahkan', count: s.disposed, value: valByStatus.disposed, color: '#e8481c', route: { name: 'assets-out', query: { exitType: 'disposed' } } },
    { key: 'other_out', label: 'Keluar Lainnya', count: s.other_out, value: valByStatus.other_out, color: '#64748b', route: { name: 'assets-out', query: { exitType: 'other_out' } } },
  ]
  let offset = 0
  return items.map((item) => {
    const pct = s.total > 0 ? Math.round((item.count / total) * 100) : 0
    const len = s.total > 0 ? (item.count / total) * DONUT_C : 0
    const seg = { ...item, pct, dashArray: `${len} ${DONUT_C - len}`, dashOffset: -offset }
    offset += len
    return seg
  })
})

const highlightedDonut = computed(() =>
  activeDonutKey.value ? donutSegments.value.find((s) => s.key === activeDonutKey.value) ?? null : null,
)

// Category & Location Interactive Distribution
const categoryMax = computed(() =>
  Math.max(
    1,
    ...props.summary.stats.byCategory.map((b) => (distMetric.value === 'units' ? b.total : Number(b.totalValue || 0))),
  ),
)

const locationMax = computed(() =>
  Math.max(
    1,
    ...props.summary.stats.byLocation.map((b) => (distMetric.value === 'units' ? b.total : Number(b.totalValue || 0))),
  ),
)

// Active Asset Ratio
const activeAssetPct = computed(() => {
  const total = Number(props.summary.stats.total || 0)
  const active = Number(props.summary.stats.active || 0)
  if (total <= 0) return 0
  return Math.min(100, Math.round((active / total) * 100))
})
</script>

<template>
  <div class="asset-charts-stack">
    <!-- ROW 1: Interactive 12-Month Trend Chart + Interactive Status Donut -->
    <section class="dashboard-grid">
      <article class="panel chart-panel interactive-chart-panel">
        <div class="panel-header chart-header-wrap">
          <div>
            <h3>
              {{
                chartMetric === 'units'
                  ? `Arus Unit Aset Masuk & Keluar (${year})`
                  : `Nilai Aset Masuk vs Pengadaan PO (${year})`
              }}
            </h3>
            <p v-if="chartMetric === 'units'">
              Masuk: <strong>{{ formatNumber(totalsYear.incoming) }}</strong> unit ·
              Keluar: <strong>{{ formatNumber(totalsYear.outgoing) }}</strong> unit ·
              Klik bulan untuk rincian unit
            </p>
            <p v-else>
              Unit Masuk: <strong>{{ formatCurrency(totalsYear.acquisitionValue) }}</strong> ·
              Pengadaan PO: <strong>{{ formatCurrency(totalsYear.poValue) }}</strong>
            </p>
          </div>

          <div class="chart-controls-bar">
            <div class="chart-seg-group" role="group" aria-label="Pilih metrik grafik">
              <button
                type="button"
                class="chart-seg-btn"
                :class="{ active: chartMetric === 'units' }"
                @click="chartMetric = 'units'"
              >
                Unit
              </button>
              <button
                type="button"
                class="chart-seg-btn"
                :class="{ active: chartMetric === 'value' }"
                @click="chartMetric = 'value'"
              >
                Rupiah
              </button>
            </div>

            <div class="chart-seg-group" role="group" aria-label="Pilih gaya grafik">
              <button
                type="button"
                class="chart-seg-btn icon-only"
                :class="{ active: chartStyle === 'bar' }"
                title="Grafik Batang"
                aria-label="Grafik Batang"
                @click="chartStyle = 'bar'"
              >
                <BarChart3 :size="14" aria-hidden="true" />
              </button>
              <button
                type="button"
                class="chart-seg-btn icon-only"
                :class="{ active: chartStyle === 'area' }"
                title="Grafik Area & Garis"
                aria-label="Grafik Area & Garis"
                @click="chartStyle = 'area'"
              >
                <TrendingUp :size="14" aria-hidden="true" />
              </button>
            </div>

            <ModernSelect
              v-model="selectedCategory"
              :options="categoryOptions"
              compact
              searchable
              search-placeholder="Filter kategori..."
            />
          </div>
        </div>

        <!-- Live Interactive Readout Strip -->
        <div class="chart-readout-strip" aria-live="polite">
          <div class="chart-legend compact-legend">
            <span>
              <i class="incoming" />
              {{ chartMetric === 'units' ? 'Aset Masuk' : 'Nilai Perolehan' }}
            </span>
            <span>
              <i :class="chartMetric === 'units' ? 'outgoing' : 'paid'" />
              {{ chartMetric === 'units' ? 'Aset Keluar' : 'Nilai Pengadaan (PO)' }}
            </span>
          </div>

          <div v-if="activeMonthBucket" class="chart-live-values">
            <span class="chart-live-month">{{ activeMonthBucket.month }} {{ year }}</span>
            <template v-if="chartMetric === 'units'">
              <span class="chart-live-kv teal">
                Masuk: <strong>{{ activeMonthBucket.incoming }}</strong>
              </span>
              <span class="chart-live-kv signal">
                Keluar: <strong>{{ activeMonthBucket.outgoing }}</strong>
              </span>
              <span class="chart-live-kv ink">
                Nilai: <strong>{{ formatShortIdr(activeMonthBucket.acquisitionValue) }}</strong>
              </span>
            </template>
            <template v-else>
              <span class="chart-live-kv teal">
                Unit Masuk: <strong>{{ formatCurrency(activeMonthBucket.acquisitionValue) }}</strong>
              </span>
              <span class="chart-live-kv ink">
                Pengadaan PO: <strong>{{ formatCurrency(activeMonthBucket.poValue) }}</strong>
              </span>
            </template>
          </div>
          <span v-else class="chart-live-hint">Arahkan kursor atau klik bulan pada grafik</span>
        </div>

        <!-- Interactive Responsive SVG Chart -->
        <div class="interactive-svg-wrap" @mouseleave="hoveredMonth = null">
          <svg
            :viewBox="`0 0 ${SVG_W} ${SVG_H}`"
            class="interactive-svg-chart"
            role="img"
            :aria-label="`Grafik bulanan aset tahun ${year}`"
          >
            <!-- Horizontal Grid Lines & Y-axis ticks -->
            <g v-for="t in yTicks" :key="t.val">
              <line
                :x1="PAD_L"
                :x2="SVG_W - PAD_R"
                :y1="t.y"
                :y2="t.y"
                stroke="#e2e6ec"
                stroke-width="1"
                :stroke-dasharray="t.val === 0 ? '' : '3 3'"
              />
              <text
                :x="PAD_L - 8"
                :y="t.y + 4"
                text-anchor="end"
                class="svg-axis-label"
              >
                {{ t.label }}
              </text>
            </g>

            <!-- Active Month Vertical Band Highlight -->
            <rect
              v-if="activeMonthIndex !== null"
              :x="PAD_L + (PLOT_W / 12) * activeMonthIndex + 2"
              :y="PAD_T"
              :width="(PLOT_W / 12) - 4"
              :height="PLOT_H"
              rx="6"
              fill="#0c1118"
              fill-opacity="0.045"
            />

            <!-- BAR MODE -->
            <template v-if="chartStyle === 'bar'">
              <g v-for="(b, idx) in monthlySeries" :key="b.month">
                <rect
                  :x="xSlotCenter(idx) - 13"
                  :y="yPos(chartMetric === 'units' ? b.incoming : b.acquisitionValue)"
                  width="11"
                  :height="Math.max(2, PAD_T + PLOT_H - yPos(chartMetric === 'units' ? b.incoming : b.acquisitionValue))"
                  rx="3"
                  fill="#0b7d72"
                  :opacity="activeMonthIndex === null || activeMonthIndex === idx ? 1 : 0.45"
                  class="svg-bar-animated"
                />
                <rect
                  :x="xSlotCenter(idx) + 2"
                  :y="yPos(chartMetric === 'units' ? b.outgoing : b.poValue)"
                  width="11"
                  :height="Math.max(2, PAD_T + PLOT_H - yPos(chartMetric === 'units' ? b.outgoing : b.poValue))"
                  rx="3"
                  :fill="chartMetric === 'units' ? '#e8481c' : '#0c1118'"
                  :opacity="activeMonthIndex === null || activeMonthIndex === idx ? 1 : 0.45"
                  class="svg-bar-animated"
                />
              </g>
            </template>

            <!-- AREA / LINE MODE -->
            <template v-else>
              <path :d="primaryAreaPath" fill="#0b7d72" fill-opacity="0.12" />
              <path
                :d="secondaryAreaPath"
                :fill="chartMetric === 'units' ? '#e8481c' : '#0c1118'"
                fill-opacity="0.08"
              />
              <path
                :d="primaryLinePath"
                fill="none"
                stroke="#0b7d72"
                stroke-width="2.5"
                stroke-linecap="round"
              />
              <path
                :d="secondaryLinePath"
                fill="none"
                :stroke="chartMetric === 'units' ? '#e8481c' : '#0c1118'"
                stroke-width="2.5"
                stroke-linecap="round"
                stroke-dasharray="5 3"
              />
              <g v-for="(pt, idx) in primarySeriesPoints" :key="`p-${idx}`">
                <circle
                  :cx="pt.x"
                  :cy="pt.y"
                  :r="activeMonthIndex === idx ? 5.5 : 3.2"
                  fill="#ffffff"
                  stroke="#0b7d72"
                  stroke-width="2.2"
                />
                <circle
                  :cx="secondarySeriesPoints[idx]!.x"
                  :cy="secondarySeriesPoints[idx]!.y"
                  :r="activeMonthIndex === idx ? 5.5 : 3.2"
                  fill="#ffffff"
                  :stroke="chartMetric === 'units' ? '#e8481c' : '#0c1118'"
                  stroke-width="2.2"
                />
              </g>
            </template>

            <!-- Interactive Hit Columns & X-Axis Labels (Mouse + Keyboard + Touch) -->
            <g
              v-for="(b, idx) in monthlySeries"
              :key="`hit-${b.month}`"
              class="svg-hit-col"
              tabindex="0"
              role="button"
              :aria-label="`${b.month} ${year}: ${b.incoming} masuk, ${b.outgoing} keluar, perolehan ${formatCurrency(b.acquisitionValue)}`"
              :aria-pressed="pinnedMonth === idx"
              @mouseenter="hoveredMonth = idx"
              @focus="hoveredMonth = idx"
              @click="togglePinMonth(idx)"
              @keydown.enter.prevent="togglePinMonth(idx)"
              @keydown.space.prevent="togglePinMonth(idx)"
            >
              <rect
                :x="PAD_L + (PLOT_W / 12) * idx"
                :y="PAD_T"
                :width="PLOT_W / 12"
                :height="PLOT_H + PAD_B"
                fill="transparent"
              />
              <text
                :x="xSlotCenter(idx)"
                :y="SVG_H - 8"
                text-anchor="middle"
                class="svg-month-label"
                :class="{ active: activeMonthIndex === idx, pinned: pinnedMonth === idx }"
              >
                {{ b.month }}
              </text>
              <circle
                v-if="pinnedMonth === idx"
                :cx="xSlotCenter(idx)"
                :cy="SVG_H - 2"
                r="2.2"
                fill="#0b7d72"
              />
            </g>
          </svg>
        </div>

        <!-- Pinned Month Drill-down Drawer -->
        <div v-if="pinnedBucket" class="chart-drilldown-drawer">
          <div class="chart-drilldown-head">
            <div>
              <strong>Rincian Bulan {{ pinnedBucket.month }} {{ year }}</strong>
              <small>
                {{ pinnedBucket.incoming }} unit masuk ({{ formatCurrency(pinnedBucket.acquisitionValue) }}) ·
                {{ pinnedBucket.outgoing }} unit keluar ·
                Pengadaan PO {{ formatCurrency(pinnedBucket.poValue) }}
              </small>
            </div>
            <button
              type="button"
              class="icon-button"
              aria-label="Tutup rincian bulan"
              @click="pinnedMonth = null"
            >
              <X :size="14" aria-hidden="true" />
            </button>
          </div>
          <div v-if="!pinnedBucket.incomingItems.length && !pinnedBucket.outgoingItems.length" class="chart-drilldown-empty">
            Tidak ada mutasi unit aset pada {{ pinnedBucket.month }} {{ year }}.
          </div>
          <div v-else class="chart-drilldown-chips">
            <button
              v-for="item in pinnedBucket.incomingItems.slice(0, 6)"
              :key="`in-${item.id}`"
              type="button"
              class="drilldown-unit-chip incoming"
              @click="router.push({ name: 'assets', query: { search: item.code } })"
            >
              <span class="asset-code-pill xs">{{ item.code }}</span>
              <span>{{ item.name }}</span>
              <small>{{ formatShortIdr(item.purchase_value || 0) }}</small>
              <ArrowUpRight :size="12" aria-hidden="true" />
            </button>
            <button
              v-for="item in pinnedBucket.outgoingItems.slice(0, 4)"
              :key="`out-${item.id}`"
              type="button"
              class="drilldown-unit-chip outgoing"
              @click="router.push({ name: 'assets-out', query: { search: item.code } })"
            >
              <span class="asset-code-pill xs">{{ item.code }}</span>
              <span>{{ item.name }} ({{ assetStatusLabel(item.status) }})</span>
              <ArrowUpRight :size="12" aria-hidden="true" />
            </button>
          </div>
        </div>
      </article>

      <!-- Interactive Donut & Payment Coverage Panel -->
      <article class="panel stock-summary-panel">
        <div class="panel-header">
          <div>
            <h3>Status &amp; Kesehatan Unit Aset</h3>
            <p>Arahkan atau klik segmen untuk melihat nilai &amp; filter daftar</p>
          </div>
          <Landmark :size="18" aria-hidden="true" />
        </div>

        <div class="asset-donut-wrap" @mouseleave="activeDonutKey = null">
          <div class="asset-donut-box">
            <svg viewBox="0 0 140 140" class="asset-donut-svg" role="img" aria-label="Grafik komposisi status aset">
              <circle cx="70" cy="70" :r="DONUT_R" fill="none" stroke="#e9eff5" stroke-width="18" />
              <circle
                v-for="seg in donutSegments"
                :key="seg.key"
                cx="70"
                cy="70"
                :r="DONUT_R"
                fill="none"
                :stroke="seg.color"
                :stroke-width="activeDonutKey === seg.key ? 22 : 17"
                :opacity="activeDonutKey && activeDonutKey !== seg.key ? 0.32 : 1"
                stroke-linecap="butt"
                :stroke-dasharray="seg.dashArray"
                :stroke-dashoffset="seg.dashOffset"
                transform="rotate(-90 70 70)"
                class="donut-seg-interactive"
                @mouseenter="activeDonutKey = seg.key"
                @click="router.push(seg.route)"
              />
            </svg>
            <div class="asset-donut-center">
              <template v-if="highlightedDonut">
                <strong>{{ formatNumber(highlightedDonut.count) }}</strong>
                <small>{{ highlightedDonut.pct }}% · {{ highlightedDonut.label.split(' ')[0] }}</small>
                <span class="donut-center-val">{{ formatShortIdr(highlightedDonut.value) }}</span>
              </template>
              <template v-else>
                <strong>{{ formatNumber(summary.stats.total) }}</strong>
                <small>Total Unit</small>
                <span class="donut-center-val">{{ formatShortIdr(summary.stats.totalAssetValue || 0) }}</span>
              </template>
            </div>
          </div>

          <div class="asset-donut-legend">
            <button
              v-for="seg in donutSegments"
              :key="seg.key"
              type="button"
              class="asset-legend-row interactive"
              :class="{ active: activeDonutKey === seg.key }"
              @mouseenter="activeDonutKey = seg.key"
              @focus="activeDonutKey = seg.key"
              @mouseleave="activeDonutKey = null"
              @click="router.push(seg.route)"
            >
              <span class="asset-legend-dot" :style="{ background: seg.color }" />
              <span class="asset-legend-name">{{ seg.label }}</span>
              <strong>{{ seg.count }}</strong>
              <small>{{ seg.pct }}%</small>
            </button>
          </div>
        </div>

        <!-- History Pembayaran & Nilai Aset Strip -->
        <button
          type="button"
          class="asset-payment-meter-card"
          @click="router.push({ name: 'assets-payments' })"
        >
          <div class="asset-payment-meter-top">
            <span><Wallet :size="15" aria-hidden="true" /> History Pembayaran Aset</span>
            <strong>{{ activeAssetPct }}% aktif</strong>
          </div>
          <div class="asset-hbar-track" style="height:8px;">
            <span class="asset-hbar-fill active" :style="{ width: `${activeAssetPct}%` }" />
          </div>
          <div class="asset-payment-meter-meta">
            <span>Total Tercatat: <strong>{{ formatCurrency(summary.stats.totalPaidValue || 0) }}</strong></span>
            <span>Nilai Aktif: <strong>{{ formatCurrency(summary.stats.activeAssetValue || 0) }}</strong></span>
          </div>
        </button>
      </article>
    </section>

    <!-- ROW 2: Interactive Category & Location Matrix -->
    <section class="dashboard-bottom-grid">
      <article class="panel attention-panel">
        <div class="panel-header">
          <div>
            <h3>Distribusi Aset per Kategori</h3>
            <p>Klik kategori untuk membuka unit di Daftar Aset</p>
          </div>
          <div class="chart-seg-group" role="group" aria-label="Pilih metrik distribusi">
            <button type="button" class="chart-seg-btn" :class="{ active: distMetric === 'units' }" @click="distMetric = 'units'">
              Unit
            </button>
            <button type="button" class="chart-seg-btn" :class="{ active: distMetric === 'value' }" @click="distMetric = 'value'">
              Nilai Rp
            </button>
          </div>
        </div>

        <div v-if="!summary.stats.byCategory.length" class="empty-state compact">
          Belum ada kategori aset terdaftar.
        </div>
        <div v-else class="asset-hbar-list">
          <button
            v-for="cat in summary.stats.byCategory"
            :key="cat.category_id"
            type="button"
            class="asset-hbar-item"
            :class="{ highlighted: hoveredCatId === cat.category_id }"
            @mouseenter="hoveredCatId = cat.category_id"
            @mouseleave="hoveredCatId = null"
            @click="router.push({ name: 'assets', query: { category: cat.category_id } })"
          >
            <div class="asset-hbar-top">
              <span class="asset-hbar-title">
                <span class="asset-prefix-chip xs">{{ cat.prefix }}</span>
                <strong>{{ cat.name }}</strong>
              </span>
              <span class="asset-hbar-nums">
                <template v-if="distMetric === 'units'">
                  <strong>{{ cat.total }}</strong> unit
                  <small>({{ cat.active }} aktif<template v-if="cat.missing"> · {{ cat.missing }} hilang</template> · {{ cat.exited }} keluar)</small>
                </template>
                <template v-else>
                  <strong>{{ formatCurrency(cat.totalValue || 0) }}</strong>
                  <small>({{ cat.total }} unit)</small>
                </template>
              </span>
            </div>
            <div class="asset-hbar-track">
              <template v-if="distMetric === 'units'">
                <span class="asset-hbar-fill active" :style="{ width: `${(cat.active / categoryMax) * 100}%` }" />
                <span class="asset-hbar-fill missing" :style="{ width: `${((cat.missing || 0) / categoryMax) * 100}%` }" />
                <span class="asset-hbar-fill exited" :style="{ width: `${(cat.exited / categoryMax) * 100}%` }" />
              </template>
              <template v-else>
                <span class="asset-hbar-fill active" :style="{ width: `${(Number(cat.activeValue || 0) / categoryMax) * 100}%` }" />
                <span
                  class="asset-hbar-fill exited"
                  :style="{ width: `${(Math.max(0, Number(cat.totalValue || 0) - Number(cat.activeValue || 0)) / categoryMax) * 100}%` }"
                />
              </template>
            </div>
          </button>
        </div>
      </article>

      <article class="panel attention-panel">
        <div class="panel-header">
          <div>
            <h3>Sebaran Aset per Lokasi</h3>
            <p>Konsentrasi unit &amp; nilai perolehan di tiap lokasi</p>
          </div>
          <RouterLink :to="{ name: 'assets-settings', query: { tab: 'locations' } }">Kelola Lokasi</RouterLink>
        </div>
        <div v-if="!summary.stats.byLocation.length" class="empty-state compact">
          Belum ada aset yang ditempatkan di lokasi.
        </div>
        <div v-else class="asset-hbar-list">
          <button
            v-for="loc in summary.stats.byLocation.slice(0, 6)"
            :key="loc.location"
            type="button"
            class="asset-hbar-item"
            @click="router.push({ name: 'assets', query: { location: loc.location } })"
          >
            <div class="asset-hbar-top">
              <span class="asset-hbar-title">
                <MapPin :size="14" style="color:#0b7d72;" aria-hidden="true" />
                <strong>{{ loc.location }}</strong>
              </span>
              <span class="asset-hbar-nums">
                <template v-if="distMetric === 'units'">
                  <strong>{{ loc.total }}</strong> unit
                  <small>({{ loc.active }} aktif<template v-if="loc.missing"> · {{ loc.missing }} hilang</template>)</small>
                </template>
                <template v-else>
                  <strong>{{ formatCurrency(loc.totalValue || 0) }}</strong>
                  <small>({{ loc.total }} unit)</small>
                </template>
              </span>
            </div>
            <div class="asset-hbar-track">
              <span
                class="asset-hbar-fill location"
                :style="{ width: `${((distMetric === 'units' ? loc.total : Number(loc.totalValue || 0)) / locationMax) * 100}%` }"
              />
            </div>
          </button>
        </div>
      </article>
    </section>
  </div>
</template>
