<script setup lang="ts">
import { computed } from 'vue'
import { PARAM_BY_KEY, PARAM_DEFS } from '../sim/data'
import { state, actions, typeNow, envNow } from '../sim/store'
import ModalShell from './ModalShell.vue'
import UiIcon from './UiIcon.vue'

const r = computed(() => state.report!)
const d = computed(() => r.value.derived)
const ks = ['silica', 'temperature', 'volatiles', 'pressure', 'conduit', 'water', 'supply', 'duration'] as const

const params = computed(() =>
  ks.map((k) => {
    const def = PARAM_BY_KEY[k]
    const v = r.value.params[k]
    return {
      key: k,
      label: def.label,
      value: v.toLocaleString('en-GB', {
        minimumFractionDigits: def.decimals,
        maximumFractionDigits: def.decimals,
      }),
      unit: def.unit,
    }
  }),
)

const dateLabel = computed(() => r.value.date)

function close() {
  actions.closeReport()
}
function again() {
  actions.reset()
  actions.closeReport()
}
</script>

<template>
  <ModalShell title-id="report-title" closeable @close="close">
    <article class="report">
      <div class="report-paper">
        <header class="report-head">
          <div class="report-crest">
            <svg viewBox="0 0 48 48" aria-hidden="true">
              <path d="M6 40 L20 12 L26 25 L31 9 L42 40 Z" fill="currentColor" opacity="0.9" />
            </svg>
          </div>
          <div>
            <span class="report-org">VULCAN / ANALYSIS</span>
            <h2 id="report-title">Eruption report</h2>
          </div>
          <div class="report-meta">
            <span>{{ dateLabel }}</span>
            <button class="icon-button" autofocus aria-label="Close eruption report" @click="close"><UiIcon name="close" /></button>
          </div>
        </header>

        <div class="report-rule"></div>

        <section v-if="state.envId==='columbia'" class="report-grid">
          <div class="report-block">
            <h3>Source</h3>
            <p class="report-big">Chief Joseph dike swarm</p>
            <p class="report-muted">Fissures near the Washington–Oregon–Idaho border fed successive sheets of basalt.</p>
          </div>
          <div class="report-block">
            <h3>Western reach</h3>
            <p class="report-big">Pacific coast</p>
            <p class="report-muted">Large flows crossed the ancestral Cascades, spread through southwest Washington and reached the Pacific shelf.</p>
          </div>
          <div class="report-block">
            <h3>Exposed basalt</h3>
            <p class="report-muted">Sediment buried many flows. The Columbia cut into the rising Cascades, then Ice Age floods stripped soil from the plateau and widened the gorge. Erupt replays a basalt pulse over the later landscape.</p>
          </div>
        </section>
        <template v-else>
        <section class="report-grid">
          <div class="report-block">
            <h3>Volcano</h3>
            <p class="report-big">{{ r.typeName }}</p>
            <p class="report-muted">{{ typeNow().classification }}</p>
            <p class="report-muted">{{ typeNow().examples }}</p>
          </div>
          <div class="report-block">
            <h3>Site</h3>
            <p class="report-big">{{ r.envName }}</p>
            <p class="report-muted">{{ envNow().subtitle }}</p>
            <p class="report-muted">{{ envNow().note }}</p>
          </div>
          <div class="report-block highlight">
            <h3>Classification</h3>
            <p class="report-big hot">{{ d.style }}</p>
            <p class="report-muted">{{ d.styleNote }}</p>
          </div>
        </section>

        <section class="report-metrics">
          <div><label>VEI</label><b>{{ d.vei }}</b></div>
          <div><label>Column height</label><b>{{ d.columnKm.toFixed(1) }} <i>km</i></b></div>
          <div><label>Mass rate</label><b>{{ (d.massRate / 1000).toFixed(1) }}k <i>kg/s</i></b></div>
          <div><label>Volume (DRE)</label><b>{{ d.volumeKm3.toFixed(3) }} <i>km³</i></b></div>
          <div><label>Lava effusion</label><b>{{ d.lavaRate.toFixed(1) }} <i>m³/s</i></b></div>
          <div><label>{{ r.runoutKm===undefined ? 'Flow runout' : 'Longest channel' }}</label><b>{{ (r.runoutKm??d.flowKm).toFixed(1) }} <i>km</i></b></div>
          <div v-if="r.runoutKm!==undefined"><label>Est. lava volume</label><b>{{ Math.round(d.lavaRate*r.params.duration*3600).toLocaleString('en-GB') }} <i>m³</i></b></div>
          <div><label>SO₂ burden</label><b>{{ d.so2Kt.toFixed(0) }} <i>kt</i></b></div>
          <div><label>Ash deposit</label><b>{{ d.ashMm.toFixed(1) }} <i>mm</i></b></div>
        </section>

        <section class="report-two">
          <div class="report-block">
            <h3>Conditions</h3>
            <table class="report-table">
              <tbody>
                <tr v-for="p in params" :key="p.key">
                  <td>{{ p.label }}</td>
                  <td class="num">{{ p.value }} <i>{{ p.unit }}</i></td>
                </tr>
              </tbody>
            </table>
          </div>
          <div class="report-block">
            <h3>Hazard assessment</h3>
            <ul class="report-hazards">
              <li v-for="h in d.hazards" :key="h">{{ h }}</li>
            </ul>
            <p class="report-summary">{{ d.summary }}</p>
          </div>
        </section>

        </template>
        <div class="report-foot">
          <span>Illustrative simulation · not for operational use</span>
        </div>
      </div>

      <div class="report-actions">
        <button class="secondary-button" @click="close">Keep observing</button>
        <button class="primary-button" @click="again">Reset location</button>
      </div>
    </article>
  </ModalShell>
</template>
