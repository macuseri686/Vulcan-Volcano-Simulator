<script setup lang="ts">
defineProps<{ prefix: string }>()
</script>
<template>
  <!-- Original stack, puffs and spark locations, without the dialog's offset. -->
  <g class="welcome-exhaust">
    <g class="smoke-stack" :filter="`url(#${prefix}-metal-shadow)`">
      <path d="M850 154h32l-4-19h-24z" :fill="`url(#${prefix}-pipe)`" stroke="#171a17" stroke-width="3" />
      <path d="M847 136h38v10h-38z" :fill="`url(#${prefix}-steel)`" stroke="#171a17" stroke-width="3" />
    </g>
    <g class="black-smoke">
      <ellipse class="smoke-core" cx="866" cy="127" rx="15" ry="12" />
      <circle v-for="(p, i) in [[864,123,18],[878,105,25],[858,82,30],[886,62,35],[870,110,22],[858,98,24]]" :key="i"
        class="smoke-puff" :style="{ animationDelay: `${i * -.8}s` }" :cx="p[0]" :cy="p[1]" :r="p[2]" />
    </g>
    <g class="stack-sparks">
      <circle v-for="(p, i) in [[861,128,2.2,-29,-46],[866,126,1.7,20,-40],[871,129,2.5,35,-29],[858,130,1.5,-38,-25],[874,127,1.8,12,-53],[868,130,1.4,-14,-56]]" :key="i"
        class="stack-spark" :cx="p[0]" :cy="p[1]" :r="p[2]" :style="{ '--spark-x': `${p[3]}px`, '--spark-y': `${p[4]}px`, animationDelay: `${i * -.32}s` }" />
    </g>
  </g>
</template>
