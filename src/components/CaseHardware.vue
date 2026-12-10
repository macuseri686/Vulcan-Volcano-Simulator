<script setup lang="ts">
import { useId } from 'vue'
const id = useId()
const corners = ['nw', 'ne', 'se', 'sw']
</script>

<template>
  <div class="case-hardware" aria-hidden="true">
    <svg v-for="corner in corners" :key="corner" class="case-corner" :class="`corner-${corner}`" viewBox="0 0 36 36" focusable="false">
      <defs v-if="corner === 'nw'">
        <linearGradient :id="`${id}-brass`" x1="0" y1="0" x2="1" y2="1">
          <stop stop-color="#f2d398" /><stop offset=".25" stop-color="#ba8c43" />
          <stop offset=".5" stop-color="#66502d" /><stop offset=".72" stop-color="#d1ac63" /><stop offset="1" stop-color="#50351e" />
        </linearGradient>
        <radialGradient :id="`${id}-screw`" cx=".3" cy=".25">
          <stop stop-color="#f7dfaf" /><stop offset=".6" stop-color="#a18551" /><stop offset="1" stop-color="#4b3820" />
        </radialGradient>
      </defs>
      <path d="M1 1h34v6H14q-7 0-7 7v21H1Z" :fill="`url(#${id}-brass)`" stroke="#251a0d" />
      <path d="M3 34V13Q3 3 13 3h21" fill="none" stroke="#f5d799" stroke-opacity=".45" />
      <circle cx="10" cy="10" r="5.5" fill="#251b12" />
      <circle cx="10" cy="9.5" r="4.4" :fill="`url(#${id}-screw)`" stroke="#d7b67a" stroke-width=".6" />
      <path d="m7 7 6 5" stroke="#3a2c19" stroke-width="1.4" />
      <path d="m7 6.6 6 5" stroke="#ffebbc" stroke-width=".45" />
    </svg>
  </div>
</template>
