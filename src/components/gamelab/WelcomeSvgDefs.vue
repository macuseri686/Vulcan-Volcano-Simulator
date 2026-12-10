<script setup lang="ts">
defineProps<{ prefix: string }>()
</script>
<template>
  <!-- Copied from Gamelab WelcomeDialog.vue; IDs are instance-scoped here. -->
  <defs>
    <linearGradient :id="`${prefix}-steel`" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#7f786a" /><stop offset=".22" stop-color="#b8b09f" />
      <stop offset=".5" stop-color="#d3cfc5" /><stop offset=".76" stop-color="#918b7e" /><stop offset="1" stop-color="#6f695e" />
    </linearGradient>
    <linearGradient :id="`${prefix}-pipe`" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#3a1b0d" /><stop offset=".22" stop-color="#7b3f1f" />
      <stop offset=".48" stop-color="#d08a45" /><stop offset=".7" stop-color="#8d4d26" /><stop offset="1" stop-color="#31170b" />
    </linearGradient>
    <radialGradient :id="`${prefix}-hub`"><stop offset="0" stop-color="#777a73" /><stop offset=".55" stop-color="#30332f" /><stop offset="1" stop-color="#161916" /></radialGradient>
    <radialGradient :id="`${prefix}-smoke`"><stop offset="0" stop-color="#020302" stop-opacity=".96" /><stop offset=".58" stop-color="#050605" stop-opacity=".78" /><stop offset="1" stop-color="#080908" stop-opacity="0" /></radialGradient>
    <filter :id="`${prefix}-metal-shadow`" x="-35%" y="-35%" width="170%" height="170%">
      <feDropShadow dx="0" dy="4" stdDeviation="3" flood-color="#000" flood-opacity=".72" />
    </filter>
    <symbol :id="`${prefix}-gear-large`" viewBox="-54 -54 108 108" overflow="visible">
      <g :fill="`url(#${prefix}-steel)`" stroke="#171a17" stroke-linejoin="round" stroke-width="2">
        <path v-for="i in 16" :key="i" d="M-7-38-2.8-48Q0-54 2.8-48L7-38Z" :transform="`rotate(${(i - 1) * 22.5})`" />
        <circle r="40" />
      </g>
      <circle r="33" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="2" />
      <circle r="22" fill="#222622" stroke="#111411" stroke-width="3" />
      <path d="M-25-27 23-16M-30-7 28 9M-21 19 18 29" stroke="#b2b3aa" stroke-opacity=".16" stroke-width="2" />
      <circle r="10" :fill="`url(#${prefix}-hub)`" stroke="#101310" stroke-width="3" /><circle r="3" fill="#0a0c0a" />
    </symbol>
    <symbol :id="`${prefix}-gear-medium`" viewBox="-41 -41 82 82" overflow="visible">
      <g :fill="`url(#${prefix}-steel)`" stroke="#171a17" stroke-linejoin="round" stroke-width="2">
        <path v-for="i in 12" :key="i" d="M-6-28-2.4-36Q0-41 2.4-36L6-28Z" :transform="`rotate(${(i - 1) * 30})`" />
        <circle r="30" />
      </g>
      <circle r="24" fill="none" stroke="rgba(255,255,255,.2)" stroke-width="2" />
      <circle r="16" fill="#222622" stroke="#111411" stroke-width="3" />
      <path d="M-18-19 17-11M-21-4 20 7M-15 13 13 20" stroke="#b2b3aa" stroke-opacity=".16" stroke-width="1.6" />
      <circle r="8" :fill="`url(#${prefix}-hub)`" stroke="#101310" stroke-width="2.5" /><circle r="2.5" fill="#0a0c0a" />
    </symbol>
    <symbol :id="`${prefix}-gear-small`" viewBox="-34 -34 68 68" overflow="visible">
      <g :fill="`url(#${prefix}-steel)`" stroke="#171a17" stroke-linejoin="round" stroke-width="1.8">
        <path v-for="i in 10" :key="i" d="M-5-23-2-30Q0-34 2-30L5-23Z" :transform="`rotate(${(i - 1) * 36})`" />
        <circle r="25" />
      </g>
      <circle r="20" fill="none" stroke="rgba(255,255,255,.2)" stroke-width="1.6" />
      <circle r="13" fill="#222622" stroke="#111411" stroke-width="2.5" />
      <path d="M-15-15 14-9M-17-3 16 5M-12 10 11 16" stroke="#b2b3aa" stroke-opacity=".16" stroke-width="1.4" />
      <circle r="6.5" :fill="`url(#${prefix}-hub)`" stroke="#101310" stroke-width="2" /><circle r="2" fill="#0a0c0a" />
    </symbol>
  </defs>
</template>
