# Columbia River field site

Select **Columbia River** in Survey charts and press **Form**. The initial
view is north up. The boundary overlay includes the 49th parallel and a
generalized maritime boundary through Haro Strait and Juan de Fuca Strait.
It fades near the ground and along rivers. Three pulses stand in for many eruptions: early Imnaha
flows, widespread Grande Ronde flooding and renewed Wanapum flooding.
The first 72 seconds compress the eruptions. The next 36 seconds show
burial by sediment, uplift, river incision, ice advance, repeated outburst
floods and ice retreat. **Erupt** replays the last footprint as a hypothetical
extra pulse over the later landscape. Its cooled cap remains above the
sediment until **Form** or **Reset**. Replays reuse that cap.

The focus is the northern Columbia River Basalt Group, not all western
Washington basalts. The regional view omits the southern Steens centre
and later minor eruptions.

## Map and interpretation

- [Dalton et al. (2023), NADI-1](https://doi.org/10.5281/zenodo.8161764)
  ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)): optimal ice
  margins from 19–12 thousand calendar years ago, cropped and rasterized.
  `columbia-ice.png` stores interpolated arrival, retreat and an illustrative
  ice surface estimated from valley elevations and distance inside the margin.
  The animation compresses each location to one glacial episode. It does
  not resolve local readvances or reconstruct measured ice thickness.
  The wider 70 km terrain tile includes Vancouver Island and surrounding
  straits; the flood fields retain their original central 56 km footprint.
- [Natural Earth 1:10m land](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-land/)
  supplies the northern shoreline where elevation tiles lack marine depths.
  Johnstone Strait and Discovery Passage are widened to keep Vancouver
  Island separated from the mainland at regional mesh resolution.

- [USGS field guide, figure 1, PDF page 16](https://pubs.usgs.gov/sir/2017/5022/n/sir20175022n.pdf):
  the colored province polygon supplies the cumulative footprint. Small
  gaps under labels and linework are closed, including the trans-arc route.
  The map is not a survey of the ancient land surface.
- [USGS stratigraphy](https://or.water.usgs.gov/projs_dir/crbg/background.html)
  and [Washington Geological Survey](https://wa100.dnr.wa.gov/columbia-basin/flood-basalts):
  sequence, eastern feeder systems and long-distance western transport.
  The NNW traces are representative segments, not mapped individual dikes.
- [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen,
  Terrarium, zoom 7) provide modern regional relief as a starting point.
  Registration to the plate is approximate. The reconstruction smooths
  and lowers the ranges, replaces the basin with a west-sloping lowland
  and generalizes the Pacific shoreline. Vertical relief and layer
  thicknesses are exaggerated. Scene distances are compressed; ordinary
  local vent parameters are not historical measurements.
- Modern state boundaries come from shared edges of [US county polygons](https://github.com/plotly/datasets/blob/master/geojson-counties-fips.json).
  [Natural Earth rivers](https://www.naturalearthdata.com/downloads/10m-physical-vectors/10m-rivers-lake-centerlines/)
  guide incision; the estuary is interpolated. The geography texture stores
  border distance, channel distance, modern elevation and the softened
  contact between weathered plateau and surrounding terrain.
- [Ice Age Floods National Geologic Trail](https://www.nps.gov/iafl/index.htm):
  a tongue of ice blocked the Clark Fork, impounding river and meltwater.
  Three fill-and-release cycles summarize many ice-dam failures. The
  `columbia-missoula.png` channels store travel time along connected
  spillways, relative inundation and the upstream lake mask. Alpha encodes
  sediment stripping and deeper bedrock incision. Flooding alone leaves
  some loess in place, especially in the Pasco Basin. The strongest scour
  re-exposes the cooled basalt material. Grand Coulee, Moses Coulee and
  the Palouse canyon have exaggerated cross sections, with steps at Dry
  Falls and Palouse Falls. Wallula Gap and the Columbia River Gorge narrow
  along the pre-existing river, which predates the floods. Modern relief
  constrains the schematic lake and flood widths. The animation exaggerates
  the interval between breach and downstream arrival; it does not simulate
  hydraulic pressures or reconstruct individual discharges. Grand Coulee,
  Moses Coulee and Cheney–Palouse routes are schematic.
- [Washington Geological Survey](https://wa100.dnr.wa.gov/puget-lowland/how-did-the-puget-lowland-form)
  and [USGS Open-File Report 81-370](https://pubs.usgs.gov/of/1981/0370/report.pdf):
  ice and subglacial water excavate the Puget Lowland. The Juan de Fuca lobe
  retreats first. Meltwater lakes occupy the southern troughs before marine
  water enters through Admiralty Inlet. The pale lake phase summarizes lakes
  Russell and Bretz rather than reconstructing their individual shorelines
  or postglacial rebound. The regional ocean shader uses the same channel
  field as terrain displacement. Here it encodes sea-connected bathymetry
  from zoom 9 Terrain Tiles. The narrowest inlets are widened for visibility.

Run `python3 scripts/columbia.py` from the project root after `npm install` with the dependencies
listed in its header to regenerate `public/assets/dem/columbia*`. The script
checks connectivity to the basin and ocean. The three PNG channels encode
relative least-cost travel times within illustrative subsets of the mapped
province. Values 0–235 mean arrival, 255 means outside the episode. The
shader animates these fields without running a regional solver per frame.
Neither the intervals nor the inferred fronts constitute dated flow maps.
The script calls `scripts/columbia-fractures.ts` to bake slot depth, bank
height and feeder strength from the same joint network as the live vents.
Dry splays deform the terrain but do not initiate flow.
