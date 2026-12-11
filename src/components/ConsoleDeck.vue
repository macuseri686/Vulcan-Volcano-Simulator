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
const busy = computed(() => state.phase === 'forming' || state.phase === 'erupting')
const canErupt = computed(() => state.phase === 'armed' || state.phase === 'aftermath')
const progress = computed(() => Math.min(100, Math.max(0, Math.round(state.telemetry.progress * 100))))
const label = computed(() => ({
  idle: 'Ready to form', forming: 'Building the volcano', armed: 'Ready to erupt',
  erupting: 'Eruption in progress', aftermath: 'Sequence complete',
})[state.phase])
const description = computed(() => ({
  idle: 'Choose a location, then begin.',
  forming: formationStage(state.typeId, state.telemetry.progress).label,
  armed: `${state.derived.style} eruption predicted`,
  erupting: `${state.derived.style} · ${progress.value}% complete`,
  aftermath: 'Observe the deposits or begin again.',
})[state.phase])
const buttonLabel = computed(() => ({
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
      :value="label"
      :label="description"
      :detail-title="state.phase === 'forming' ? `Geological time-lapse: ${formationStage(state.typeId, state.telemetry.progress).explanation}` : undefined"
    />
    <div class="sequence-actions">
      <button class="secondary-button reset-button" :disabled="busy || state.phase === 'idle'" title="Reset location (R)" @click="actions.reset()"><UiIcon name="reset" /><span>Reset</span></button>
      <UiPerspectiveLever :loading="busy" :label="buttonLabel" :action-text="buttonLabel" :shortcut="canErupt ? 'E' : 'F'" @activate="run" />
    </div>
    <div v-if="busy" class="sequence-progress" role="progressbar" :aria-label="state.phase === 'forming' ? 'Formation progress' : 'Eruption progress'" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: progress + '%' }"></i></div>
  </footer>
</template>
