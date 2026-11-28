# AutoSim 2D — Autonomous Driving & Neuroevolution Sandbox

[![Live Demo](https://img.shields.io/badge/Live_Demo-GitHub_Pages-22d3ee?style=for-the-badge&logo=githubpages&logoColor=0b0f17)](https://ali0lo.github.io/auto-cars-virtual-world/)
[![Vanilla JS](https://img.shields.io/badge/Vanilla_JS-ES6+_Modules-F7DF1E?style=for-the-badge&logo=javascript&logoColor=0b0f17)](./src/main.js)
[![HTML5 Canvas](https://img.shields.io/badge/Renderer-HTML5_Canvas_2D-38bdf8?style=for-the-badge&logo=html5&logoColor=white)](./index.html)
[![Web Audio API](https://img.shields.io/badge/Audio-Web_Audio_Synth-34d399?style=for-the-badge)](./src/core/audio.js)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-Zero-2dd4bf?style=for-the-badge)](./index.html)

**Live Demo:** **[https://ali0lo.github.io/auto-cars-virtual-world/](https://ali0lo.github.io/auto-cars-virtual-world/)**

**AutoSim 2D** is a real-time 2D autonomous vehicle physics, neuroevolution, and head-to-head racing simulation built from scratch with **Vanilla JavaScript**, **HTML5 Canvas**, and the **Web Audio API**—with zero external libraries, frameworks, or build tools.

Watch a population of self-driving cars evolve continuous throttle, full-stop braking, and proportional steering across **seeded procedural circuits** and a **signalized 2.5D downtown street grid**, track multi-generation progress on the **Live Evolution Chart**, export/import `.json` champion brains, or jump behind the wheel to race your trained AI head-to-head.

---

## Key Features

### Dual World Environments
- **Procedural Track Mode (`src/world/world.js`):**
  - Deterministic **Mulberry32**-seeded centripetal Catmull-Rom closed-loop circuit generator producing varied straights, sweeping turns, and tight chicanes in CW or CCW directions.
  - Multi-stage geometric validation ensuring inner and outer borders never self-intersect, fold, or pinch opposite lanes too close together, alongside the hand-crafted `Default` circuit.
  - **1-Lap Mastery Auto-Rotate:** Automatically generates a new unseen circuit as soon as the leading AI completes 1 full lap, preventing track-shape memorization.
- **2.5D City Map Mode (`src/world/city.js`):**
  - A **5×5 two-lane urban street grid** enclosing 16 stylized city blocks with rounded sidewalk curbs, solid double-yellow centerlines, dashed white lane dividers, zebra crosswalks, 2.5D rooftop architecture, 3 landscaped parks, and a painted parking lot.
  - **Signalized NS / EW Intersections:** 25 staggered intersections cycling smoothly through `Green (6.0s)` → `Yellow (1.5s)` → `All-Red Clearance (0.5s)` with overhanging mast-arm signal heads, full-width painted stop bars, directional virtual stop-lines, swept red-light violation enforcement, and automatic stagnation-timer pausing while waiting at red lights.
  - **Live Radar Minimap:** Top-left spatial radar tracking road geometry, active circuit routes, moving NPCs, and Player/Leader/Rival positions.

### Atmospheric Day / Night Lighting
- Switch dynamically between crisp **Day Mode** and high-contrast **Night Mode**:
  - **128 viewport-culled streetlamps** casting warm-amber pools onto the city asphalt, deterministic lit building facade windows, rooftop neon trim, pulsing helipad beacons, and glowing neon track borders.
  - Dual tapered vehicle headlight beams and crimson brake/taillight halos rendered via **pre-baked offscreen canvas sprites** (`drawImage` + `'lighter'` blending)—achieving **zero `ctx.shadowBlur` overhead** and steady 60 FPS even at `5x` simulation speed.

### Live `[10, 8, 2]` Neural Network, Evolution Chart & JSON Portability
- **HiDPI Brain Visualizer (`src/ui/visualizer.js`):** Real-time bottom-right topology graph rendering signed connection weights (`+w` teal, `−w` coral), neuron bias rings, live `tanh` activations, `R1–R9` + `SPD` inputs, and signed `THR` / `STR` outputs.
- **Live Evolution Chart (`src/ui/chart.js`):** Compact HiDPI sparkline panel in the bottom-left corner plotting **All-Time Best** (dashed emerald), **Gen Best** (solid cyan + gradient fill), and **Gen Average** (slate-indigo) across the last 60 generations, complete with vertical dashed markers whenever Auto-Rotate switches procedural tracks.
- **JSON Brain Export & Import:** Download any trained champion brain as a portable `.json` snapshot (`{ version: 3, topology: [10, 8, 2], mode, generation, bestDistance, network }`) and re-import validated `.json` brains directly into **AI Evolution** or as the **AI Rival** in **Race AI Mode**.
- **Pure-Mutation Top-4 GA & Adaptive Plateau Escape:**
  - Uses **asexual cloning + Gaussian perturbation** weighted across the top 4 performers (`2` exact elites, `50%` fine-tuners, `35%` explorers, `13%` fresh random networks) and triggers **1.8× Boosted Mutation** after `5` stagnant generations.

### Moving NPC Traffic & Human vs. AI Race Mode
- **Spline-Following NPCs (`src/world/traffic.js`):** Spawns `2–12` configurable traffic vehicles that obey Red/Yellow stop-lines, queue cleanly in lanes, and award `+32m` shaped fitness bonuses per clean AI overtake.
- **Human vs. AI Race Mode:** Go wheel-to-wheel (`WASD` / `Arrow` keys) against your saved or imported `[10, 8, 2]` champion across `1–3` laps with a **`3 — 2 — 1 — GO!`** countdown, live signed meter gap HUD, `1.5s` crash/red-light respawn penalty, and checkered-flag summary modal.

### Zero-Asset Synthesized Web Audio
- **Procedural Sound Engine (`src/core/audio.js`):** Synthesizes speed-tracked dual-oscillator engine hum (auto-ducked at `5x` speed), resonant band-pass cornering tire screech, countdown beeps, ascending lap/victory arpeggios, collision thuds, and red-light warning buzzes using native Web Audio nodes.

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
│ 4. EVOLVE — Shaped Fitness, Live Telemetry & Pure-Mutation GA              │
│   • Fitness = Distance + (320 × Overtakes) + Speed/Centering/Alignment     │
│               − RedLightPenalty                                            │
│   • Top-4 asexual cloning + Gaussian mutation + 1.8× plateau escape boost  │
└────────────────────────────────────────────────────────────────────────────┘
```

### Repository Structure & Module Map

```text
auto-cars-virtual-world/
├── .github/workflows/pages.yml   # Automatic GitHub Pages deployment on push to main
├── index.html                    # Root entry point, HUD, Race bar, Chart & Brain canvases
├── styles/
│   └── main.css                  # Glassmorphic dark HUD, Day/Night themes & responsive layout
└── src/
    ├── main.js                   # Simulation loop, AI/Manual/Race flows, JSON I/O & HUD bindings
    ├── core/
    │   ├── car.js                # 2D vehicle dynamics, braking, collisions & car rendering
    │   ├── audio.js              # Zero-dependency Web Audio synthesizer
    │   └── utils.js              # Math, Mulberry32 PRNG, intersections & offscreen glow sprites
    ├── ai/
    │   ├── network.js            # [10, 8, 2] tanh neural network, cloning & Gaussian mutation
    │   └── sensor.js             # 9-ray 165° AABB-accelerated raycaster & stop-line sensing
    ├── world/
    │   ├── world.js              # Procedural Catmull-Rom track generator, validator & minimap
    │   ├── city.js               # 5×5 2.5D city map, NS/EW traffic signals & streetlamps
    │   └── traffic.js            # Spline-following NPC traffic manager & signal queuing
    └── ui/
        ├── visualizer.js         # Real-time HiDPI [10, 8, 2] neural network canvas renderer
        └── chart.js              # Rolling 60-generation HiDPI evolution sparkline chart
```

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

> **Automatic GitHub Pages Deployment:** Every push to `main` automatically deploys the root static site via [`.github/workflows/pages.yml`](./.github/workflows/pages.yml) with zero build step (ensure **Settings → Pages → Source** is set to **GitHub Actions**).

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
| **`Sensors` / `Show Brain` / `Show Chart`** | Show or hide raycast lines, the `[10, 8, 2]` brain panel, or the 60-gen evolution chart |
| **`Save` / `Discard` / `Export` / `Import JSON`** | Persist in `localStorage` or export/import portable `[10, 8, 2]` `.json` brain files |
