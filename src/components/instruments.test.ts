import { describe, expect, it } from 'vitest'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import InstrumentGauge from './InstrumentGauge.vue'
import WorkshopTrim from './WorkshopTrim.vue'
import CaseHardware from './CaseHardware.vue'
import ValveWheel from './ValveWheel.vue'
import SiteSelector from './SiteSelector.vue'
import { state } from '../sim/store'
import { ENVIRONMENTS } from '../sim/data'
import ConsoleDeck from './ConsoleDeck.vue'
import UiPerspectiveLever from './gamelab/UiPerspectiveLever.vue'
import SpecimenDrawer from './SpecimenDrawer.vue'
import UiLcdDisplay from './gamelab/UiLcdDisplay.vue'

describe('observatory SVG instruments', () => {
  it('renders the status LCD as an accessible, non-interactive phosphor readout', async () => {
    const html = await renderToString(createSSRApp(UiLcdDisplay, {
      value: 'Building the volcano',
      label: 'Repeated lava sheets',
      detailTitle: 'Geological time-lapse: construction in stages.',
    }))
    expect(html).toContain('<output')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('aria-atomic="true"')
    expect(html).toContain('aria-label="Building the volcano. Repeated lava sheets"')
    expect(html).toContain('ui-lcd-display__value')
    expect(html).toContain('ui-lcd-display__label')
    expect(html).toContain('title="Geological time-lapse: construction in stages."')
    expect(html).not.toContain('tabindex')
    expect(html).not.toContain('<button')
  })

  it('keeps every sequence phase on the LCD without changing the lever controls', async () => {
    const previous = state.phase
    try {
      const phases = {
        idle: 'Ready to form', forming: 'Building the volcano', armed: 'Ready to erupt',
        erupting: 'Eruption in progress', aftermath: 'Sequence complete',
      } as const
      for (const phase of Object.keys(phases) as (keyof typeof phases)[]) {
        state.phase = phase
        const html = await renderToString(createSSRApp(ConsoleDeck))
        expect(html).toMatch(/<output[^>]*class="ui-lcd-display sequence-status"/)
        expect(html).toContain(phases[phase])
        expect(html).toContain('perspective-lever')
        expect(html).toContain('reset-button')
      }
    } finally {
      state.phase = previous
    }
  })

  it('restores selectable map thumbnails and locks them during a sequence', async () => {
    const previous = state.phase
    try {
      state.phase = 'idle'
      const html = await renderToString(createSSRApp(SiteSelector, { ready: false }))
      expect(html).toContain('aria-label="Environment map thumbnails"')
      expect(html.match(/class="site-plate"/g)).toHaveLength(ENVIRONMENTS.length)
      expect(html).toContain('aria-pressed="true"')
      expect(html).not.toContain('<select')
      expect(html).not.toContain('class="site-location"')
      expect(html).not.toContain('class="section-copy"')
      expect(html).not.toContain('Location selection is locked')
      for (const env of ENVIRONMENTS) expect(html).toContain(env.name)
      state.phase = 'erupting'
      const locked = await renderToString(createSSRApp(SiteSelector, { ready: false }))
      expect(locked.match(/\sdisabled(?:>| )/g)).toHaveLength(ENVIRONMENTS.length)
    } finally {
      state.phase = previous
    }
  })

  it('keeps volcano descriptions in hover hints instead of below the grid', async () => {
    const html = await renderToString(createSSRApp(SpecimenDrawer))
    expect(html.match(/class="selection-hint"/g)).toHaveLength(8)
    expect(html).not.toContain('selection-description')
    expect(html).not.toContain('reference-details')
    expect(html).not.toContain('Classification &amp; references')
  })

  it('adds non-interactive brass casework and respects unique SVG resource IDs', async () => {
    const html = await renderToString(createSSRApp({
      render: () => h('div', [h(CaseHardware), h(CaseHardware), h(ValveWheel, { running: true })]),
    }))
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
    expect(new Set(ids).size).toBe(ids.length)
    expect(html.match(/class="[^"]*\bcase-corner\b/g)).toHaveLength(8)
    expect(html).toMatch(/class="(?=[^"]*\bvalve-wheel\b)(?=[^"]*\brunning\b)[^"]*"/)
    expect(html).not.toContain('tabindex="0"')
  })
  it('labels the live measurement and clamps the needle to the calibrated dial', async () => {
    const render = (value: number) => renderToString(createSSRApp(InstrumentGauge, {
      label: 'Pressure', value, max: 300, unit: 'MPa',
    }))
    const normal = await render(150)
    expect(normal).toContain('aria-label="Pressure: 150 MPa"')
    expect(normal).toContain('rotate(0 72 66)')
    expect(await render(400)).toContain('rotate(120 72 66)')
    expect(await render(-20)).toContain('rotate(-120 72 66)')
    expect(normal).toContain('>MPa</text>')
    expect(normal).not.toContain('<rect') // No numeric counter beneath the dial.
    expect(await render(Number.NaN)).toContain('rotate(-120 72 66)')
  })

  it('feeds the analog dials live chamber telemetry, not the parameter setpoints', async () => {
    const previous = { ...state.telemetry }
    try {
      state.telemetry.pressure = 42
      state.telemetry.temperature = 870
      const html = await renderToString(createSSRApp(ConsoleDeck))
      expect(html).toContain('aria-label="Pressure: 42 MPa"')
      expect(html).toContain('aria-label="Magma: 870 °C"')
      expect(html).not.toContain('CHAMBER INSTRUMENTS')
      expect(html).not.toContain('instrument-caption')
      expect(html).not.toContain('phase-dot')
      state.telemetry.pressure = 180
      const changed = await renderToString(createSSRApp(ConsoleDeck))
      expect(changed).toContain('rotate(24 72 66)')
    } finally {
      Object.assign(state.telemetry, previous)
    }
  })

  it('keeps gradient IDs unique when several gauges share the panel', async () => {
    const html = await renderToString(createSSRApp({
      render: () => h('div', [
        h(InstrumentGauge, { label: 'Pressure', value: 160, max: 300, unit: 'MPa' }),
        h(InstrumentGauge, { label: 'Magma', value: 1050, max: 1500, unit: '°C' }),
        h(WorkshopTrim, { variant: 'rail' }),
        h(WorkshopTrim, { variant: 'deck' }),
      ]),
    }))
    const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1])
    expect(ids.length).toBeGreaterThanOrEqual(7)
    expect(new Set(ids).size).toBe(ids.length)
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('gear-cluster-right')
    expect(html).toContain('gear-cluster-top')
    expect(html).toContain('welcome-left-pipes')
    expect(html).toContain('smoke-stack')
    expect(html).not.toContain('wire-loom')
    expect(html).not.toContain('rail-gears') // No floating gears on the inspector.
    expect(html).not.toContain('tabindex="0"') // Decoration cannot trap keyboard focus.
  })

  it('reuses the welcome dialog crank, gears and copper pipes without wires', async () => {
    const html = await renderToString(createSSRApp(WorkshopTrim, { variant: 'deck', running: true }))
    expect(html).toContain('footer-welcome-engine')
    expect(html).toContain('gear-counterclockwise')
    expect(html).toContain('train-rod-assembly')
    expect(html).toContain('train-rod-slider')
    expect(html).toContain('dur="6s"')
    expect(html).toContain('92;116.75;127;116.75;92;67.25;57;67.25;92')
    expect(html).toContain('M-7-38-2.8-48Q0-54 2.8-48L7-38Z')
    expect(html).toContain('M-6-28-2.4-36Q0-41 2.4-36L6-28Z')
    expect(html).toContain('M-5-23-2-30Q0-34 2-30L5-23Z')
    expect(html).toContain('pipe-shadow')
    expect(html).toContain('pipe-shine')
    expect(html).toContain('262')
    // Axle/corner alignment is shared by the rear mechanism and front shoes.
    expect(html.match(/translate\(-18 210\) scale\(\.72\) translate\(-92 -110\)/g)).toHaveLength(2)
    expect(html).toContain('train-track-anchor')
    expect(html).toMatch(/class="engine-rear-layer" clip-path="url\(#.*?-above-case\)"/)
    expect(html).toContain('engine-mounting-shoes pipe-anchors')
    expect(html).toContain('pipe-anchor magma-side-anchor')
    expect(html).toContain('y="247"')
    expect(html).not.toContain('wire-loom')
    expect(html).not.toContain('M328 134h65v60') // No small rectangular gear box.
  })

  it('vents varied decorative steam at the piston and the right-hand pipe', async () => {
    const idle = await renderToString(createSSRApp(WorkshopTrim, { variant: 'deck', running: false }))
    expect(idle).not.toContain('class="lever-steam"')
    const html = await renderToString(createSSRApp(WorkshopTrim, { variant: 'deck', running: true, steamBurst: 1 }))
    expect(html.match(/class="lever-steam__piston"/g)).toHaveLength(1)
    expect(html).not.toContain('lever-steam__gears')
    expect(html.match(/class="lever-steam__pipe"/g)).toHaveLength(1)
    expect(html.match(/class="lever-steam__puff"/g)).toHaveLength(26)
    const shapes = [...html.matchAll(/style="(--steam-delay:[^"]+)"/g)].map(match => match[1])
    expect(new Set(shapes).size).toBe(26)
    const next = await renderToString(createSSRApp(WorkshopTrim, { variant: 'deck', running: true, steamBurst: 2 }))
    const nextShapes = [...next.matchAll(/style="(--steam-delay:[^"]+)"/g)].map(match => match[1])
    expect(nextShapes).not.toEqual(shapes)
    expect(html).toContain('pointer-events="none"')
    expect(html).toContain('aria-hidden="true"')
  })

  it('leaves the imported crank stationary while inactive', async () => {
    const html = await renderToString(createSSRApp(WorkshopTrim, { variant: 'deck', running: false }))
    expect(html).toContain('train-rod-assembly')
    expect(html).not.toContain('<animate')
  })

  it('only drives the lower crank during formation and eruption', async () => {
    const previous = { phase: state.phase, booted: state.booted }
    try {
      state.booted = true
      for (const phase of ['idle', 'forming', 'armed', 'erupting', 'aftermath'] as const) {
        state.phase = phase
        const html = await renderToString(createSSRApp(ConsoleDeck))
        expect(html.includes('<animate')).toBe(phase === 'forming' || phase === 'erupting')
        expect(html).toContain('gauge-supports')
        expect(html).toContain('gauge-support-foot')
        expect(html).toContain('perspective-lever')
        expect(html).not.toContain('class="primary-button')
        expect(html.includes('perspective-lever--loading')).toBe(phase === 'forming' || phase === 'erupting')
        expect(html).not.toContain('is-twitching') // Needles follow live events, not a phase-wide CSS loop.
        if (phase === 'idle') expect(html).toContain('aria-label="Form"')
        if (phase === 'armed' || phase === 'aftermath') expect(html).toContain('aria-label="Erupt"')
        // Pressure connects directly down to the case, never around its corner.
        expect(html).toMatch(/class="welcome-pipe-run pressure-feed-pipe"[^>]*><path[^>]*d="M292 187V210"/)
      }
    } finally {
      Object.assign(state, previous)
    }
  })

  it('labels the imported lever and locks it while the simulation is busy', async () => {
    const ready = await renderToString(createSSRApp(UiPerspectiveLever, {
      label: 'Form volcano', actionText: 'Form volcano', shortcut: 'F',
    }))
    expect(ready).toContain('aria-label="Form volcano"')
    expect(ready).toContain('perspective-lever__shaft')
    expect(ready).not.toContain('disabled')
    expect(ready).not.toContain('credits')
    const busy = await renderToString(createSSRApp(UiPerspectiveLever, {
      label: 'Erupting…', actionText: 'Erupting…', loading: true,
    }))
    expect(busy).toContain('disabled')
    expect(busy).toContain('aria-busy="true"')
    expect(busy).toContain('--lever-pull:1')
  })

  it('separates long inspector loops and centers the larger gear assembly', async () => {
    const html = await renderToString(createSSRApp(WorkshopTrim, { variant: 'rail' }))
    expect(html.match(/class="inspector-pipe-loop"/g)).toHaveLength(2)
    expect(html).toContain('translate(342 380) scale(1) translate(-848 -418)')
    expect(html).toContain('inspector-welcome-stack')
    expect(html).toContain('pipe-anchor smokestack-anchor')
    expect(html).toContain('x="794" y="349"')
  })

  it('moves both sets of scale numerals inward from the tick ring', async () => {
    for (const max of [300, 1500]) {
      const html = await renderToString(createSSRApp(InstrumentGauge, {
        label: 'Test', value: 0, max, unit: 'u',
      }))
      const positions = [...html.matchAll(/<text[^>]*x="([\d.-]+)"[^>]*y="([\d.-]+)"/g)].slice(0, 5)
      expect(positions).toHaveLength(5)
      for (const position of positions) {
        const radius = Math.hypot(Number(position[1]) - 72, Number(position[2]) - 69)
        expect(radius).toBeLessThanOrEqual(max > 1000 ? 26.1 : 29.1)
      }
    }
  })
})
