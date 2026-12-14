<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { VolcanoScene } from './three/VolcanoScene'
import { attachScene, state, actions, typeNow, envNow, type SceneBridge, type Phase, type Quality } from './sim/store'
import type { VolcanoKind } from './sim/data'
import { demTile } from './sim/dem'
import { getLandCoverTile } from './sim/landcover'
import { currentCraterSurvey } from './sim/craterSurvey'
import type { SiteRequest, SiteResult } from './three/site.worker'
import { disposeAudio, enableAudio, setAudioEnabled, thunk } from './lib/audio'
import TopBar from './components/TopBar.vue'
import SpecimenDrawer from './components/SpecimenDrawer.vue'
import SiteSelector from './components/SiteSelector.vue'
import ParamRack from './components/ParamRack.vue'
import ConsoleDeck from './components/ConsoleDeck.vue'
import FieldReport from './components/FieldReport.vue'
import Manual from './components/Manual.vue'
import AnalysisPanel from './components/AnalysisPanel.vue'
import UiIcon from './components/UiIcon.vue'
import WorkshopTrim from './components/WorkshopTrim.vue'
import CaseHardware from './components/CaseHardware.vue'
import { observeGlassPanels } from './lib/glassPanels'

const canvas = ref<HTMLCanvasElement | null>(null)
const ready = ref(false)
const failed = ref('')
const hint = ref(true)
const inspectorOpen = ref(window.innerWidth >= 900)
const inspectorTab = ref('location')
const inspectorTabs = [
  { id: 'location', label: 'Location' },
  { id: 'parameters', label: 'Parameters' },
  { id: 'analysis', label: 'Analysis' },
]
async function onInspectorKey(event: KeyboardEvent) {
  const index = inspectorTabs.findIndex(tab => tab.id === inspectorTab.value)
  let next = index
  if (event.key === 'ArrowRight') next = (index + 1) % inspectorTabs.length
  else if (event.key === 'ArrowLeft') next = (index + inspectorTabs.length - 1) % inspectorTabs.length
  else if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = inspectorTabs.length - 1
  else return
  event.preventDefault()
  inspectorTab.value = inspectorTabs[next].id
  await nextTick()
  document.getElementById(`inspector-tab-${inspectorTab.value}`)?.focus()
}
let scene: VolcanoScene | null = null
let surveyWorker: Worker | undefined
let surveySnowLine: number
let stopGlassPanels: (() => void) | undefined

function bridgeFor(s: VolcanoScene): SceneBridge {
  return {
    start() {
      // The welcome-button gesture satisfies browser audio-unlock rules.
      if (state.sound) void enableAudio().then(ok => {
        if (!ok) state.sound = false
        else setAudioEnabled(state.sound)
      })
      s.start()
      s.setAtmosphere(state.weather, state.fogDensity, state.fogColor)
      s.setAutoOrbit(state.autoOrbit)
      s.setShowChamber(state.showChamber)
      s.setDive(state.dive)
      s.setRoam(state.roam)
    },
    setScene(kind, env, params) {
      if (!state.booted) return s.setScene(kind,env,params)
      // Superseding a selection stops the CPU work as well as its callback.
      surveyWorker?.terminate()
      s.queueSite()
      state.survey='terrain'
      surveySnowLine=params.snowLine
      let worker: Worker
      const failed=()=>{
        if (worker!==surveyWorker) return
        worker.terminate()
        surveyWorker=undefined
        actions.surveyError()
      }
      try {
        worker=new Worker(new URL('./three/site.worker.ts',import.meta.url),{type:'module'})
        surveyWorker=worker
        worker.onerror=worker.onmessageerror=failed
        worker.postMessage({id:env.id,kind,params:{...params},dem:demTile(env.id),
          cover:getLandCoverTile(env.id),crater:currentCraterSurvey()} satisfies SiteRequest)
      } catch (error) {
        console.error('Unable to start site survey',error)
        surveyWorker?.terminate()
        surveyWorker=undefined
        queueMicrotask(actions.surveyError)
        return
      }
      worker.onmessage=({data}:MessageEvent<SiteResult|'water'|'forest'>)=>{
        if (worker!==surveyWorker) return
        if (typeof data==='string') {
          state.survey=data
          return
        }
        worker.terminate()
        s.queueSite(()=>{
          surveyWorker=undefined
          s.setScene(kind,env,state.params,data)
          s.setHour(state.hour)
          s.setAtmosphere(state.weather,state.fogDensity,state.fogColor)
          state.survey=''
        },data)
      }
    },
    setVolcano(kind, params) {
      s.setVolcano(kind, params)
    },
    setEnvironment(env) {
      s.setEnvironment(env)
    },
    updateParams(params) {
      if (state.survey) {
        if (params.snowLine!==surveySnowLine) this.setScene(state.typeId,envNow(),params)
        return
      }
      s.updateParams(params)
    },
    setHour(hour) {
      if (state.survey) return
      s.setHour(hour)
    },
    setAtmosphere(weather, density, color) {
      if (state.survey) return
      s.setAtmosphere(weather, density, color)
    },
    setQuality(q: Quality) {
      s.setQuality(q)
    },
    setAdaptiveResolution(enabled) {
      s.setAdaptiveResolution(enabled)
    },
    setAutoOrbit(on) {
      s.setAutoOrbit(on)
    },
    setShowChamber(on) {
      s.setShowChamber(on)
    },
    setDive(on) {
      s.setDive(on)
    },
    setRoam(on) {
      s.setRoam(on)
    },
    form() {
      s.form()
    },
    erupt() {
      s.erupt()
    },
    reset() {
      s.reset()
    },
  }
}

