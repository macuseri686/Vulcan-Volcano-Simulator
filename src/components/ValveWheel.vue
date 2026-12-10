<script setup lang="ts">
import { useId } from 'vue'
defineProps<{ running?: boolean }>()
const id = useId()
</script>
<template>
  <svg class="valve-wheel" :class="{ running }" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient :id="id" x1="0" y1="0" x2="1" y2="1">
        <stop stop-color="#fff0bd" /><stop offset=".4" stop-color="#c69b4d" /><stop offset="1" stop-color="#65401d" />
      </linearGradient>
    </defs>
    <circle cx="16" cy="17" r="13" fill="#20180f" stroke="#090806" stroke-width="2" />
    <g :stroke="`url(#${id})`" fill="none" stroke-width="3">
      <circle cx="16" cy="15" r="10.5" />
      <path d="M16 5v20M6 15h20m-17-7 14 14m0-14L9 22" stroke-width="2" />
    </g>
    <circle cx="16" cy="15" r="4" :fill="`url(#${id})`" stroke="#3e2d15" />
    <path d="M14 15h4" stroke="#3a2a15" />
    <path d="M8 10a9 9 0 0 1 12-3" fill="none" stroke="#fff1ce" stroke-opacity=".5" stroke-linecap="round" />
  </svg>
</template>
