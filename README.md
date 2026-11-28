# Wave Generator

**A Geode mod for Geometry Dash that generates a wave layout from an MP3 file directly inside the Level Editor.**

Made by **indogamer777** — *very cool mod*, as described.

![Wave Generator](logo.png)

## What it does

Open the Level Editor, press the **Wave Gen** button (top-left, under the back arrow), and the mod will:

1. Decode your MP3 (pure-[dr_mp3](https://github.com/mackron/dr_libs), no external tools needed)
2. Build an onset-strength envelope and detect the **BPM** (autocorrelation + octave correction + grid phase alignment)
3. Slice the song into a beat grid with per-beat energy values
4. Automatically place **speed portals** (1x → 3x/4x and back) at high-energy sections, capped by difficulty
5. Place a **wave portal**, the speed portals, and rhythm-synced **spike rows** that form a
   swaying, difficulty-scaled corridor — every object is placed straight into your open level
   with the editor's own object creation (so they're saved with the level).

## Features

- **In-editor GUI**: clean popup with an MP3 file picker and a difficulty selector
- **8 difficulties** — Easy, Medium, Hard, Harder, Insane, Easy Demon, Hard Demon, Extreme Demon —
  scaling corridor tightness (170u → 40u) and obstacle density (skip-heavy → half-beat barrage)
- **Automatic speed portals** synced to the song's energy sections
- **Beat-synced corridor**: the corridor sways gently; obstacles land *exactly* where the wave
  will be on each beat, because placement x-positions are integrated over the actual section speeds
- **Reproducible layouts** (fixed RNG seed) and an object-count safety cap
- Lightweight, modular C++23 codebase; no heavy dependencies (single vendored decoder header)

## Difficulty table

| Difficulty    | Corridor gap | Obstacle spacing | Off-beat spikes | Max auto speed |
|---------------|--------------|------------------|-----------------|----------------|
| Easy          | 170 u        | every 2 beats    | —               | 2x             |
| Medium        | 140 u        | every 1.5 beats  | rare            | 2x             |
| Hard          | 115 u        | every beat       | occasional      | 3x             |
| Harder        |  95 u        | every beat       | some            | 3x             |
| Insane        |  78 u        | every beat       | often           | 3x             |
| Easy Demon    |  62 u        | every beat       | frequent        | 4x             |
| Hard Demon    |  50 u        | every half-beat  | most beats      | 4x             |
| Extreme Demon |  40 u        | every half-beat  | relentless      | 4x             |

Rows are mostly spike pairs (a real corridor) with occasional single-side accents
(so even Easy has a corridor; about half of the rows force both sides, more on harder difficulties).

(1 block = 30 game units. Values live in `src/Difficulty.hpp` — tweak away.)

## Usage

1. Open any level in the **Level Editor**
2. Press **Wave Gen** under the back arrow
3. Press **Choose MP3...** and pick a song (e.g. a track you've legally exported as MP3)
4. Pick a difficulty
5. Press **Generate!**
6. Play-test, tweak the level, publish — it's your level layout now

Notes:
- Objects are placed with the editor's undo system bypassed (bulk placement), so a single
  Ctrl+Z won't scoop up the whole layout. Place on an empty level or a copy you can re-clear.
- Beat detection is heuristic. Straight-4/4 EDM/pop works great; swing and extreme rubato less so.
- Speed values (units/sec) and the whole difficulty table are centralized constants — see
  `src/WaveGenerator.cpp` and `src/Difficulty.hpp`.

## Downloading the mod (no tools required)

This repo has a GitHub Actions workflow that builds the mod automatically — no commands, no SDK install:

1. Go to the repo's **Actions** tab → **Build Geode Mod** (runs on every push and on pull requests; you can also hit **Run workflow**)
2. Open the latest run, wait for the five builds (Windows / macOS / iOS / Android32 / Android64) and the **Package builds** job to finish
3. Scroll to **Artifacts** and download **`wave-generator-geode`** — inside is a single
   `indogamer777.wave-generator.geode` containing all five platforms
4. Drop it into your Geometry Dash folder at `geode/mods/` and restart the game

## Building

Requires [Geode CLI](https://github.com/geode-sdk/cli) and the Geode SDK.

```sh
# Windows / macOS / Linux (matching your GD platform)
geode build
```

Or with plain CMake:

```sh
# Point GEODE_SDK at a clone of https://github.com/geode-sdk/geode
export GEODE_SDK=/path/to/geode
cmake -B build -DCMAKE_BUILD_TYPE=RelWithDebInfo   # add -DGEODE_TARGET_PLATFORM=Win64 when cross-compiling
cmake --build build --config RelWithDebInfo
```

The resulting `.geode` package can be installed with `geode install <package>.geode`.

### Verification status

- ✅ Configures cleanly with Geode **v6.0.0** and Geometry Dash **2.2091** bindings
  (bindings generated at build time; `geode project check` passes via the CLI).
- ✅ All four translation units compile for **Win64** against the real Geode SDK,
  cocos2d, and GD 2.2091 binding headers with no errors or warnings from mod sources.
- ✅ The generation pipeline (BPM detection, beat grid, corridor geometry, speed-portal
  placement, undo flags, object counts) is covered by a headless test harness.
- ⚠️ The GD object IDs in `src/ObjectIDs.hpp` (wave portal, speed portals, spikes, blocks)
  follow common GD 2.2 conventions but were **not verified against a running game** —
  if something shows up as the wrong object in-editor, fix the table there (it's the only place they live).
- ⚠️ Beat detection is onset-autocorrelation heuristic — works best on straight 4/4 electronic/pop tracks.

## Object IDs used

| Purpose      | ID  |
|--------------|-----|
| Spike        | 1   |
| Block        | 2   |
| Wave portal  | 299 |
| Speed 0.5x   | 200 |
| Speed 1x     | 201 |
| Speed 2x     | 202 |
| Speed 3x     | 203 |
| Speed 4x     | 133 |

(All in `src/ObjectIDs.hpp`.)

## Project layout

```
src/
  main.cpp          editor hook + "Wave Gen" button
  WaveGenPopup.*    popup UI (file picker, difficulty selector, generate)
  WaveGenerator.*   layout synthesis + placement into the editor level
  BeatAnalyzer.*    MP3 decode, onset envelope, BPM detection, beat grid
  Difficulty.hpp    difficulty table (corridor, density, speed cap)
  ObjectIDs.hpp     GD object ID constants
third_party/
  dr_mp3.h          vendored single-header MP3 decoder (public domain / MIT-0)
```

## License

MIT — see [LICENSE](LICENSE). `dr_mp3.h` is public domain / MIT-0 (see `third_party/dr_mp3.LICENSE`).
