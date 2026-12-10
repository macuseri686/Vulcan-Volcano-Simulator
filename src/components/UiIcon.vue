<script setup lang="ts">
defineProps<{ name: string }>()
const paths: Record<string, string> = {
  mountain: 'M3 19 9 7l4 7 3-5 5 10H3Zm4-8 2 3 2-3',
  panel: 'M4 4h16v16H4V4Zm6 0v16',
  settings: 'M4 7h9m4 0h3M4 17h3m4 0h9M13 4v6M7 14v6',
  volume: 'M11 5 6 9H3v6h3l5 4V5Zm4 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14',
  muted: 'M11 5 6 9H3v6h3l5 4V5Zm5 4 5 6m0-6-5 6',
  help: 'M9.5 9a2.5 2.5 0 1 1 4.1 1.9c-1.1.7-1.6 1.1-1.6 2.6M12 17h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  close: 'm6 6 12 12M6 18 18 6',
  play: 'm9 5 11 7-11 7V5Z',
  reset: 'M3 10a9 9 0 1 1 2 8M3 4v6h6',
  chevron: 'm9 5 7 7-7 7',
  check: 'm5 12 4 4L19 6',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
}
</script>

<template>
  <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="paths[name] || paths.settings" />
  </svg>
</template>
