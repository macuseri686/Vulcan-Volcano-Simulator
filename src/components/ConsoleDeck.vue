<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { state, actions } from '../sim/store'
import UiIcon from './UiIcon.vue'
import InstrumentGauge from './InstrumentGauge.vue'
import WorkshopTrim from './WorkshopTrim.vue'
import CaseHardware from './CaseHardware.vue'
import UiPerspectiveLever from './gamelab/UiPerspectiveLever.vue'
import UiLcdDisplay from './gamelab/UiLcdDisplay.vue'
import { formationStage } from '../sim/formation'
import { steamRelease } from '../lib/audio'
const steamBurst = ref(0)
let steamTimer = 0
let steamSequence = 0
watch(() => state.phase, (phase, previous) => {
  if (phase === previous) return
  window.clearTimeout(steamTimer)
  if (phase === 'forming' || phase === 'erupting') {
    steamBurst.value = ++steamSequence
    steamRelease()
    steamTimer = window.setTimeout(() => { steamBurst.value = 0 }, 3700)
  } else steamBurst.value = 0
})
onBeforeUnmount(() => window.clearTimeout(steamTimer))
const busy = computed(() => !!state.survey || state.phase === 'forming' || state.phase === 'erupting')
const canErupt = computed(() => state.phase === 'armed' || state.phase === 'aftermath')
const progress = computed(() => Math.min(100, Math.max(0, Math.round(state.telemetry.progress * 100))))
const stage=computed(()=>formationStage(state.typeId,state.telemetry.progress,state.envId))
const label = computed(() => state.survey ? 'Preparing site' : ({
  idle: 'Ready to form', forming: state.envId==='columbia' ? 'Columbia River basalts' : 'Building the volcano', armed: 'Ready to erupt',
  erupting: 'Eruption in progress', aftermath: 'Sequence complete',
})[state.phase])
const description = computed(() => state.survey ? ({
  terrain: 'Mapping the terrain…', water: 'Tracing waterways…', forest: 'Placing vegetation…',
})[state.survey] : ({
  idle: state.envId==='columbia' ? 'Miocene · ~16 million years ago' : 'Choose a location, then begin.',
  forming: stage.value.label,
  armed: state.envId==='columbia' ? 'Trigger another basalt flood' : `${state.derived.style} eruption predicted`,
  erupting: `${state.envId==='columbia' ? 'Basalt flood' : state.derived.style} · ${progress.value}% complete`,
  aftermath: 'Observe the deposits or begin again.',
})[state.phase])
const buttonLabel = computed(() => state.survey ? 'Loading…' : ({
  idle: 'Form', forming: 'Forming…', armed: 'Erupt',
  erupting: 'Erupting…', aftermath: 'Erupt',
})[state.phase])
function run() { if (!busy.value) canErupt.value ? actions.erupt() : actions.form() }
</script>

<template>
  <footer class="sequence-bar" aria-label="Simulation sequence">
    <CaseHardware />
    <div class="deck-instruments">
      <WorkshopTrim variant="deck" :running="busy" :steam-burst="steamBurst" />
      <InstrumentGauge class="pressure-instrument" label="Pressure" :value="state.telemetry.pressure" :max="300" unit="MPa" />
      <InstrumentGauge class="thermal-instrument" label="Magma" :value="state.telemetry.temperature" :max="1500" unit="°C" />
    </div>
    <UiLcdDisplay
      class="sequence-status"
      :value="state.surveyFailed ? 'Site unavailable' : label"
      :label="state.surveyFailed ? 'Previous view restored. Try again.' : description"
      :detail-title="state.phase === 'forming' ? `Geological time-lapse: ${stage.explanation}` : undefined"
    />
    <div class="sequence-actions">
      <button class="secondary-button reset-button" :disabled="busy || state.phase === 'idle'" title="Reset location (R)" @click="actions.reset()"><UiIcon name="reset" /><span>Reset</span></button>
      <UiPerspectiveLever :loading="busy" :label="buttonLabel" :action-text="buttonLabel" :shortcut="canErupt ? 'E' : 'F'" @activate="run" />
    </div>
    <div v-if="state.survey" class="sequence-progress" role="progressbar" aria-label="Preparing site"><i class="survey-progress"></i></div>
    <div v-else-if="busy" class="sequence-progress" role="progressbar" :aria-label="state.phase === 'forming' ? 'Formation progress' : 'Eruption progress'" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: progress + '%' }"></i></div>
  </footer>
</template>

<style scoped>
.sequence-progress .survey-progress { width: 36%; animation: survey 1.5s ease-in-out infinite alternate; }
@keyframes survey { to { transform: translateX(177%); } }
@media (prefers-reduced-motion: reduce) { .sequence-progress .survey-progress { animation: none; } }
</style>
