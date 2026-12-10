<script setup lang="ts">
import { computed } from 'vue'
import { state, actions } from '../sim/store'
import ModalShell from './ModalShell.vue'
import CaseHardware from './CaseHardware.vue'
import UiIcon from './UiIcon.vue'
const props = defineProps<{ ready: boolean }>()
const boot = computed(() => !state.booted)
function enter() { if (props.ready) actions.boot() }
</script>

<template>
  <ModalShell title-id="manual-title" :closeable="!boot" @close="actions.closeHelp()">
    <section class="welcome">
      <CaseHardware />
      <header class="welcome-brand"><div><UiIcon name="mountain" /><span>VULCAN</span></div><button v-if="!boot" class="icon-button" autofocus aria-label="Close guide" @click="actions.closeHelp()"><UiIcon name="close" /></button><span v-else class="welcome-category">Interactive volcanology</span></header>
      <div class="welcome-body">
        <span class="eyebrow">{{ boot ? 'A landscape in motion' : 'Getting started' }}</span>
        <h2 id="manual-title">{{ boot ? 'Explore the forces beneath the surface.' : 'Your field guide.' }}</h2>
        <p class="welcome-intro">Build a volcano, explore its inner workings and watch an eruption unfold. Change the conditions to see how the landscape responds.</p>
        <ul v-if="boot" class="welcome-flow">
          <li><span>01</span><strong>Choose a location</strong></li>
          <li><span>02</span><strong>Shape the conditions</strong></li>
          <li><span>03</span><strong>Form. Erupt. Observe.</strong></li>
        </ul>
        <template v-else>
          <ol class="guide-steps">
            <li><span>01</span><div><strong>Choose a location</strong><p>Choose a volcano and environment in the Location tab.</p></div></li>
            <li><span>02</span><div><strong>Shape the conditions</strong><p>Adjust magma, plumbing and atmosphere under Parameters.</p></div></li>
            <li><span>03</span><div><strong>Form. Erupt. Observe.</strong><p>Build the chamber, trigger an eruption and follow its measurements in Analysis.</p></div></li>
          </ol>
          <details class="guide-controls">
            <summary>Camera &amp; keyboard shortcuts</summary>
            <dl class="shortcut-grid">
              <div><dt>Orbit / zoom</dt><dd>Drag / scroll</dd></div><div><dt>Pan</dt><dd>Right-drag</dd></div>
              <div><dt>Form / erupt / reset</dt><dd><kbd>F</kbd> <kbd>E</kbd> <kbd>R</kbd></dd></div><div><dt>Free camera</dt><dd><kbd>C</kbd></dd></div>
              <div><dt>Fly in free camera</dt><dd><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dd></div><div><dt>Altitude / faster</dt><dd><kbd>Q</kbd> <kbd>E</kbd> / <kbd>Shift</kbd></dd></div>
            </dl>
          </details>
          <details class="credits-details">
            <summary>Data sources &amp; credits</summary>
            <p>Textures &amp; HDRIs: Poly Haven · CC0. Terrain: NASA/USGS SRTM and USGS 3DEP.</p>
            <p>© ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium · CC BY 4.0.</p>
            <p>Audio: Digifish / DaveInCamas · CC BY 3.0, modified; Morgan Purkis and Joth · CC0.</p>
            <a href="assets/audio/CREDITS.md" target="_blank" rel="noopener">Audio sources, changes &amp; licenses ↗</a>
          </details>
        </template>
      </div>
      <footer class="welcome-foot"><span>{{ boot ? (ready ? 'Ready when you are.' : 'Loading terrain and assets…') : 'Take your time. There’s plenty to explore.' }}</span><button v-if="boot" class="primary-button" :disabled="!ready" autofocus @click="enter">{{ ready ? 'Open simulator' : 'Loading…' }}<UiIcon name="chevron" /></button><button v-else class="primary-button" @click="actions.closeHelp()">Back to simulation<UiIcon name="chevron" /></button></footer>
    </section>
  </ModalShell>
</template>
