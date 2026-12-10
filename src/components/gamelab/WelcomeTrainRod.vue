<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
const props = defineProps<{ prefix: string; running: boolean }>()
const reducedMotion = ref(false)
let media: MediaQueryList | undefined
const sync = () => { reducedMotion.value = media?.matches ?? false }
onMounted(() => { media = window.matchMedia('(prefers-reduced-motion: reduce)'); sync(); media.addEventListener('change', sync) })
onBeforeUnmount(() => media?.removeEventListener('change', sync))
const animate = computed(() => props.running && !reducedMotion.value)
const times = '0;.125;.25;.375;.5;.625;.75;.875;1'
const crankX = '92;116.75;127;116.75;92;67.25;57;67.25;92'
const crankY = '75;85.25;110;134.75;145;134.75;110;85.25;75'
const sliderX = '310;334.8;343.3;328.4;300.8;278.9;273.3;285.3;310'
</script>
<template>
  <g class="welcome-train-mechanism">
    <g class="train-rod-assembly" :filter="`url(#${prefix}-metal-shadow)`">
      <g class="train-track-mounts">
        <path class="train-track-bracket-shadow" d="M274 82V116M344 82V116" />
        <path class="train-track-bracket" d="M274 82V116M344 82V116" />
        <g v-for="x in [261, 331]" :key="x" class="train-track-anchor">
          <rect :x="x" y="98" width="26" height="27" rx="3" />
          <circle :cx="x + 7" cy="105" r="2.3" /><circle :cx="x + 19" cy="105" r="2.3" />
        </g>
      </g>
      <path class="train-rod-guide-shadow" d="M266 82H352" /><path class="train-rod-guide" d="M266 82H352" /><path class="train-rod-guide-shine" d="M266 82H352" />
      <rect class="train-rod-slider" x="296" y="69" width="28" height="26" rx="5">
        <animate v-if="animate" attributeName="x" dur="6s" repeatCount="indefinite" values="296;320.8;329.3;314.4;286.8;264.9;259.3;271.3;296" :keyTimes="times" />
      </rect>
      <line v-for="part in ['shadow', 'body', 'shine']" :key="part" :class="`train-rod-${part}`" x1="92" y1="75" x2="310" y2="82">
        <template v-if="animate">
          <animate attributeName="x1" dur="6s" repeatCount="indefinite" :values="crankX" :keyTimes="times" />
          <animate attributeName="y1" dur="6s" repeatCount="indefinite" :values="crankY" :keyTimes="times" />
          <animate attributeName="x2" dur="6s" repeatCount="indefinite" :values="sliderX" :keyTimes="times" />
        </template>
      </line>
      <circle class="train-rod-slider-pin" cx="310" cy="82" r="6">
        <animate v-if="animate" attributeName="cx" dur="6s" repeatCount="indefinite" :values="sliderX" :keyTimes="times" />
      </circle>
    </g>
    <circle class="train-rod-pin" cx="92" cy="75" r="8" :filter="`url(#${prefix}-metal-shadow)`">
      <template v-if="animate">
        <animate attributeName="cx" dur="6s" repeatCount="indefinite" :values="crankX" :keyTimes="times" />
        <animate attributeName="cy" dur="6s" repeatCount="indefinite" :values="crankY" :keyTimes="times" />
      </template>
    </circle>
  </g>
</template>
