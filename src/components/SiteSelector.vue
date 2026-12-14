<script setup lang="ts">
import { computed } from 'vue'
import { ENVIRONMENTS } from '../sim/data'
import { state, actions } from '../sim/store'
import SelectionTooltip from './SelectionTooltip.vue'
import { makeSiteMap } from '../lib/siteMaps'
const props = defineProps<{ ready: boolean }>()
const locked = computed(() => state.phase === 'forming' || state.phase === 'erupting')
const maps = computed(() => {
  // Main scene initialization loads the shared DEM registry. Rebuild once it
  // is ready, rather than starting duplicate map downloads from the UI.
  void props.ready
  return ENVIRONMENTS.map(env => ({ env, map: makeSiteMap(env) }))
})
</script>

<template>
  <section class="site-selector" aria-labelledby="site-heading">
    <div class="section-heading"><h3 id="site-heading">Survey charts</h3><span>{{ maps.length }} field sites</span></div>
    <div class="site-grid" role="group" aria-label="Environment map thumbnails">
      <SelectionTooltip v-for="{ env, map } in maps" :key="env.id" v-slot="{ describedBy }" :heading="env.subtitle" :summary="env.note"
        :facts="[{ label: 'Location', value: env.location }]">
      <button class="site-card"
        :class="{ active: state.envId === env.id }" :aria-pressed="state.envId === env.id"
        :aria-label="`${env.name} — ${env.subtitle}`" :aria-describedby="describedBy" :disabled="locked"
        @click="actions.selectEnv(env.id)">
        <svg class="site-plate" viewBox="0 0 160 96" aria-hidden="true" focusable="false">
          <path v-for="(band, i) in map.bands" :key="i" :d="band.path" :fill="band.color" />
          <path :d="map.contours" fill="none" stroke="#3e3929" stroke-width=".6" opacity=".55" />
          <path d="M40 0v96M80 0v96M120 0v96M0 32h160M0 64h160" fill="none" stroke="#f5e8bd" stroke-width=".4" opacity=".35" />
          <g transform="translate(142 18)" fill="#eee1ba" stroke="#363326" stroke-width=".6">
            <path d="M0-9 3 5 0 2-3 5Z" /><text x="0" y="-11" text-anchor="middle" font-size="5" stroke="none">N</text>
          </g>
        </svg>
        <span class="site-tag">PL. {{ env.numeral }}</span><span class="site-name">{{ env.name }}</span>
        <span v-if="state.envId === env.id" class="map-selected" aria-hidden="true">✓</span>
      </button>
      </SelectionTooltip>
    </div>
  </section>
</template>
