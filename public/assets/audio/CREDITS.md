# Volcano audio sources

## underwater-bubbles.ogg

"Water.wav" by **Halion**, a submerged microphone recording of air pumped into water.

- Source: https://freesound.org/people/Halion/sounds/17341/
- Download: https://cdn.freesound.org/previews/17/17341_34454-hq.mp3
- License: [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)
- Changes: excerpt 2–33 s, 50 Hz high-pass, compression, limiting and Ogg Vorbis encoding. Crossfaded at runtime.

## chunky-explosion.ogg

"Chunky Explosion" by **Joth**.

- Source: https://opengameart.org/content/chunky-explosion
- Download: https://opengameart.org/sites/default/files/Chunky%20Explosion.mp3
- License: **CC0 1.0 Universal**
  https://creativecommons.org/publicdomain/zero/1.0/
- This is a designed explosion sound effect, NOT a volcano field recording.
- Changes: 23 Hz high-pass, final 0.3-second fade, Ogg Vorbis encoding.
  Runtime slowed playback, distance filtering and procedural bass layering.
- Used as the primary catastrophic opening impact; its original internal
  dynamics are retained instead of imposing a synthetic exponential decay.

## st-helens-blast.ogg

"Eruption of Mount St. Helens, heard from 140 miles away (filtered and amplified)"
by **Digifish / digifishmusic**, based on the recording by **DaveInCamas**.

- Source: https://freesound.org/people/digifishmusic/sounds/38224/
- Download and reviewed license: https://commons.wikimedia.org/wiki/File:Eruption_of_Mount_St._Helens,_heard_from_140_miles_away_(filtered_and_amplified).wav
- License: **Creative Commons Attribution 3.0 Unported**
  https://creativecommons.org/licenses/by/3.0/
- Changes: excerpt starting at 2.86 seconds, 4.3-second duration, 23 Hz high-pass,
  fade-in/out, Ogg Vorbis encoding. Runtime pitch adjustment, filtering,
  envelope modulation and layering with procedural pressure fronts.
- This is an actual distant eruption recording, not a close-range recording.
  No endorsement by the recordists is implied.

## volcano-ambience.ogg

"Volcano.wav" by **morganpurkis (Morgan Purkis)**.

- Source: https://freesound.org/people/morganpurkis/sounds/385098/
- Download: https://commons.wikimedia.org/wiki/File:385098_morganpurkis_volcano.ogg
- License: **CC0 1.0 Universal**
  https://creativecommons.org/publicdomain/zero/1.0/
- The creator describes this as artificially created distant volcano/lava
  ambience made with Audacity. It is NOT a field recording.
- Changes: original Commons Ogg retained; runtime loop crossfade, pitch
  adjustment, filtering, modulation and blending with procedural bass/roar.

## weather-rain.ogg

"230405 Rain heavy, concrete, trees, M10 ParaEM272s, Toronto 7am" by **TRP**.

- Source: https://freesound.org/people/TRP/sounds/717843/
- License: **CC0 1.0 Universal**
  https://creativecommons.org/publicdomain/zero/1.0/
- Taken from the public HQ preview; loudness-normalised and encoded as
  44.1 kHz stereo Ogg. A built-in-microphone rain recording was replaced
  because its broadband hiss read as static rather than rain.
- Changes: loudness normalisation (-22 LUFS), Ogg Vorbis encoding, runtime
  seamless loop crossfade. No synthetic rain noise is mixed over it.

## weather-blizzard.ogg

"Wind winter trees variable gusts 70km mono clean 77mel 190208" by **TRP**.

- Source: https://freesound.org/people/TRP/sounds/574565/
- License: **CC0 1.0 Universal**
  https://creativecommons.org/publicdomain/zero/1.0/
- An actual gusting wind recording (Neumann KMR82i). Taken from the public HQ
  preview, loudness-normalised and encoded as 44.1 kHz stereo Ogg.
- Changes: loudness normalisation, loop crossfade; runtime gain follows the
  wind parameter with a smooth ramp.

## weather-cold-wind.ogg

"R27-28-Big Cold Winter Wind" by **craigsmith**.

- Source: https://freesound.org/people/craigsmith/sounds/481148/
- License: **CC0 1.0 Universal**
  https://creativecommons.org/publicdomain/zero/1.0/
- Vendored for attribution completeness; **not currently routed** into the
  weather mixer. Kept alongside the blizzard bed for future layering.

## weather-thunder-1.ogg / weather-thunder-2.ogg

Actual thunder recordings, used as distance-delayed strike transients:

- "Short_Thunder_Mid" by **SholeColtis**,
  https://freesound.org/people/SholeColtis/sounds/683421/ — **CC0 1.0**
- "Thunder 08" by **Emulius**, https://freesound.org/people/Emulius/sounds/744723/ — **CC0 1.0**

Both taken from public HQ previews, loudness-normalised and encoded as
44.1 kHz stereo Ogg. Runtime panning and distance filtering are applied on
top; the recordings' own envelopes are preserved.

## volcano-roar.ogg

"NATDAval_Pyroclastic flow. The pines are blown away. Designed 2_EM" by
**newlocknew**.

- Source: https://freesound.org/people/newlocknew/sounds/674729/
- License: **Creative Commons Attribution 3.0 Unported**
  https://creativecommons.org/licenses/by/3.0/
- A designed pyroclastic-flow roar; loudness-normalised and encoded as
  44.1 kHz stereo Ogg with a 4-second loop crossfade.
- Routed only during eruption as the ongoing roar/rumble bed; formation keeps
  the Yasur tremor and the opening explosion keeps the St. Helens chain.

## volcano-rumble.ogg

"Volcano Mount Yasur, Tanna Island, from the bottom" by **felix.blume**.

- Source: https://freesound.org/people/felix.blume/sounds/663040/
- License: **CC0 1.0 Universal**
  https://creativecommons.org/publicdomain/zero/1.0/
- An actual field recording of sustained volcanic tremor and roar at an active
  vent. A 90-second window (from 4:00) is loudness-normalised and encoded as
  44.1 kHz stereo Ogg; the runtime loop crossfades a 4-second seam.
- Routed as the ongoing rumble bed during formation and eruption; it does not
  feed the opening explosion, which keeps the St. Helens / Joth blast chain.

All files are served locally; there are no runtime requests to external audio
services. Missing files remain silent rather than falling back to another
recording.
### Rift field

- `rift-rockfalls.ogg` — USGS Hawaiian Volcano Observatory, [Rockfalls and Sounds](https://www.usgs.gov/media/videos/rockfalls-and-sounds), Kīlauea summit, July 12, 2018 (public domain). Collapse rockfalls used to represent wall failure. Excerpt 7.4–31.4 s.
- `rift-fountains.ogg` — USGS Volcano Hazards Program, [Spattering at Fissure 17](https://www.usgs.gov/media/videos/kilauea-volcano-spattering-fissure-17), Kīlauea, May 18, 2018 (public domain). Magma and gas jetting, 6.6–30.6 s. Both USGS excerpts high-pass filtered, gain adjusted and encoded to Vorbis.
- `rift-break.ogg` — [Breaking Rock](https://opengameart.org/content/breaking-rock) by themightyglider, derived from SoundCollectah's Freesound 109360 (CC0). Gain reduced and re-encoded.
