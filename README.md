# AutoSim 2D — Autonomous Car Neuroevolution Simulation

A fast, zero-dependency 2D autonomous driving simulation and racing sandbox built with **Vanilla JavaScript (ES6 Modules)** and **HTML5 Canvas**. Train self-driving cars across **Procedural Circuits** and a **2.5D Top-Down City Map**, toggle **Day / Night** lighting and working **Traffic Lights**, weave through moving **NPC Traffic**, and race head-to-head against your best trained AI in **Race AI Mode**.

---

## Features

- **Human vs. AI Race Mode:**
  - Go wheel-to-wheel (`WASD` / `Arrow` keys) against your saved `localStorage` champion or current session's best evolved `[10, 8, 2]` AI brain (with a pre-tuned baseline rival fallback) on any Track or City circuit, Day or Night.
  - Includes a `3 — 2 — 1 — GO!` standing-start countdown, a live top-center **Race HUD Bar** (lap counter, race timer, best lap split, and live signed meter gap `1st · +14.2m` / `2nd · -8.5m`), a `1.5s` crash respawn penalty with brief traffic ghost shield, dual cyan/amber Radar Minimap dots, live Rival Brain visualization, and a checkered-flag finish banner with instant **Rematch**.

- **Dual World Modes (`Track` | `City`) & Intersection Traffic Signals:**
  - **City Map Mode (`js/city.js`):** A 5×5 two-lane urban street grid enclosing 16 stylized city blocks with rounded sidewalk curbs, solid double-yellow centerlines, dashed white lane dividers, zebra crosswalks, 2.5D architectural buildings, 3 green parks, and a painted parking lot.
  - **Working R/Y/G Traffic Lights:** Staggered North–South and East–West intersection signals (`Green` → `Yellow` → `All-Red` clearance) with corner signal heads, painted/lit approach stop-lines, Night Mode asphalt glows, NPC stopping/queuing, directional AI stop-line raycasting, red-light violation enforcement, and paused stagnation timers while waiting at red lights.
  - **Procedural Track Mode (`js/world.js`):** Seeded Mulberry32 Catmull-Rom closed-loop track generator with strict geometric validation and **1-Lap Mastery Auto-Rotate** curriculum training.

- **Day / Night Lighting, Moving NPC Traffic & Radar Minimap:**
  - **Day / Night Mode:** Toggle dynamically between crisp daylight and atmospheric Night Mode featuring 128 pre-baked warm-amber streetlamp pools, deterministic lit building facade windows, commercial neon rooftop trim, pulsing helipad beacons, neon track borders, and high-contrast vehicle headlight cones (using pre-baked offscreen sprites with zero `ctx.shadowBlur`).
  - **Spline-Following NPCs (`js/traffic.js`):** Spawns `2`–`12` configurable NPC sedans that obey signals, queue cleanly, and award `+32m` fitness bonuses per clean AI overtake.

- **Continuous `[10, 8, 2]` Neural Network & Pure-Mutation GA:**
  - **Topology:** 9 sensor rays (`165°` spread, `280px` range) + normalized speed (`SPD`) → 8 `tanh` hidden neurons → continuous speed/full-stop braking (`THR`) and proportional steering (`STR`), rendered live at 60 FPS in the bottom-right **Brain Visualizer**.
  - **Top-4 Pure Cloning + Adaptive Plateau Escape:** Preserves top 2 elites (`0%` mutation), breeds fine-tuners (`50%`) and explorers (`35%`) via Gaussian perturbation alongside `13%` fresh random networks, and boosts mutation `sigma` by `1.8x` after 5 stagnant generations.

---

## Project Structure

```text
auto-cars-virtual-world/
├── index.html          # Viewport canvas, Race HUD bar, Minimap, Control HUD & Brain Visualizer
├── style.css           # Dark-glass UI, Day/Night themes, Race countdown/finish overlays & layout
├── README.md           # Project documentation
└── js/
    ├── main.js         # 60 FPS loop, AI Evolution / Manual / Race AI flows, GA & HUD bindings
    ├── city.js         # 5x5 2.5D CityWorld, R/Y/G traffic light controller, streetlamps & minimap
    ├── world.js        # Default + procedural Mulberry32 Catmull-Rom track generator & minimap
    ├── traffic.js      # Moving NPC TrafficCar & TrafficManager with signal queuing & night beams
    ├── car.js          # Vehicle physics, full-stop braking, rival styling, respawn & fitness
    ├── sensor.js       # 9-ray 165° raycasting sensor detecting curbs, obstacles, NPCs & stop-lines
    ├── network.js      # Continuous [10, 8, 2] tanh neural network, cloning & Gaussian mutation
    ├── visualizer.js   # HiDPI real-time [10, 8, 2] neural network graph renderer
    └── utils.js        # Math helpers, Mulberry32 PRNG, intersections & pre-baked glow sprites
```

---

## Running Locally

Because native ES6 modules (`<script type="module">`) require HTTP(S) rather than `file://`, serve the root folder with any static HTTP server:

```bash
# Option 1: Python 3 built-in server
python3 -m http.server 8000

# Option 2: Node npx serve
npx serve .
```

Then open **http://localhost:8000** in your browser.

---

## Controls & HUD Reference

| Input / Control | Action |
| :--- | :--- |
| **`Track` / `City`** | Switch between closed-loop race circuits and the 5×5 City Map |
| **`Day` / `Night`** | Toggle daylight vs Night Mode (streetlamps, headlight beams, neon & lit windows) |
| **`AI Evolution` / `Manual Drive` / `Race AI`** | Evolve 50+ AI cars, free-roam manually, or race head-to-head against your AI |
| **`W A S D` / `Arrow Keys`** | Drive in Manual Drive or Race AI mode (`R` resets car / restarts race) |
| **Target Race Laps (`1` / `2` / `3`)** | Configure race distance in Race AI mode |
| **Traffic Lights (City Mode)** | Toggle intersection R/Y/G traffic signals and directional stop-lines |
| **NPC Traffic / Count** | Toggle moving NPC traffic on/off and set count (`2` – `12`, default `6`) |
| **New Track / Default** | Generate a fresh seeded procedural circuit or restore Default in Track Mode |
| **Simulation Speed (`1x`/`2x`/`5x`)** | Step physics multiple times per frame while keeping 60 FPS rendering |
| **Sensors / Show Brain** | Toggle sensor raycast lines and the bottom-right `[10, 8, 2]` visualizer |
| **Save / Discard Brain** | Persist or clear the champion neural network in `localStorage` |
