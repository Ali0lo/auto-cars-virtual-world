# AutoSim 2D — Autonomous Car Neuroevolution Simulation

A fast, zero-dependency 2D autonomous driving simulation built with **Vanilla JavaScript (ES6 Modules)** and **HTML5 Canvas**. Watch a population of self-driving cars evolve from scratch across procedural closed-loop circuits using raycast sensors, a continuous `[10, 8, 2]` feedforward neural network, pure-mutation neuroevolution with adaptive plateau escape, mastery-based curriculum rotation, and a live neural network visualizer.

---

## Features

- **Procedural Closed-Loop Track Generator & Mastery Curriculum:**
  - **Seeded PRNG (`mulberry32`):** Generates reproducible closed-loop Catmull-Rom circuits (`Track #4821`) from 10–14 radial control points in randomized clockwise/counter-clockwise directions, mixing straights, sweeping turns, and chicanes.
  - **Strict Geometric Validation:** Automatically verifies zero inner/outer border self-intersections, zero border crossings, and minimum non-local lane clearance before accepting a loop, while keeping the hand-crafted `Default` circuit one click away.
  - **1-Lap Mastery Auto-Rotate:** Switching tracks preserves all evolved neural networks and generation count. Enabling **Auto-Rotate (1-Lap Mastery)** transfers the evolved brains to a brand-new unseen random circuit as soon as the leading car completes **1 full lap**.
  - **Interactive Obstacles:** Click anywhere on the road to place or remove static rectangular obstacles in real time.

- **Continuous `[10, 8, 2]` Neural Network & Simplified AI Speed Control:**
  - **10 Inputs:** 9 forward/peripheral distance rays (`165°` spread, `280px` range) + normalized vehicle speed (`SPD`).
  - **8 Hidden Neurons:** Smooth `tanh` activation layer.
  - **2 Continuous Outputs:** Continuous target-speed throttle mapped to `[0.15, 1.0]` (`THR`, from slow cornering speed to full straightaway throttle with no reverse stalling in AI mode) and proportional steering (`STR` in `[-1, 1]`). Full reverse remains enabled in Manual Drive mode.

- **Pure-Mutation Neuroevolution & Adaptive Plateau Escape:**
  - **Top-4 Asexual Cloning (No Destructive Crossover):** Preserves hidden-layer feature alignment by keeping the top 2 brains untouched (`0%` mutation) and cloning offspring from the top 4 performers (weighted toward `#1` and `#2`): `50%` low-noise fine-tuners (`sigma 0.05–0.12`), `35%` medium-noise explorers (`sigma 0.20–0.35`), and `13%` fresh random networks.
  - **Adaptive Plateau Escape:** Tracks consecutive stagnant generations; if `All-Time Best` isn't beaten for 5 generations, automatically boosts mutation `sigma` by `1.8x`, expands the explorer share, and displays a `Boosted Mutation` badge in the HUD until a new record is set.
  - **Shaped Fitness & Stagnation Auto-Advance:** Driven by max unwrapped centerline progress, plus compact tie-breakers for speed, centerline adherence, and tangent alignment, with automatic retirement of stalled cars (`< 2.0m` progress over `2.5s`).

- **Real-Time Neural Network Visualizer (`#brain-panel`):**
  - HiDPI (`devicePixelRatio`-scaled) bottom-right overlay rendering the leading car's `[10, 8, 2]` network at 60 FPS without per-frame array allocations.
  - Color-coded weights and bias rings (cyan/emerald positive, coral/red negative), live node activation glow, input labels (`R1`–`R9`, `SPD`), and signed output readouts (`THR`, `STR`).
  - Collapsible via the HUD **Show Brain** toggle and dims automatically with a `Manual Override` badge in Manual Drive mode.

---

## Project Structure

```text
auto-cars-virtual-world/
├── index.html          # Fullscreen simulation canvas, top-right HUD, and bottom-right brain overlay
├── style.css           # Minimalist dark-glass UI styling and non-overlapping viewport layout
├── README.md           # Project documentation
└── js/
    ├── main.js         # 60 FPS loop, pure-mutation GA, adaptive boost, 1-lap mastery & HUD bindings
    ├── world.js        # Default + procedural Mulberry32 Catmull-Rom track generator, laps & obstacles
    ├── car.js          # Continuous [0.15, 1.0] AI speed control, manual reverse, hitboxes & fitness
    ├── sensor.js       # 9-ray 165° raycasting distance sensor with AABB segment fast-rejection
    ├── network.js      # Continuous [10, 8, 2] tanh neural network, cloning & Gaussian mutation
    ├── visualizer.js   # HiDPI real-time [10, 8, 2] neural network graph renderer
    └── utils.js        # Math helpers (lerp, clamp, Mulberry32 PRNG, Gaussian, polygon intersections)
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
| **Left Click on Track** | Place a static rectangular obstacle (click an existing obstacle to remove it) |
| **Mouse Wheel** | Zoom viewport camera in / out (`0.3x` – `2.4x`) |
| **New Track / Default** | Generate a fresh seeded procedural circuit or restore Default while preserving brains |
| **Auto-Rotate (1-Lap Mastery)** | Automatically transfer evolved brains to a new random track after 1 completed lap |
| **AI Evolution / Manual Drive** | Switch between autonomous neuroevolution and manual keyboard driving |
| **`W A S D` / `Arrow Keys`** | Throttle, brake/reverse, and steer in Manual Drive mode (`R` resets car) |
| **Mutation Scale / Population** | Adjust Gaussian mutation intensity and AI population size (`10` – `120`) |
| **Simulation Speed (`1x`/`2x`/`5x`)** | Step physics multiple times per frame while keeping 60 FPS rendering |
| **Sensors / Show Brain** | Toggle leading car raycast lines and the bottom-right `[10, 8, 2]` visualizer |
| **Save / Discard Brain** | Persist or clear the champion neural network in `localStorage` |
