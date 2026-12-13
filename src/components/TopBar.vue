<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { state, actions } from '../sim/store'
import { enableAudio, setAudioEnabled } from '../lib/audio'
import UiIcon from './UiIcon.vue'
import CaseHardware from './CaseHardware.vue'

defineProps<{ inspectorOpen: boolean }>()
defineEmits<{ toggleInspector: [] }>()
const settings = ref<HTMLDetailsElement | null>(null)
const timeLabel = computed(() => {
  const minutes = Math.round(state.hour * 60)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
})
async function toggleSound() {
  if (!state.sound && !await enableAudio()) return
  state.sound = !state.sound
  setAudioEnabled(state.sound)
}
function outside(event: PointerEvent) {
  if (settings.value && !settings.value.contains(event.target as Node)) settings.value.open = false
}
onMounted(() => document.addEventListener('pointerdown', outside))
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside))
</script>

<template>
  <header class="topbar">
    <CaseHardware />
    <div class="brand">
      <UiIcon name="mountain" class="brand-mark" />
      <h1>VULCAN</h1>
      <span class="brand-divider"></span>
      <span class="brand-description">Volcanology observatory</span>
    </div>
    <nav class="top-controls" aria-label="Workspace controls">
      <button class="toolbar-button inspector-toggle" :aria-pressed="inspectorOpen" aria-controls="scene-inspector" title="Show or hide the inspector" @click="$emit('toggleInspector')">
        <UiIcon name="panel" /><span>Inspector</span>
      </button>
      <button class="toolbar-button" :class="{ selected: state.sound }" :aria-pressed="state.sound" :aria-label="state.sound ? 'Mute audio' : 'Enable audio'" @click="toggleSound">
        <UiIcon :name="state.sound ? 'volume' : 'muted'" /><span>Sound {{ state.sound ? 'on' : 'off' }}</span>
      </button>
      <details ref="settings" class="view-menu" @keydown.esc="settings && (settings.open = false)">
        <summary class="toolbar-button"><UiIcon name="settings" /><span>View</span></summary>
        <div class="view-popover">
          <h2>View settings</h2>
          <fieldset>
            <legend>Camera &amp; overlays</legend>
            <label class="check-control"><input type="checkbox" :checked="state.autoOrbit && !state.roam" @change="actions.setAutoOrbit(($event.target as HTMLInputElement).checked)" />Auto-orbit</label>
            <label class="check-control"><input type="checkbox" :checked="state.roam" @change="actions.setRoam(($event.target as HTMLInputElement).checked)" />Free camera <kbd>C</kbd></label>
            <label class="check-control"><input type="checkbox" :checked="state.showChamber" @change="actions.setShowChamber(($event.target as HTMLInputElement).checked)" />Show magma chamber</label>
            <label v-if="state.envId==='ocean' && ['submarine','fissure'].includes(state.typeId)" class="check-control">
              <input type="checkbox" :checked="state.dive" :disabled="state.roam" @change="actions.setDive(($event.target as HTMLInputElement).checked)" />Follow submerged vent
            </label>
          </fieldset>
          <label class="setting-label" for="solar-time">Time of day <span>{{ timeLabel }}</span></label>
          <input id="solar-time" class="native-range" type="range" min="0" max="23.9" step="0.1" :value="state.hour" @input="actions.setHour(Number(($event.target as HTMLInputElement).value))" />
          <label class="setting-label" for="weather">Weather</label>
          <select id="weather" :value="state.weather" @change="actions.setAtmosphere(($event.target as HTMLSelectElement).value as typeof state.weather, state.fogDensity, state.fogColor)">
            <option value="clear">Fair weather</option><option value="fog">Rolling fog</option><option value="snow">Snowstorm</option><option value="storm">Thunderstorm &amp; rain</option>
          </select>
          <label class="setting-label" for="fog-density">Atmosphere density</label>
          <input id="fog-density" class="native-range" type="range" min="0" max="3" step="0.05" :value="state.fogDensity" @input="actions.setAtmosphere(state.weather, Number(($event.target as HTMLInputElement).value), state.fogColor)" />
          <label class="setting-label" for="fog-color">Atmosphere tint
            <input id="fog-color" type="color" :value="state.fogColor" @input="actions.setAtmosphere(state.weather, state.fogDensity, ($event.target as HTMLInputElement).value)" />
          </label>
          <label class="setting-label" for="render-quality">Render quality</label>
          <select id="render-quality" :value="state.quality" @change="actions.setQuality(($event.target as HTMLSelectElement).value as typeof state.quality)">
            <option value="cinematic">Cinematic</option><option value="high">High</option><option value="balanced">Balanced</option>
          </select>
          <label class="check-control adaptive-control"><input type="checkbox" :checked="state.adaptiveResolution" @change="actions.setAdaptiveResolution(($event.target as HTMLInputElement).checked)" />Adaptive resolution</label>
          <p class="setting-note">{{ Math.round(state.resolutionScale * 100) }}% render scale <span>·</span> {{ state.telemetry.fps }} fps</p>
        </div>
      </details>
      <button class="toolbar-button guide-button" title="Guide and keyboard shortcuts" @click="actions.openHelp()"><UiIcon name="help" /><span>Guide</span></button>
    </nav>
  </header>
</template>
