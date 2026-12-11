<script setup lang="ts">
import { computed } from 'vue'

// Adapted from Gamelab's UiLcdDisplay and its machined phosphor-screen bezel.
// Uses this station's local mono font; no external icons or font dependency.
const props = defineProps<{
  value: string | number
  label?: string
  ariaLabel?: string
  detailTitle?: string
}>()
const displayText = computed(() => [props.value, props.label].filter(v => v !== undefined && v !== '').join('. '))
</script>

<template>
  <output class="ui-lcd-display" :aria-label="ariaLabel || displayText" aria-live="polite" aria-atomic="true">
    <span class="ui-lcd-display__screen">
      <strong class="ui-lcd-display__value">{{ value }}</strong>
      <span v-if="label" class="ui-lcd-display__label" :title="detailTitle">{{ label }}</span>
    </span>
  </output>
</template>

<style scoped>
.ui-lcd-display {
  display: block;
  box-sizing: border-box;
  min-width: 0;
  padding: 5px;
  border: 1px solid #171811;
  border-top-color: #100e09;
  border-bottom-color: #9b80554d;
  border-radius: 5px;
  background: linear-gradient(180deg, #151713, #30312a);
  box-shadow:
    inset 0 3px 5px #000d,
    inset 2px 0 4px #0009,
    inset -1px -1px #b6a07924,
    0 1px #d4be8b38;
}

.ui-lcd-display__screen {
  position: relative;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 7px;
  min-height: 62px;
  padding: 10px 14px;
  overflow: hidden;
  box-sizing: border-box;
  border: 1px solid #101512;
  border-radius: 3px;
  color: #45f3c4;
  background-color: #0b1915;
  background-image:
    repeating-linear-gradient(0deg, #64ffd309 0 1px, transparent 1px 4px),
    linear-gradient(90deg, #45f3c406, transparent 40%, #45f3c406);
  box-shadow: inset 0 5px 9px #000e, inset 2px 0 5px #0008, inset 0 -1px #65aa9624;
  font-family: var(--f-mono, monospace);
  text-shadow: 0 1px 1px #000, 0 0 5px #45f3c4a3;
}

.ui-lcd-display__screen::after {
  content: '';
  position: absolute;
  inset: 0;
  pointer-events: none;
  border-radius: inherit;
  background: linear-gradient(125deg, #d9fff409, transparent 45%);
  box-shadow: inset 0 0 12px #0005;
}

.ui-lcd-display__value {
  display: block;
  position: relative;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
  letter-spacing: 0.035em;
  text-transform: uppercase;
  overflow-wrap: anywhere;
}

.ui-lcd-display__label {
  display: block;
  color: #8bdec6c7;
  font-size: 10px;
  font-weight: 500;
  line-height: 1.45;
  letter-spacing: 0.025em;
  overflow-wrap: anywhere;
  text-shadow: 0 0 4px #45f3c44d;
}

@media (max-width: 600px) {
  .ui-lcd-display__screen { min-height: 58px; padding: 9px 11px; gap: 5px; }
  .ui-lcd-display__value { font-size: 13px; }
  .ui-lcd-display__label { font-size: 9px; }
}
</style>
