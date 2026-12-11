<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import WelcomeSvgDefs from './gamelab/WelcomeSvgDefs.vue'
import WelcomeGearCluster from './gamelab/WelcomeGearCluster.vue'
import WelcomePipe from './gamelab/WelcomePipe.vue'
import WelcomeSmokeStack from './gamelab/WelcomeSmokeStack.vue'
import WelcomeTrainRod from './gamelab/WelcomeTrainRod.vue'
import LeverSteam from './gamelab/LeverSteam.vue'

const props = defineProps<{ variant: 'rail' | 'deck'; running?: boolean; steamBurst?: number }>()
const id = useId()
const mount = ref<HTMLElement | null>(null)
const size = ref({ width: props.variant === 'rail' ? 330 : 760, height: 760, scale: 1 })
let observer: ResizeObserver | undefined
function syncTimeline() {
  const svg = mount.value?.querySelector('svg')
  if (!svg) return
  svg.setCurrentTime(0)
  if (props.running) svg.unpauseAnimations()
  else svg.pauseAnimations()
}
onMounted(() => {
  const parent = mount.value?.parentElement
  if (!parent) return
  const measure = () => {
    const scale = props.variant === 'deck' ? Math.min(1, Math.max(.5, parent.clientWidth / 560)) : 1
    if (props.variant === 'deck') parent.style.setProperty('--hardware-scale', String(scale))
    size.value = { width: parent.clientWidth, height: parent.clientHeight, scale }
  }
  measure()
  observer = new ResizeObserver(measure)
  observer.observe(parent)
  syncTimeline()
})
watch(() => props.running, syncTimeline, { flush: 'post' })
onBeforeUnmount(() => observer?.disconnect())
const w = computed(() => size.value.width)
const h = computed(() => size.value.height)
const k = computed(() => size.value.scale)
const left = computed(() => -18 / k.value)
const right = computed(() => (w.value + 18) / k.value)
const caseTop = computed(() => 220 - 10 / k.value)
// Extend the barrels, not the fittings: elbows retain the source artwork's
// round proportions at every inspector height.
const railPipes = computed(() => [
  { top: h.value * .12 / .62, bottom: h.value * .46 / .62, x: -36 },
  { top: h.value * .60 / .62, bottom: h.value * .92 / .62, x: -52 },
])
const materials = computed(() => ({
  '--gl-pipe': `url(#${id}-pipe)`,
  '--gl-steel': `url(#${id}-steel)`,
  '--gl-hub': `url(#${id}-hub)`,
  '--gl-smoke': `url(#${id}-smoke)`,
}))
</script>

