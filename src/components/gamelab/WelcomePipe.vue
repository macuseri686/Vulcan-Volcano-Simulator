<script setup lang="ts">
defineProps<{ path: string }>()
</script>
<template>
  <g class="welcome-pipe-run">
    <path class="pipe-shadow" :d="path" /><path class="pipe-body" :d="path" /><path class="pipe-shine" :d="path" />
  </g>
</template>
