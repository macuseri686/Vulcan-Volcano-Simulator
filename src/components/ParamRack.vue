<script setup lang="ts">
import { computed, nextTick } from 'vue'
import { PARAM_DEFS, PARAM_GROUPS, typeDefaults, type ParamKey } from '../sim/data'
import { state, actions, typeNow } from '../sim/store'
import BrassSlider from './BrassSlider.vue'
import { tick } from '../lib/audio'

const group = computed(() => state.activeGroup)
const defs = computed(() => PARAM_DEFS.filter((d) => d.group === group.value))
const d = computed(() => state.derived)

const explosivityPct = computed(() => Math.round(d.value.explosivity))
const level = computed(() =>
  d.value.explosivity > 78 ? 4 : d.value.explosivity > 55 ? 3 : d.value.explosivity > 32 ? 2 : 1,
)

function set(key: ParamKey, v: number) {
  actions.setParam(key, v)
}

function defaults() {
  const base = typeDefaults(state.typeId)
  for (const def of PARAM_DEFS) actions.setParam(def.key, base[def.key])
  tick()
}

async function onGroupKey(event: KeyboardEvent) {
  const index = PARAM_GROUPS.findIndex(item => item.id === group.value)
  let next = index
  if (event.key === 'ArrowRight') next = (index + 1) % PARAM_GROUPS.length
  else if (event.key === 'ArrowLeft') next = (index + PARAM_GROUPS.length - 1) % PARAM_GROUPS.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = PARAM_GROUPS.length - 1
  else return
  event.preventDefault()
  state.activeGroup = PARAM_GROUPS[next].id
  await nextTick()
  document.getElementById(`parameter-tab-${state.activeGroup}`)?.focus()
}
</script>

<template>
  <section class="rack" aria-label="Simulation parameters">
    <div class="section-heading"><h3>Physical conditions</h3><span>{{ d.style }}</span></div>

    <div class="rack-tabs" role="tablist" aria-label="Parameter groups" @keydown="onGroupKey">
      <button
        v-for="g in PARAM_GROUPS"
        :key="g.id"
        :id="`parameter-tab-${g.id}`"
        class="rack-tab"
        :class="{ active: group === g.id }"
        role="tab"
        :aria-selected="group === g.id"
        :aria-controls="`parameter-panel-${g.id}`"
        :tabindex="group === g.id ? 0 : -1"
        @click="state.activeGroup = g.id; tick()"
      >
        <span>{{ g.label }}</span>
      </button>
    </div>

    <div class="rack-scroll" :id="`parameter-panel-${group}`" role="tabpanel" :aria-labelledby="`parameter-tab-${group}`" tabindex="0">
      <BrassSlider
        v-for="def in defs"
        :key="def.key"
        :def="def"
        :model-value="state.params[def.key]"
        :disabled="state.phase === 'forming' || state.phase === 'erupting'"
        @update:model-value="set(def.key, $event)"
      />
      <button class="rack-defaults" :disabled="state.phase === 'forming' || state.phase === 'erupting'" @click="defaults">
         Restore default conditions
      </button>
      <p v-if="state.phase === 'forming' || state.phase === 'erupting'" class="muted">Conditions locked during the sequence.</p>
    </div>

    <div class="predict">
      <div class="predict-top">
        <div class="predict-title">
          <span>Predicted eruption</span>
          <b>{{ d.style }}</b>
        </div>
      </div>
      <p class="predict-note">{{ d.summary }}</p>
      <div class="predict-grid">
        <div><label>VEI</label><b>{{ d.vei }}</b></div>
        <div><label>Column</label><b>{{ d.columnKm.toFixed(1) }}<i>km</i></b></div>
        <div><label>Lava</label><b>{{ d.lavaRate.toFixed(1) }}<i>m³/s</i></b></div>
      </div>
      <div class="hazard-row">
        <span v-for="h in d.hazards.slice(0, 3)" :key="h" class="hazard-tag">{{ h }}</span>
      </div>
    </div>
  </section>
</template>