onMounted(async () => {
  if (!canvas.value) return
  try {
    scene = new VolcanoScene(
      canvas.value,
      {
        onPhase: (phase: Phase) => actions.setPhase(phase),
        onProgress: (p: number) => actions.setProgress(p),
        onTelemetry: (t) => actions.setTelemetry(t),
        onEruptionEnd: runoutKm => actions.finishEruption(runoutKm),
        onResolutionScale: (scale) => { state.resolutionScale = scale },
      },
      typeNow(),
      envNow(),
      state.params,
      state.hour,
    )
    attachScene(bridgeFor(scene))
    await scene.init()
    stopGlassPanels = observeGlassPanels(panels => scene?.setGlassPanels(panels))
    ready.value = true
    if (import.meta.env.DEV) {
      // Dev convenience for headless capture: ?boot=1&adv=<seconds> runs the
      // station forward deterministically, optionally following it with an
      // eruption of ?adv2=<seconds>.
      const q = new URLSearchParams(location.search)
      if (q.get('boot')) {
        if (q.get('kind')) actions.selectType(q.get('kind') as VolcanoKind)
        if (q.get('env')) actions.selectEnv(q.get('env') as string)
        actions.boot()
        if (q.get('form')) window.setTimeout(() => actions.form(), 600)
        const adv = parseFloat(q.get('adv') || '0')
        const settle = parseFloat(q.get('settle') || '0')
        if (settle > 0) {
          const s = scene as any
          s.clock.getDelta = () => 1 / 30
          const turbo = !!q.get('turbo')
          if (turbo) s.render = () => {}
          for (let i = 0; i < Math.round(settle * 30); i++) s.tick()
          if (turbo) delete s.render
          s.tick()
          if (q.get('dbg')) console.log('AFTER ' + JSON.stringify(s.debugInfo()))
        }
        if (adv > 0) {
          ;(scene as any).clock.getDelta = () => 1 / 30
          window.setTimeout(() => {
            const s = scene as any
            // ?turbo=1 skips the GPU work while fast-forwarding so headless
            // captures can reach the aftermath without minutes of software
            // rendering per tick.
            const turbo = !!q.get('turbo')
            if (turbo) s.render = () => {}
            actions.form()
            for (let i = 0; i < Math.round(adv * 30); i++) s.tick()
            if (q.get('erupt')) {
              actions.erupt()
              for (let i = 0; i < Math.round(parseFloat(q.get('adv2') || '12') * 30); i++) s.tick()
            }
            if (turbo) delete s.render
            s.tick()
            if (q.get('close')) actions.closeReport()
            if (q.get('dbg')) console.log('AFTER ' + JSON.stringify(s.debugInfo()))
          }, 1200)
        }
      }
      ;(window as any).__vulcan = {
        scene,
        snap: (w?: number, h?: number) => scene!.snapshot(w, h),
        actions,
        state,
      }
    }
  } catch (err) {
    console.error(err)
    failed.value = err instanceof Error ? err.message : String(err)
    ready.value = true
  }
})

watch(
  () => state.phase,
  (phase) => {
    // The orbit hint sits over the cone; get it out of the way once the
    // eruption is the thing worth looking at.
    if (phase === 'erupting') {
      hint.value = false
      window.clearTimeout(hintTimer)
    }
  },
)

watch(
  () => state.sound,
  (on) => setAudioEnabled(on),
)

let hintTimer = 0
watch(
  () => state.booted,
  (v) => {
    if (v) {
      hintTimer = window.setTimeout(() => (hint.value = false), 9000)
    }
  },
)

