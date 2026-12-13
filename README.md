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
- **Day, night and weather** — 24-hour sun/moon lighting, photographic HDR sky/probe blending, temperature-driven lava bounce lights, rolling volumetric fog, snowstorms and thunderstorms with rain and visible cloud-to-ground lightning.

The pressure and magma-temperature dials follow live formation episodes, visible lava-front advance, molten-jet discharge pulses and the actual opening blast. Pressure charges and vents quickly; the temperature probe has slower thermal inertia, tracks fresh hot magma and eases down during cooling. These are illustrative chamber readings driven by scene activity, not a separate fluid-dynamics solver or the cooled surface temperature of lava.

## Rendering controls and limits

Open **View** to change the time (00:00–23:54), weather, atmosphere density and tint at any point, including during formation and eruptions. Use free camera for close-ground inspection; movement slows near the ground.

Glacial Highlands starts with snowfall; Mountain Arc (the Nisqually Valley/Mount Rainier terrain window in rainy western Washington) starts with thunderstorms. Changing sites restores that site's weather preset; View can override it. Precipitation falls through world-space volumes, is occluded by live terrain, and shrinks with distance. Storms also close the sky, suppress sunlight and add world-fixed cloud banks and distant precipitation curtains.

Rain also collects on the observatory glass: softly blurred condensation around the viewport and the **outside** of instrument panels, merging beads, refracting droplets and descending trails. All glass effects are rendered behind the HTML interface and fade away after rain stops; reduced-motion preferences disable sliding. The live-scene normal-map technique is inspired by [Lucas Bebber’s Rain & Water Effect Experiments for Codrops](https://tympanus.net/codrops/2015/11/04/rain-water-effect-experiments/), implemented here without the demo’s image assets or dependencies.

Snowstorms fade in refractive ice, concentrated in the corners: overlapping dendritic crystals with recursively branching, feathery needles, leaving the center clear and the controls untouched. Crystal-height normals distort the live scene with subtle prismatic dispersion and icy edge reflections. The frost mask is calculated offscreen in small slices, then published complete and faded in as a whole—never visibly painted around the perimeter. Snow retains the dark vignette, and the ice thaws smoothly when the weather changes.

Weather audio adds stereo rain and surface patter, distance-delayed rolling thunder synchronized to lightning, and gusting blizzard wind. It shares the **Sound** toggle and browser audio unlock, fades with weather changes, and stops when muted or the tab is hidden. These weather sounds are synthesized locally; no additional recordings are downloaded.

- HDR effects run in a half-float linear buffer before tone mapping: depth-aware volumetric haze with sun-shadow-map sampling, screen-space contact shadows, occluded solar shafts/flares and heat shimmer following hot lava routes.
- Sun and moon use filtered dynamic shadow maps. Terrain, trees, rock ejecta, molten clots and local ground relief cast shadows. Tiny sprite particles do not cast individual shadows; lava illumination uses bounded point-light approximations, not emissive global illumination.
- Cinematic/High add a camera-local displaced rock mesh (6,240 vertices), rebuilt against the live surface. Density concentrates near the camera and increases around sampled curvature. It fades out over vegetation/snow and at orbit altitude; Balanced disables it.
- Water uses a floating-point signed shore/depth field, shared swell displacement and normals, sky reflections, depth absorption, shoreward surf and wet beach materials. A bounded coastal mesh refines the waterline without raised bank ribbons. Tsunamis share the ocean surface, with drawdown, trailing crests, shallow-water amplification and breaking-only spray; this is a visual approximation, not a hydrodynamic inundation model.
- Offshore swells use irregular, curved wave groups rather than uniform crossed sine bands. Pixel-footprint filtering suppresses unresolved waves/ripples and broadens sun glitter during zoom/orbit to limit moiré. Whitecaps are sparse, aerated crest foam that dims toward grey from directly overhead instead of reading as white paint. DEM coastlines interpolate a smoothed signed contour through the land/sea transition, avoiding staircase edges from abruptly deep ocean cells; this coastal interpolation is an approximation, not additional survey detail.
- **WebGL2 limitations:** no hardware tessellation/control/evaluation shaders or hardware ray tracing. The local refinement and depth-buffer contact rays are compatible alternatives, not those features. Detail relief is procedural and visual, not part of the physical flow-routing field. Weather is an illustrative effect, not a meteorological simulation; shimmer uses temperature-weighted flow proxies rather than a fluid simulation of hot air.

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

Drag to orbit, scroll to zoom and right-drag to pan. Outside free-camera mode the shortcuts are `F` form, `E` erupt, `R` reset and `Esc` close overlays. Press `C` for free camera: drag to look around in place, `WASD` moves horizontally, `Q`/`E` down/up and `Shift` moves faster.

On Open Ocean, Submarine Volcano and Fissure Field start with **View → Follow submerged vent** enabled. Uncheck it for an above-water overview, or use the free camera to cross the waterline manually.

Fault Line uses the Parkfield segment of the San Andreas (UCERF3 section 32, via the [GEM Global Active Faults Database](https://github.com/GEMScienceTools/gem-global-active-faults)). The survey centre and fissure strike follow this regional trace; small joints and branches are simulated. After changing a survey window, regenerate its sky-visibility map with `npm run bake:ao -- fault` (omit the site name to bake all seven).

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

Terrain reads surveyed vegetation fractions per fragment instead of baking
material borders onto the radial mesh. Cooled-rock albedo, normals and scalar
maps share randomized patch sampling with stable mip gradients; enlarged
landscape-scale fractures and independent broad weathering suppress repeated
texture grids. The displacement map adds near-field bump relief, not changes
to the surveyed DEM or flow-routing geometry. Tsunami trains begin at the
nearest sampled waterline and retain a visible offshore water face, with
breaking foam restricted to shallow water.
Steep coastal faces use the actual rendered surface orientation for texture
projection. A moving, locally refined ocean patch resolves the tsunami's
taller asymmetric crest independently of the coarse horizon grid; its height
is visually exaggerated and still capped by local water depth.
Photographic UVs remain unwarped to avoid folded coordinates and dragged
texels; randomized patches handle repetition instead. Ash, grass, sand and
camera-local rock relief also use side projections rather than top-down-only
mapping. The tsunami's narrow crest carries broken aerated foam.

Textures and HDRIs are CC0 from [Poly Haven](https://polyhaven.com) and [ambientCG](https://ambientcg.com), vendored into `public/assets/` by `scripts/fetch-assets.mjs`. Bare cooled lava uses ambientCG's Rock 035 color, normal, roughness, ambient-occlusion and displacement maps; the full source list is in `public/assets/CREDITS.md`. Six sites use NASA SRTM elevation data resampled into local 70 km terrain windows, including the Kenya Rift and Hawaiʻi's south coast; open-ocean bathymetry is procedural. The ESA WorldCover 2021 classification determines where forest, grass, bare ground and mapped water appear. Individual trees and streams are procedurally placed within that landscape, not surveyed positions.

Land-cover attribution: © ESA WorldCover project / Contains modified Copernicus Sentinel data (2021) processed by the ESA WorldCover consortium. Licensed [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Zanaga et al., *ESA WorldCover 10 m 2021 v200*, [doi:10.5281/zenodo.7254221](https://doi.org/10.5281/zenodo.7254221).

The camera-local forest uses CC0 [Tevy](https://tevy.dev/models) Norway spruce, Scots pine, umbrella acacia and sugar maple models with their authored LODs. Closed canopy follows mapped tree cover; grass and shrubland carry sparser climate-thinned trees. Far billboards grow slightly with viewing distance so woodland keeps a readable silhouette at survey scale. Tree placement and stand density are illustrative approximations. Forest-floor albedo is [Forest Ground 01](https://polyhaven.com/a/forrest_ground_01) from Poly Haven, CC0.

Audio: existing field recordings — heavy rain and gusting blizzard wind by TRP (CC0), thunder by SholeColtis and Emulius (CC0), cold wind by craigsmith, sustained Mount Yasur tremor by felix.blume, pyroclastic-flow roar by newlocknew and volcano ambience by morganpurkis (CC0 / CC BY 3.0) — plus the Mount St. Helens blast by Digifish / DaveInCamas (CC BY 3.0, modified) and Joth's explosion (CC0). Full sources, changes and licenses are listed in `public/assets/audio/CREDITS.md`.

Formation is informed by USGS descriptions of [composite volcanoes and calderas](https://pubs.usgs.gov/gip/volc/types.html) and the [East African Rift](https://www.usgs.gov/publications/seismicity-earth-1900-2013-east-african-rift). The fissure field follows the [USGS rift eruption sequence](https://www.usgs.gov/news/volcano-watch-getting-rift-zone-why-and-how-they-erupt): shallow subsidence, staggered curtains of fire, then sustained fountains at a few vents. The rupture layout is illustrative, with widened openings for visibility at survey distance. Terrain fragments, fluid effects and vegetation are visual approximations, not a predictive model.

Fissure discharge is a field-wide mean. At the default 87 m³/s for 12 hours the budget is 3.76 million m³. Longer-lived outlets receive a larger share. The outlook divides the dominant share by an assumed channel width and 3.5 m average deposit thickness, subject to a rate limit. The field report measures the longest rendered channel along its bends. Shallow depressions may overflow; deeper basins and water contact can shorten a route. The visible lava is not a volume-conserving fluid simulation.

The silicic caldera uses staged ash vents, continuous ring-fault subsidence
and sustained ground-hugging currents, without floating roof wedges, rim
lava fountains or an automatic lava lake. Its offset, elongated, lobate rim
shares a footprint with vents and vegetation clearing: the freshly collapsed
interior stays bare while surviving forest remains outside. See [caldera sequence and USGS
sources](docs/caldera-sequence.md) for its geological basis and limitations.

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
