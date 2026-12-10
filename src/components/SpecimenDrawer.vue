<script setup lang="ts">
import { computed } from 'vue'
import { VOLCANO_TYPES, type VolcanoKind } from '../sim/data'
import { volcanoIconPath } from '../lib/volcanoIcons'
import { state, actions } from '../sim/store'
import SelectionTooltip from './SelectionTooltip.vue'
const previews = VOLCANO_TYPES.map(type => ({ type, path: volcanoIconPath(type) }))
const locked = computed(() => state.phase === 'forming' || state.phase === 'erupting')
function pick(id: VolcanoKind) { if (id !== state.typeId && !locked.value) actions.selectType(id) }
</script>

<template>
  <section class="volcano-selector" aria-labelledby="volcano-heading">
    <div class="section-heading"><h3 id="volcano-heading">Volcano type</h3><span>8 archetypes</span></div>
    <div class="volcano-grid" role="group" aria-label="Volcano type">
      <SelectionTooltip v-for="p in previews" :key="p.type.id" v-slot="{ describedBy }"
        :heading="p.type.subtitle" :summary="p.type.summary"
        :facts="[{ label: 'Classification', value: p.type.classification }, { label: 'Examples', value: p.type.examples }, { label: 'Signature', value: p.type.signature }]">
      <button class="volcano-option" :class="{ active: p.type.id === state.typeId }" :aria-pressed="p.type.id === state.typeId" :aria-describedby="describedBy" :disabled="locked" @click="pick(p.type.id)">
        <svg viewBox="0 0 1 1" preserveAspectRatio="none" aria-hidden="true"><path :d="p.path" /></svg>
        <span>{{ p.type.name }}</span>
        <span v-if="p.type.id === state.typeId" class="selection-dot"></span>
      </button>
      </SelectionTooltip>
    </div>
  </section>
</template>