function onKey(e: KeyboardEvent) {
  if (state.report || state.helpOpen) {
    if (e.key === 'Escape') state.report ? actions.closeReport() : actions.closeHelp()
    return
  }
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement || (e.target instanceof HTMLElement && e.target.isContentEditable)) return
  if (!state.booted) {
    if (e.key === 'Enter' && ready.value && !(e.target as HTMLElement)?.closest('button, a, summary')) actions.boot()
    return
  }
  const k = e.key.toLowerCase()
  if (state.roam && ['w', 'a', 's', 'd', 'q', 'e'].includes(k)) return
  if (k === 'f') actions.form()
  else if (k === 'e' && (state.phase === 'armed' || state.phase === 'aftermath')) {
    thunk()
    actions.erupt()
  } else if (k === 'r') actions.reset()
  else if (k === 'c') actions.setRoam(!state.roam)
  else if (k === 'escape') {
    if (state.report) actions.closeReport()
    else if (state.helpOpen) actions.closeHelp()
  }
}

onMounted(() => window.addEventListener('keydown', onKey))

onBeforeUnmount(() => {
  surveyWorker?.terminate()
  surveyWorker=undefined
  stopGlassPanels?.()
  window.removeEventListener('keydown', onKey)
  window.clearTimeout(hintTimer)
  attachScene(null)
  scene?.dispose()
  disposeAudio()
  scene = null
})
</script>

<template>
  <div class="app" :class="{ 'inspector-closed': !inspectorOpen, 'rain-on-glass': state.weather === 'storm' }">
    <div class="stage">
      <canvas ref="canvas" class="webgl"></canvas>
      <div class="stage-grade"></div>
      <div v-if="failed" class="stage-error">
        <b>Unable to start the simulation</b>
        <p>{{ failed }}</p>
        <p class="muted">WebGL2 is required. Try a desktop browser with hardware acceleration.</p>
      </div>
    </div>

    <div class="ui" :class="{ booted: state.booted }">
      <TopBar :inspector-open="inspectorOpen" @toggle-inspector="inspectorOpen = !inspectorOpen" />

      <aside v-show="inspectorOpen" id="scene-inspector" class="inspector" aria-label="Simulation inspector">
        <CaseHardware />
        <WorkshopTrim variant="rail" :running="state.booted" />
        <div class="inspector-heading"><div><span class="eyebrow">Observatory</span><h2>Field instruments</h2></div><button class="icon-button" aria-label="Close inspector" @click="inspectorOpen = false"><UiIcon name="close" /></button></div>
        <div class="inspector-tabs" role="tablist" aria-label="Inspector" @keydown="onInspectorKey">
          <button v-for="tab in inspectorTabs" :id="`inspector-tab-${tab.id}`" :key="tab.id" role="tab" :aria-selected="inspectorTab === tab.id" :aria-controls="`inspector-panel-${tab.id}`" :tabindex="inspectorTab === tab.id ? 0 : -1" :class="{ active: inspectorTab === tab.id }" @click="inspectorTab = tab.id">{{ tab.label }}</button>
        </div>
        <div class="inspector-scroll">
          <div v-show="inspectorTab === 'location'" id="inspector-panel-location" role="tabpanel" aria-labelledby="inspector-tab-location" tabindex="0"><SpecimenDrawer /><SiteSelector :ready="ready" /></div>
          <div v-show="inspectorTab === 'parameters'" id="inspector-panel-parameters" role="tabpanel" aria-labelledby="inspector-tab-parameters" tabindex="0"><ParamRack /></div>
          <div v-show="inspectorTab === 'analysis'" id="inspector-panel-analysis" role="tabpanel" aria-labelledby="inspector-tab-analysis" tabindex="0"><AnalysisPanel /></div>
        </div>
      </aside>

      <div class="viewport-overlay">
        <div class="scene-heading">
          <template v-if="state.envId==='columbia'">
            <h2>Columbia River</h2>
            <p>Miocene to present<span>·</span>Modern borders</p>
          </template>
          <template v-else>
            <h2>{{ typeNow().name }}</h2>
            <p>{{ envNow().name }}<span>·</span>{{ state.derived.style }}</p>
          </template>
        </div>
        <transition name="fade">
          <div v-if="state.booted && hint" class="stage-hint">
            {{ state.roam ? 'WASD to fly · Q/E for altitude · drag to look' : 'Drag to orbit · scroll to zoom · right-drag to pan' }}
          </div>
        </transition>
        <ConsoleDeck />
      </div>
    </div>

    <transition name="fade">
      <FieldReport v-if="state.report" />
    </transition>

    <transition name="fade">
      <Manual v-if="!state.booted || state.helpOpen" :ready="ready" />
    </transition>
  </div>
</template>
