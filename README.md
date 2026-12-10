# Vulcan — Volcano Simulator

A photoreal, single-page volcanology field station built with **Vue 3** and **three.js**. Choose a volcano archetype and a site, tune the magma and plumbing, watch the edifice form in a compressed geological time-lapse, then trigger an eruption and read the resulting field report.

No backend, no build step at runtime — just WebGL2.

![Vulcan eruption](docs/hero-eruption.jpg)

## Why this exists

Vulcan doubles as a capability demo. The station — scene, UI, tests and docs — was built in the [OpenCode](https://opencode.ai/) harness, and every model call ran fully locally on open-weights models: **Qwen4** served with **ninfer** on an RTX 4090 with 128 GB of RAM, with no hosted model in the loop. Some of the surface textures were generated with [Gamelabs Studio](https://gamelabstudio.co/tools/ai-game-asset-generator) through its [MCP server](https://github.com/macuseri686/gamelab-studio-mcp).

## Highlights

- **Eight volcano archetypes** — stratovolcano, shield, caldera, cinder cone, fissure field, lava dome, submarine volcano and maar/tuff ring, each with its own formation sequence and eruption behaviour.
- **Seven field sites** — open ocean, mountain arc, fault line, rift zone, coastal plain, glacier and caldera basin, built on real elevation windows and land-cover data.
- **A geological time-lapse** — lava pools, streams, cools, turns to stone and dissolves back into the growing cone while forest retreats, snow recovers and the terrain settles on its surveyed final shape.
- **Eruption physics you can read** — silica, temperature, volatiles, crystals, chamber pressure, conduit and water drive VEI, column height, mass rate, lava effusion and runout.
- **Full hazard suite** — crater excavation, lava flows and lakes, ash plumes, fountains, ballistic ejecta, pyroclastic density currents, lightning, ash fall, contact steam and drainage-routed lahars.
- **A paper field report** — the eruption files a derived observation record with VEI, plume height, mass rate, lava volume, runout and a hazard assessment.
- **Cinematic instruments** — brass-and-bakelite console, perspective lever, analogue gauges, auto-orbit, free camera, adaptive resolution and synthesized eruption audio.

## Screenshots

| A lahar following a drainage valley | A stratovolcano erupting on the glacier |
| --- | --- |
| ![Lahar](docs/lahar-valley.jpg) | ![Glacier eruption](docs/glacier-eruption.jpg) |

## Quick start

Requirements: **Node.js 20+** and a desktop-class WebGL2 browser.

```bash
npm install
npm run dev        # Vite prints the local URL (normally http://localhost:5173)
```

Production build and checks:

```bash
npm run build      # production bundle in dist/
npm run typecheck  # vue-tsc --noEmit
npm test           # vitest
```

The vendored textures, HDRIs, terrain windows, trees and audio live in `public/assets/`, so a fresh clone runs without network access. The fetch scripts in `scripts/` can regenerate them if needed.

## Using the station

| Control | Action |
| --- | --- |
| Inspector drawer | Choose one of eight volcano archetypes and review its classification |
| Survey charts | Choose the environment from illustrated site thumbnails |
| Parameter rack | Tune silica, temperature, volatiles, crystals, pressure, conduit, water, supply and wind |
| **FORM** | Build the edifice in a compressed ~72 s sequence |
| **ERUPT** | Open the vent and run the eruption |
| **RESET** | Clear the edifice, deposits and chamber |
| **Inspector** | Show or hide the instrument rack |
| **Sound** | Toggle synthesized audio (on by default; the welcome button unlocks playback) |
| **View** | Auto-orbit, free camera, time of day, render quality and adaptive resolution |
| **Guide** | Field guide, keyboard shortcuts and credits |

Drag to orbit, scroll to zoom and right-drag to pan. Outside free-camera mode the shortcuts are `F` form, `E` erupt, `R` reset and `Esc` close overlays. Press `C` for free camera: `WASD` moves horizontally, `Q`/`E` down/up and `Shift` moves faster.

Conditions are locked while formation or an eruption is playing. Loading an archetype also moves the site to that volcano's characteristic ground — a shield to the open ocean, a fissure swarm to a rift, a maar to a basalt plateau.

## How the simulation works

The model is deliberately **reduced-order and educational**: behaviour is plausible and internally consistent, not a predictive geophysical simulation.

- `src/sim/terrainMath.ts`, `src/sim/dem.ts` — analytic volcanic fields blended with real elevation windows, plus type-specific formation stages: spreading shields, collapsing calderas, excavated maars and fissure swarms.
- `src/sim/physics.ts` — silica and temperature set viscosity; volatiles, crystals and pressure set explosivity; those drive column height, mass rate, lava rate, runout, ash volume and the hazard list.
- `src/sim/lahar.ts` — snowmelt lahars routed by steepest descent with momentum, shallow-rise tolerance, pond-and-spill and visited-cell loop prevention, independent of the lava paths.
- `src/three/terrain.ts` — splat shader over the analytic field: authored volcanic palette (basalt → weathered lava → scoria → tuff), snow line with rock breakout, ash and heat tinting, normal detail and permanent lava-stone footprints.
- `src/three/formation.ts` — the formation time-lapse: flow episodes, pooling, cooling, black crusts, dissolution, fumaroles, clasts and stage events.
- `src/three/plume.ts`, `src/three/smokeVolume.ts` — depth-sorted volumetric ash billows with a bounded instance budget and atmospheric fog.
- `src/three/lava.ts`, `src/three/lavaSurface.ts` — terrain-conforming lava, lakes, lahars and spray with cooling, heat and snow-melt masks.
- `src/three/effects.ts`, `src/three/blastCloud.ts` — opening blast cloud, ash fall, ballistic debris, fountains, pyroclastic particles and lightning.
- `src/three/VolcanoScene.ts` — camera staging, sun and sky, cloud deck, sequencing, fog, post FX and telemetry.
- `src/components/` and `src/steampunk.css` / `src/workspace.css` — the skeuomorphic console, dialogs and field report.

## Project layout

```text
src/
  sim/          physical model, terrain math, DEM/land-cover data, store
  three/        scene, terrain, lava, plume, effects, camera, audio visuals
  components/   Vue UI: inspector, instruments, dialogs, field report
  lib/          shared utilities, audio, noise, icons
scripts/        asset, DEM, crater and land-cover fetchers
public/assets/  vendored textures, HDRIs, DEM windows, trees, audio
docs/           README screenshots
```

## Assets and attribution

Textures and HDRIs are CC0 from [Poly Haven](https://polyhaven.com), vendored into `public/assets/` by `scripts/fetch-assets.mjs`. Six sites use NASA SRTM elevation data resampled into local 70 km terrain windows, including the Kenya Rift and Hawaiʻi's south coast; open-ocean bathymetry is procedural. The ESA WorldCover 2021 classification determines where forest, grass, bare ground and mapped water appear. Individual trees and streams are procedurally placed within that landscape, not surveyed positions.

Land-cover attribution: © ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium. Licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Zanaga et al., *ESA WorldCover 10 m 2021 v200*, [doi:10.5281/zenodo.7254221](https://doi.org/10.5281/zenodo.7254221).

The camera-local forest uses CC0 [Tevy](https://tevy.dev/models) Norway spruce, Scots pine, umbrella acacia and sugar maple models with their authored LODs. Tree placement and stand density are illustrative approximations. Forest-floor albedo is [Forest Ground 01](https://polyhaven.com/a/forrest_ground_01) from Poly Haven, CC0.

Audio: Digifish / DaveInCamas (CC BY 3.0, modified); Morgan Purkis and Joth (CC0). Full sources, changes and licenses are listed in `public/assets/audio/CREDITS.md`.

Formation is informed by USGS descriptions of [composite volcanoes and calderas](https://pubs.usgs.gov/gip/volc/types.html) and the [East African Rift](https://www.usgs.gov/publications/seismicity-earth-1900-2013-east-african-rift). Terrain fragments, fluid effects and vegetation are visual approximations, not a predictive model.

## Development aids

In dev builds the scene exposes `window.__vulcan = { scene, snap, actions, state }` and accepts URL parameters for deterministic, headless captures:

```text
?boot=1                  boot straight into the station
?adv=9                   fast-forward 9 s of formation
?settle=8                settle the initial camera without forming
?erupt=1&adv2=12         then erupt and fast-forward 12 s
?turbo=1                 skip GPU work while fast-forwarding
?kind=cinder             preselect an archetype
?env=rift                preselect a site (overrides the specimen's own)
?dbg=1                   log eruption framing and plume uniforms
```

Example — the aftermath record:

```text
http://localhost:5173/?boot=1&adv=9&erupt=1&adv2=44&turbo=1
```

## Notes

- The station is designed for a desktop-class WebGL2 browser at roughly 1280 × 760 and up; below that the instrument rack scrolls.
- Adaptive resolution lowers render scale after sustained slow frames and restores it when there is headroom. It does not guarantee 60 FPS.
- The simulation compresses geological and eruption timescales for observation. It is a visual and educational model, not a hazard-forecasting tool.