<template>
  <div ref="mount" class="workshop-trim gamelab-art" :class="[variant === 'rail' ? 'workshop-rail' : 'workshop-deck', { running }]" :style="materials" aria-hidden="true">
    <svg v-if="variant === 'rail'" class="inspector-plumbing" :viewBox="`-56 -40 ${w + 144} ${h + 80}`" focusable="false">
      <WelcomeSvgDefs :prefix="id" />
      <defs>
        <!-- The dialog hides the inboard parts in the source artwork too.
             Keep them behind the inspector, never over its controls. -->
        <clipPath :id="`${id}-outside`">
          <rect x="-200" y="-200" width="200" :height="h + 400" />
          <rect :x="w" y="-200" width="240" :height="h + 400" />
        </clipPath>
      </defs>
      <g :clip-path="`url(#${id}-outside)`">
        <g class="welcome-left-pipes" transform="scale(.62)" :filter="`url(#${id}-metal-shadow)`">
          <g v-for="(pipe, i) in railPipes" :key="i" class="inspector-pipe-loop">
            <WelcomePipe :path="`M8 ${pipe.top}H${pipe.x + 22}Q${pipe.x} ${pipe.top} ${pipe.x} ${pipe.top + 22}V${pipe.bottom - 22}Q${pipe.x} ${pipe.bottom} ${pipe.x + 22} ${pipe.bottom}H8`" />
            <g class="pipe-collars"><rect :x="pipe.x - 14" :y="(pipe.top + pipe.bottom) / 2 - 6" width="28" height="13" rx="3" /></g>
            <g class="pipe-anchors">
              <g v-for="y in [pipe.top, pipe.bottom]" :key="y" class="pipe-anchor">
                <rect x="-19" :y="y - 17" width="29" height="34" rx="3" />
                <circle cx="-11" :cy="y - 9" r="2.5" /><circle cx="-11" :cy="y + 9" r="2.5" />
              </g>
            </g>
          </g>
        </g>
        <g class="inspector-welcome-stack" :transform="`translate(${w - 804 * .62} ${178 - 316 * .62}) scale(.62)`">
          <g :filter="`url(#${id}-metal-shadow)`">
            <WelcomePipe path="M804 366H838Q866 366 866 338V151" />
            <g class="pipe-collars"><rect x="852" y="270" width="28" height="13" rx="3" /><rect x="852" y="151" width="28" height="13" rx="3" /></g>
            <g class="pipe-anchors"><g class="pipe-anchor smokestack-anchor"><rect x="794" y="349" width="29" height="34" rx="3" /><circle cx="815" cy="357" r="2.5" /><circle cx="815" cy="375" r="2.5" /></g></g>
          </g>
          <WelcomeSmokeStack :prefix="id" />
        </g>
        <g class="inspector-welcome-gears" :transform="`translate(${w + 12} ${h * .5}) scale(1) translate(-848 -418)`">
          <WelcomeGearCluster :prefix="id" layout="right" />
        </g>
      </g>
    </svg>
    <svg v-else class="gauge-plumbing" :viewBox="`-90 0 ${w / k + 180} 280`"
      :style="{ left: `${-90 * k}px`, width: `${w + 180 * k}px`, height: `${280 * k}px` }" focusable="false">
      <WelcomeSvgDefs :prefix="id" />
      <defs>
        <clipPath :id="`${id}-above-case`">
          <rect x="-1000" y="-1000" :width="w / k + 2000" :height="caseTop + 1000" />
          <rect x="-1000" :y="caseTop" :width="1000 + left" height="600" />
        </clipPath>
      </defs>
      <g class="gauge-supports">
        <g v-for="x in [292, 452]" :key="x">
          <path class="gauge-support-shadow" :d="`M${x - 43} 163V${caseTop}M${x + 43} 163V${caseTop}M${x - 43} ${caseTop - 11}H${x + 43}`" />
          <path class="gauge-support-steel" :d="`M${x - 43} 163V${caseTop}M${x + 43} 163V${caseTop}M${x - 43} ${caseTop - 11}H${x + 43}`" />
          <g v-for="leg in [x - 43, x + 43]" :key="leg" class="pipe-anchor gauge-support-foot">
            <rect :x="leg - 14" :y="caseTop - 6" width="28" height="9" rx="2" />
            <circle :cx="leg - 8" :cy="caseTop - 2" r="1.8" /><circle :cx="leg + 8" :cy="caseTop - 2" r="1.8" />
          </g>
        </g>
      </g>
      <g class="gauge-pipes" :filter="`url(#${id}-metal-shadow)`">
        <WelcomePipe class="pressure-feed-pipe" :path="`M292 187V${caseTop}`" />
        <WelcomePipe class="magma-feed-pipe" :style="{ '--pipe-scale': .62 / k }" :path="`M452 175V${caseTop - 30}Q452 ${caseTop - 24} 470 ${caseTop - 24}H${right + 18}Q${right + 38} ${caseTop - 24} ${right + 38} 220V244Q${right + 38} 262 ${right + 20} 262H${right}`" />
        <g class="pipe-collars">
          <rect v-for="x in [292, 452]" :key="x" :x="x - 14" y="188" width="28" height="13" rx="3" />
        </g>
        <g class="pipe-anchors">
          <g v-for="x in [right]" :key="x" class="pipe-anchor magma-side-anchor">
            <rect :x="x - 5" y="247" width="10" height="30" rx="2" />
            <circle :cx="x" cy="253" r="1.8" /><circle :cx="x" cy="271" r="1.8" />
          </g>
        </g>
      </g>
      <g class="footer-welcome-engine">
        <!-- Both gears and moving rod sit behind the opaque case. Only the
             fixed mounting shoes straddle its top edge in the front layer. -->
        <g class="engine-rear-layer" :clip-path="`url(#${id}-above-case)`">
          <g :transform="`translate(${left} ${caseTop}) scale(.72) translate(-92 -110)`">
            <WelcomeGearCluster :prefix="id" layout="top" />
            <WelcomeTrainRod :prefix="id" :running="!!running" />
          </g>
        </g>
        <g class="engine-mounting-shoes pipe-anchors" :transform="`translate(${left} ${caseTop}) scale(.72) translate(-92 -110)`">
          <g v-for="x in [261, 331]" :key="x" class="pipe-anchor">
            <rect :x="x" y="103" width="26" height="10" rx="2" />
            <circle :cx="x + 6" cy="108" r="2" /><circle :cx="x + 20" cy="108" r="2" />
          </g>
        </g>
      </g>
      <LeverSteam :burst="steamBurst ?? 0" :left="left" :right="right" :case-top="caseTop" />
    </svg>
  </div>
</template>
