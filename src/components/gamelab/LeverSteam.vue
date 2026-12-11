<script setup lang="ts">
import { computed, useId } from 'vue'
import { mulberry32 } from '../../lib/noise'

const props = defineProps<{ burst: number; left: number; right: number; caseTop: number }>()
const id = useId()
const vents = computed(() => [
  // The fixed end of the piston guide, in the same source-art transform as
  // WelcomeTrainRod: translate(left, caseTop) scale(.72) translate(-92,-110).
  { name: 'piston', x: props.left + (352 - 92) * .72, y: props.caseTop + (82 - 110) * .72, drift: -8, count: 14 },
  { name: 'pipe', x: props.right + 7, y: 262, drift: 48, count: 12 },
].map((vent, index) => {
  const random = mulberry32(props.burst * 7919 + index * 1337 + 451)
  return {
    ...vent,
    puffs: Array.from({ length: vent.count }, (_, i) => {
      const dx = vent.drift + (random() - .5) * 48
      const dy = -75 - random() * 60
      const radius = 11 + random() * 6
      return {
        delay: `${i * .075 + random() * .045}s`,
        duration: `${1.95 + random() * .45}s`,
        dx: `${dx}px`, dy: `${dy}px`,
        midX: `${dx * .5 + (random() - .5) * 24}px`, midY: `${dy * .32}px`,
        angle: `${(random() - .5) * 32}deg`,
        endAngle: `${(random() - .5) * 55}deg`,
        scaleX: 2 + random() * .7, scaleY: 1.9 + random() * .7,
        opacity: .6 + random() * .25,
        lobes: Array.from({ length: 4 }, (_, j) => ({
          x: j ? (random() - .5) * radius * 1.3 : 0,
          y: j ? (random() - .5) * radius : 0,
          rx: radius * (.6 + random() * .45), ry: radius * (.55 + random() * .4),
        })),
      }
    }),
  }
}))
</script>

<template>
  <g v-if="burst" :key="burst" class="lever-steam" aria-hidden="true" pointer-events="none">
    <defs>
      <radialGradient :id="`${id}-vapor`">
        <stop stop-color="#f2ffff" stop-opacity=".8" />
        <stop offset=".45" stop-color="#d9e9e5" stop-opacity=".48" />
        <stop offset="1" stop-color="#c4d8d4" stop-opacity="0" />
      </radialGradient>
    </defs>
    <g v-for="vent in vents" :key="vent.name" :class="`lever-steam__${vent.name}`" :transform="`translate(${vent.x} ${vent.y})`">
      <g v-for="(puff, i) in vent.puffs" :key="i" class="lever-steam__puff"
        :style="{
          '--steam-delay': puff.delay, '--steam-duration': puff.duration,
          '--steam-x': puff.dx, '--steam-y': puff.dy,
          '--steam-mid-x': puff.midX, '--steam-mid-y': puff.midY,
          '--steam-angle': puff.angle, '--steam-end-angle': puff.endAngle,
          '--steam-scale-x': puff.scaleX, '--steam-scale-y': puff.scaleY,
          '--steam-opacity': puff.opacity,
        }"
        :fill="`url(#${id}-vapor)`">
        <ellipse v-for="(lobe, j) in puff.lobes" :key="j" :cx="lobe.x" :cy="lobe.y" :rx="lobe.rx" :ry="lobe.ry" />
      </g>
    </g>
  </g>
</template>

<style scoped>
.lever-steam { pointer-events: none; }
.lever-steam__puff {
  opacity: 0;
  transform-box: fill-box;
  transform-origin: center;
  animation: lever-steam-release var(--steam-duration) cubic-bezier(.15,.5,.4,1) var(--steam-delay) both;
}
@keyframes lever-steam-release {
  0% { opacity: 0; transform: translate(0, 0) scale(.25) rotate(var(--steam-angle)); }
  9% { opacity: var(--steam-opacity); }
  42% { opacity: calc(var(--steam-opacity) * .65); transform: translate(var(--steam-mid-x), var(--steam-mid-y)) scale(1.2) rotate(var(--steam-angle)); }
  100% { opacity: 0; transform: translate(var(--steam-x), var(--steam-y)) scale(var(--steam-scale-x), var(--steam-scale-y)) rotate(var(--steam-end-angle)); }
}
@media (prefers-reduced-motion: reduce) {
  .lever-steam__puff { animation-name: lever-steam-fade; }
  @keyframes lever-steam-fade {
    0%, 100% { opacity: 0; }
    15%, 40% { opacity: .35; }
  }
}
</style>
