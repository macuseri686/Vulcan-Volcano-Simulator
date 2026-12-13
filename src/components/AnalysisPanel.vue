<script setup lang="ts">
import { computed } from 'vue'
import { state } from '../sim/store'
import CrtLog from './CrtLog.vue'
const d = computed(() => state.derived)
</script>

<template>
  <section class="analysis-panel" aria-labelledby="analysis-heading">
    <div class="section-heading"><h3 id="analysis-heading">Live measurements</h3><span class="live-label"><i></i>Live</span></div>
    <div class="metric-grid">
      <div><span>Plume height</span><strong>{{ state.telemetry.plume.toFixed(1) }}<small>km</small></strong></div>
      <div><span>Ground tremor</span><strong>{{ Math.round(state.telemetry.tremor) }}<small>µm/s</small></strong></div>
      <div><span>Ground tilt</span><strong>{{ Math.round(state.telemetry.tilt) }}<small>µrad</small></strong></div>
      <div><span>Predicted VEI</span><strong>{{ d.vei }}<small>/ 8</small></strong></div>
    </div>
    <section class="analysis-prediction">
      <div class="section-heading"><h3>Eruption outlook</h3></div>
      <strong>{{ d.style }}</strong><p class="section-copy">{{ d.summary }}</p>
      <dl class="data-list"><div><dt>Column height</dt><dd>{{ d.columnKm.toFixed(1) }} km</dd></div><div><dt>Lava discharge</dt><dd>{{ d.lavaRate.toFixed(1) }} m³/s</dd></div>
        <div v-if="state.typeId==='fissure'"><dt>Est. lava volume</dt><dd>{{ Math.round(d.lavaRate*state.params.duration*3600).toLocaleString('en-GB') }} m³</dd></div>
        <div><dt>Est. flow runout</dt><dd>{{ d.flowKm.toFixed(1) }} km</dd></div></dl>
      <div class="hazard-row"><span v-for="hazard in d.hazards" :key="hazard" class="hazard-tag">{{ hazard }}</span></div>
      <p class="model-disclaimer">Illustrative simulation. Not a hazard forecast.</p>
    </section>
    <CrtLog />
  </section>
</template>
