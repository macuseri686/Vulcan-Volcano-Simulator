<script setup lang="ts">
import { computed } from 'vue'

const props = defineProps<{
  label: string
  value: number
  min?: number
  max: number
  unit: string
  decimals?: number
  accent?: string
  sub?: string
}>()

const min = computed(() => props.min ?? 0)
const frac = computed(() =>
  Math.max(0, Math.min(1, (props.value - min.value) / (props.max - min.value || 1))),
)
const angle = computed(() => -120 + frac.value * 240)
const decimals = computed(() => props.decimals ?? 0)
const display = computed(() =>
  props.value.toLocaleString('en-GB', {
    minimumFractionDigits: decimals.value,
    maximumFractionDigits: decimals.value,
  }),
)
const accent = computed(() => props.accent || '#e0a45c')

function pt(deg: number, r: number) {
  const rad = (deg * Math.PI) / 180
  return [60 + Math.sin(rad) * r, 64 - Math.cos(rad) * r] as const
}
const arc = computed(() => {
  const [x0, y0] = pt(-120, 42)
  const [x1, y1] = pt(120, 42)
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A 42 42 0 1 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
})
const activeArc = computed(() => {
  const a = angle.value
  const [x0, y0] = pt(-120, 42)
  const [x1, y1] = pt(a, 42)
  const large = a + 120 > 180 ? 1 : 0
  return `M ${x0.toFixed(2)} ${y0.toFixed(2)} A 42 42 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`
})
</script>

<template>
  <div class="gauge">
    <div class="gauge-bezel">
      <svg viewBox="0 0 120 92" class="gauge-svg">
        <path :d="arc" class="gauge-arc" />
        <path :d="activeArc" class="gauge-active" :style="{ stroke: accent }" />
        <g v-for="n in 13" :key="n">
          <line
            :x1="60"
            :y1="16"
            :x2="60"
            :y2="n % 3 === 1 ? 9 : 12"
            :class="['gauge-tick', { major: n % 3 === 1 }]"
            :transform="`rotate(${-120 + (n - 1) * 20} 60 64)`"
          />
        </g>
        <g :transform="`rotate(${angle} 60 64)`" class="needle-group">
          <line x1="60" y1="64" x2="60" y2="26" class="gauge-needle" />
          <circle cx="60" cy="64" r="3.4" class="gauge-hub" />
        </g>
        <text x="60" y="45" class="gauge-value">{{ display }}</text>
      </svg>
      <span class="gauge-glass"></span>
    </div>
    <div class="gauge-label">
      <span>{{ label }}</span>
      <em>{{ unit }}</em>
    </div>
  </div>
</template>
