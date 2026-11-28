# AutoSim 2D — Autonomous Driving & Neuroevolution Sandbox

[![Vanilla JS](https://img.shields.io/badge/Vanilla_JS-ES6+_Modules-F7DF1E?style=flat-square&logo=javascript&logoColor=0b0f17)](./js/main.js)
[![HTML5 Canvas](https://img.shields.io/badge/Renderer-HTML5_Canvas_2D-38bdf8?style=flat-square&logo=html5&logoColor=white)](./index.html)
[![Web Audio API](https://img.shields.io/badge/Audio-Web_Audio_Synth-34d399?style=flat-square)](./js/audio.js)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-2dd4bf?style=flat-square)](./index.html)
[![Performance](https://img.shields.io/badge/Performance-60_FPS_@_5x_Sim-fbbf24?style=flat-square)](./js/main.js)

**AutoSim 2D** is a real-time 2D autonomous vehicle physics, neuroevolution, and head-to-head racing simulation built from scratch with **Vanilla JavaScript**, **HTML5 Canvas**, and the **Web Audio API**—with zero external libraries, frameworks, or build tools.

Watch a population of self-driving cars evolve continuous throttle, full-stop braking, and proportional steering across **seeded procedural circuits** and a **signalized 2.5D downtown street grid**, inspect the leading car's live `[10, 8, 2]` neural network at 60 FPS, or jump behind the wheel to race your trained champion brain head-to-head.

---

## Key Features

### Dual World Environments
- **Procedural Track Mode (`js/world.js`):**
  - Deterministic **Mulberry32**-seeded centripetal Catmull-Rom closed-loop circuit generator producing varied straights, sweeping turns, and tight chicanes in CW or CCW directions.
  - Multi-stage geometric validation ensuring inner and outer borders never self-intersect, fold, or pinch opposite lanes too close together, alongside the hand-crafted `Default` circuit.
  - **1-Lap Mastery Auto-Rotate:** Automatically generates a new unseen circuit as soon as the leading AI completes 1 full lap, preventing track-shape memorization.
- **2.5D City Map Mode (`js/city.js`):**
  - A **5×5 two-lane urban street grid** enclosing 16 stylized city blocks with rounded sidewalk curbs, solid double-yellow centerlines, dashed white lane dividers, zebra crosswalks, 2.5D rooftop architecture, 3 landscaped parks, and a painted parking lot.
  - **Signalized NS / EW Intersections:** 25 staggered intersections cycling smoothly through `Green (6.0s)` → `Yellow (1.5s)` → `All-Red Clearance (0.5s)` with overhanging mast-arm signal heads, full-width painted stop bars, directional virtual stop-lines, swept red-light violation enforcement, and automatic stagnation-timer pausing while waiting at red lights.
  - **Live Radar Minimap:** Top-left spatial radar tracking road geometry, active circuit routes, moving NPCs, and Player/Leader/Rival positions.

### Atmospheric Day / Night Lighting
- Switch dynamically between crisp **Day Mode** and high-contrast **Night Mode**:
  - **128 viewport-culled streetlamps** casting warm-amber pools onto the city asphalt, deterministic lit building facade windows, rooftop neon trim, pulsing helipad beacons, and glowing neon track borders.
  - Dual tapered vehicle headlight beams and crimson brake/taillight halos rendered via **pre-baked offscreen canvas sprites** (`drawImage` + `'lighter'` blending)—achieving **zero `ctx.shadowBlur` overhead** and steady 60 FPS even at `5x` simulation speed.

### Live `[10, 8, 2]` Neural Network & Neuroevolution
- **HiDPI Brain Visualizer (`js/visualizer.js`):** Real-time bottom-right topology graph rendering signed connection weights (`+w` teal, `−w` coral), neuron bias rings, live `tanh` activations, `R1–R9` + `SPD` inputs, and signed `THR` / `STR` outputs.
- **Pure-Mutation Top-4 GA & Adaptive Plateau Escape:**
  - Avoids destructive multi-parent weight crossover (which breaks hidden-neuron feature alignment in compact networks) in favor of **asexual cloning + Gaussian perturbation** weighted across the top 4 performers:
    - Top `2` exact elites (`0%` mutation)
    - `50%` low-sigma fine-tuners (`σ ∈ [0.05, 0.12]`)
    - `35%` medium-sigma explorers (`σ ∈ [0.20, 0.35]`)
    - `13%` fresh random networks
  - Automatically triggers **1.8× Boosted Mutation** after `5` stagnant generations and decays smoothly once a new distance record is set.

### Moving NPC Traffic & Clean Overtaking
- **Spline-Following NPCs (`js/traffic.js`):** Spawns `2–12` configurable traffic vehicles with zero-allocation in-place polygon/AABB updates.
- NPCs obey Red and stoppable Yellow intersection stop-lines, maintain safe following gaps in queued lanes, and award `+32m` shaped fitness bonuses for every clean AI overtake.

### Human vs. AI Race Mode
- Race wheel-to-wheel (`WASD` / `Arrow` keys) against your `localStorage`-saved champion brain (or session-best evolved brain, with a pre-tuned baseline rival fallback) across `1`, `2`, or `3` laps on any Track or City circuit.
- Features a standing-start **`3 — 2 — 1 — GO!`** countdown, a live top-center **Race Telemetry Bar** (lap counter, race clock, best lap split, and live signed meter gap), a `1.5s` crash/red-light respawn penalty with brief ghost-shield protection, and a checkered-flag summary modal.

### Zero-Asset Synthesized Web Audio
- **Procedural Sound Engine (`js/audio.js`):** Built entirely on native Web Audio oscillators, biquad filters, and a pre-generated white-noise buffer (no `.mp3` or `.wav` files):
  - **Engine Hum:** Dual triangle + sub-harmonic sawtooth oscillators through a speed-tracked low-pass filter—automatically ducked at `5x` simulation speed so fast training stays quiet.
  - **Tire Screech:** Resonant band-pass filtered noise triggered during high-speed hard cornering (`|steer| > 0.65` above `65%` max speed).
  - **Event SFX:** Tonal race countdown beeps, ascending major arpeggios on lap splits and race wins, low-pass collision thuds, and dual-pulse red-light warning buzzes.

---

## How It Works (Architecture)

### Sense → Think → Act → Evolve Loop

```text
┌────────────────────────────────────────────────────────────────────────────┐
│ 1. SENSE (60 Hz Physics Tick)                                              │
│   • 9 wide-angle raycasts (165° spread, 280px range) + AABB pre-filtering  │
│   • Detects track/curb borders, road obstacles, NPC polygons & directional │
│     active Red / late-Yellow virtual stop-lines                            │
│   • Normalized vehicle speed ratio: clamp(speed / maxSpeed, 0, 1)          │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ 2. THINK — Continuous [10, 8, 2] Feedforward Network                       │
│   • Inputs  (10): [R1, R2, R3, R4, R5, R6, R7, R8, R9, SPD] ∈ [0, 1]       │
│   • Hidden   (8): Dense layer with smooth tanh(Σ w·x − b) ∈ [−1, 1]        │
│   • Outputs  (2): [THR, STR] ∈ [−1, 1]                                     │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ 3. ACT — Continuous 2D Vehicle Dynamics                                    │
│   • THR < −0.20  → Active full-stop proportional braking down to 0 speed   │
│   • THR ≥ −0.20  → Smooth cruise target speed across [18%, 100%] maxSpeed  │
│   • STR ∈ [−1,1] → Speed-damped angular steering rate                      │
│   • Swept segment red-light check + polygon SAT/segment collision checks   │
└─────────────────────────────────────┬──────────────────────────────────────┘
                                      ▼
┌────────────────────────────────────────────────────────────────────────────┐
│ 4. EVOLVE — Shaped Fitness & Pure-Mutation Neuroevolution                  │
│   • Fitness = Distance + (320 × Overtakes) + Speed/Centering/Alignment     │
│               − RedLightPenalty                                            │
│   • Top-4 asexual cloning + Gaussian mutation + 1.8× plateau escape boost  │
└────────────────────────────────────────────────────────────────────────────┘
```

### Module Map (`js/`)

| Module | Responsibility |
| :--- | :--- |
| [`js/main.js`](./js/main.js) | Fixed-step simulation loop (`1x` / `2x` / `5x`), AI Evolution / Manual / Race AI state machines, neuroevolution scheduler, camera tracking, and HUD bindings. |
| [`js/car.js`](./js/car.js) | 2D vehicle dynamics, continuous throttle & full-stop braking, polygon collision detection, overtake tracking, stagnation windowing, and Day/Night car rendering. |
| [`js/sensor.js`](./js/sensor.js) | 9-ray (`165°`, `280px`) AABB-accelerated raycaster against curbs, user obstacles, moving NPCs, and directional intersection stop-lines. |
| [`js/network.js`](./js/network.js) | `[10, 8, 2]` `tanh` feedforward neural network with zero-allocation activation buffers, deep cloning, and selective Gaussian weight/bias mutation. |
| [`js/visualizer.js`](./js/visualizer.js) | HiDPI Canvas renderer for the live `[10, 8, 2]` neural network topology, signed edge weights, bias rings, and live I/O telemetry. |
| [`js/world.js`](./js/world.js) | Default circuit and seeded Mulberry32 Catmull-Rom procedural track generator, loop self-intersection validator, lap counter, obstacles, and Track Minimap. |
| [`js/city.js`](./js/city.js) | 5×5 2.5D `CityWorld` generator, staggered NS/EW traffic signal controller, swept red-light violation checks, streetlamps, buildings, parks, and City Minimap. |
| [`js/traffic.js`](./js/traffic.js) | `TrafficCar` and `TrafficManager` handling spline-following NPC traffic, signal stopping, lane queuing, and Night Mode halogen/taillight sprites. |
| [`js/audio.js`](./js/audio.js) | Zero-dependency Web Audio synthesizer for speed-tracked engine hum, cornering tire screech, countdown beeps, lap/win chimes, and collision/red-light SFX. |
| [`js/utils.js`](./js/utils.js) | Math utilities, Mulberry32 PRNG, Box-Muller Gaussian sampler, segment/polygon intersection routines, and offscreen radial/headlight glow sprite builders. |

---

## Quick Start

Because native ES6 modules (`<script type="module">`) run over HTTP(S) rather than `file://`, serve the repository root with any static file server:

```bash
# Clone the repository
git clone https://github.com/Ali0lo/auto-cars-virtual-world.git
cd auto-cars-virtual-world

# Option 1: Python 3 built-in HTTP server
python3 -m http.server 8000

# Option 2: Node.js static server
npx serve .
```

Then open **`http://localhost:8000`** in any modern browser.

> **Zero-Build Deployment (GitHub Pages):** This project requires no bundler, package install, or build step. Enable **GitHub Pages** directly from **Settings → Pages → Deploy from a branch (`main` / `root`)** to publish live immediately.

---

## Controls & HUD Reference

| Input / Control | Action |
| :--- | :--- |
| **`W` / `↑`** | Accelerate forward (Manual Drive & Race AI modes) |
| **`S` / `↓`** | Brake / Reverse (Manual Drive & Race AI modes) |
| **`A` `D` / `←` `→`** | Steer left / right |
| **`R`** | Reset car & traffic (Manual Drive) or restart race countdown (Race AI) |
| **`M` / `Sound` Button** | Toggle synthesized Web Audio effects on or mute (`AudioContext` unlocks lazily on first input) |
| **Mouse Left-Click (Road)** | Place or remove a static roadblock obstacle on any track or street |
| **Mouse Scroll Wheel** | Smoothly zoom camera in or out (`0.3×` – `2.4×`) |
| **`Track` \| `City`** | Switch world environment while preserving the evolved AI brain population |
| **`Day` \| `Night`** | Toggle daylight vs. Night Mode streetlamps, lit windows, neon trim & headlight cones |
| **`AI Evolution` \| `Manual Drive` \| `Race AI`** | Train a population of AI cars, free-roam manually, or race head-to-head against your best AI |
| **`1x` / `2x` / `5x` Speed** | Step physics multiple times per animation frame (`5x` auto-ducks continuous engine audio) |
| **`Save Best Brain` / `Discard Brain`** | Persist or clear the champion `[10, 8, 2]` network in browser `localStorage` |
