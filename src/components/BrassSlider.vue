<script setup lang="ts">
import { computed } from 'vue'
import type { ParamDef } from '../sim/data'
import { tick } from '../lib/audio'

const props = defineProps<{ def: ParamDef; modelValue: number; disabled?: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [number] }>()

const pct = computed(
  () => ((props.modelValue - props.def.min) / (props.def.max - props.def.min)) * 100,
)
const display = computed(() =>
  props.modelValue.toLocaleString('en-GB', {
    minimumFractionDigits: props.def.decimals,
    maximumFractionDigits: props.def.decimals,
  }),
)

function onInput(e: Event) {
  const v = Number((e.target as HTMLInputElement).value)
  emit('update:modelValue', v)
  tick()
}
</script>

<template>
  <div class="slider" :title="def.hint">
    <div class="slider-head">
      <label :for="'p-' + def.key">
        {{ def.label }}
      </label>
      <span class="counter">{{ display }}<i>{{ def.unit }}</i></span>
    </div>
    <div class="slider-track">
      <div class="slider-fill" :style="{ width: pct + '%' }"></div>
      <input
        :id="'p-' + def.key"
        type="range"
        :min="def.min"
        :max="def.max"
        :step="def.step"
        :value="modelValue"
        :disabled="disabled"
        :aria-label="def.label"
        @input="onInput"
      />
    </div>
    <p class="slider-hint">{{ def.hint }}</p>
  </div>
</template>
