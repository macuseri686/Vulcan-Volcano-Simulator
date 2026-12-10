<script setup lang="ts">
import { computed, useId } from 'vue'
const props = defineProps<{ label: string; value: number; max: number; unit: string; twitch?: boolean }>()
const id = useId()
const reading = computed(() => Number.isFinite(props.value) ? props.value : 0)
const angle = computed(() => -120 + (props.max > 0 ? Math.min(1, Math.max(0, reading.value / props.max)) : 0) * 240)
const ticks = Array.from({ length: 25 }, (_, i) => ({ angle: -120 + i * 10, major: i % 6 === 0 }))
const labels = computed(() => Array.from({ length: 5 }, (_, i) => {
  const a = (-120 + i * 60) * Math.PI / 180
  const radius = props.max > 1000 ? 26 : 29
  return { value: Math.round(props.max * i / 4), x: 72 + Math.sin(a) * radius, y: 66 - Math.cos(a) * radius + 3 }
}))
</script>

<template>
  <div class="instrument-gauge">
    <svg viewBox="0 0 144 144" role="img" :aria-label="`${label}: ${Math.round(reading)} ${unit}`">
      <defs>
        <linearGradient :id="`${id}-rim`" x1="0" y1="0" x2=".8" y2="1">
          <stop stop-color="#7f786a" /><stop offset=".22" stop-color="#b8b09f" /><stop offset=".5" stop-color="#d3cfc5" /><stop offset=".76" stop-color="#918b7e" /><stop offset="1" stop-color="#6f695e" />
        </linearGradient>
        <radialGradient :id="`${id}-face`" cx=".4" cy=".3"><stop stop-color="#fff7df" /><stop offset="1" stop-color="#e5d8b6" /></radialGradient>
      </defs>
      <path d="M64 122v22h16v-22" :fill="`url(#${id}-rim)`" stroke="#30251a" stroke-width="2" />
      <path d="M61 136h22v7H61Z" fill="#a2824b" stroke="#352819" />
      <circle cx="72" cy="66" r="63" fill="#15110c" stroke="#100d08" stroke-width="3" />
      <circle cx="72" cy="65" r="60" :fill="`url(#${id}-rim)`" />
      <circle cx="72" cy="66" r="52" :fill="`url(#${id}-face)`" stroke="#342818" stroke-width="2" />
      <circle cx="72" cy="66" r="49" fill="none" stroke="#a18c65" stroke-width=".6" />
      <g stroke="#352d20">
        <line v-for="(tick, i) in ticks" :key="i" x1="72" y1="19" x2="72" :y2="tick.major ? 27 : 23" :stroke-width="tick.major ? 1.8 : 1" :transform="`rotate(${tick.angle} 72 66)`" />
      </g>
      <text v-for="tick in labels" :key="tick.value" :x="tick.x" :y="tick.y" text-anchor="middle" fill="#352d20" font-size="10.5" font-weight="600" font-family="Georgia, serif">{{ tick.value }}</text>
      <text x="72" y="99" text-anchor="middle" fill="#493a25" font-size="10.5" font-weight="600" letter-spacing=".4" font-family="Georgia, serif">{{ label.toUpperCase() }}</text>
      <text x="72" y="111" text-anchor="middle" fill="#675234" font-size="9" font-family="Georgia, serif">{{ unit }}</text>
      <!-- CSS rotate keeps the calibrated 240° sweep instead of interpolating
           decomposed matrices along the wrong, shorter route around the dial. -->
      <g class="instrument-needle" :transform="`rotate(${angle} 72 66)`" :style="{ transform: `rotate(${angle}deg)` }">
        <g class="instrument-needle-twitch" :class="{ 'is-twitching': twitch }">
        <path d="m72 24-2.3 42 2.3 10 2.3-10Z" fill="#963222" stroke="#672319" stroke-width=".5" />
        <path d="M72 27v35" stroke="#efb184" stroke-width=".8" />
        </g>
      </g>
      <circle cx="72" cy="66" r="5" fill="#43301c" stroke="#c39b58" stroke-width="1.8" />
      <path d="M29 43a47 47 0 0 1 60-21" fill="none" stroke="#fff" stroke-opacity=".45" stroke-width="2.5" stroke-linecap="round" />
      <g fill="#68502c" stroke="#d9bd82" stroke-width=".7">
        <circle cx="31" cy="23" r="2.5" /><circle cx="113" cy="107" r="2.5" />
      </g>
    </svg>
  </div>
</template>
