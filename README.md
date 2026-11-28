# AutoSim 2D — Autonomous Car Neuroevolution Simulation

A fast, zero-dependency 2D autonomous driving simulation built with **Vanilla JavaScript (ES6 Modules)** and **HTML5 Canvas**. Watch a population of self-driving cars evolve from scratch across procedural closed-loop circuits using raycast sensors, a continuous `[10, 8, 2]` feedforward neural network, genetic crossover, auto-rotate track generalization, and a live neural network visualizer.

---

## Features

- **Procedural Closed-Loop Track Generator & Auto-Rotate Training:**
  - **Seeded PRNG (`mulberry32`):** Generates reproducible closed-loop Catmull-Rom circuits (`Track #4821`) from 10–14 radial control points in randomized clockwise/counter-clockwise directions, mixing straights, sweeping turns, and chicanes.
  - **Strict Geometric Validation:** Automatically verifies zero inner/outer border self-intersections, zero border crossings, and minimum non-local lane clearance before accepting a loop, while keeping the hand-crafted `Default` circuit one click away.
  - **Seamless Population Preservation & Auto-Rotate:** Switching tracks resets car positions and per-track stats while preserving all evolved neural networks and generation count. Enabling **Auto-Rotate Track** rotates to a brand-new unseen circuit every **5 generations** or as soon as the leader completes **2 full laps**.
  - **Interactive Obstacles:** Click anywhere on the road to place or remove static rectangular obstacles in real time.

- **Continuous `[10, 8, 2]` Neural Network & Wide-Angle Sensors:**
  - **10 Inputs:** 9 forward/peripheral distance rays (`165°` spread, `280px` range) + normalized vehicle speed (`SPD`).
  - **8 Hidden Neurons:** Smooth `tanh` activation layer.
  - **2 Continuous Outputs:** Analog throttle/braking (`THR`) and proportional steering (`STR`) in `[-1, 1]`, eliminating discrete Left+Right steering lockouts.

- **Upgraded Genetic Algorithm & Shaped Fitness:**
  - **Elitism + Multi-Parent Crossover:** Preserves the top 2 brains untouched (`0%` mutation) and breeds offspring from the top 5–10 performers.
  - **Tiered Population Split:** `2` elites, `40%` fine-tuners (`0.05–0.15` Gaussian noise), `40%` explorers (`0.25–0.45` Gaussian noise), and `~15%` fresh random brains to prevent local optima.
  - **Shaped Fitness & Lap Counting:** Driven primarily by max unwrapped centerline arc-length progress (with exact full-lap detection on any track circumference), plus tie-breaker bonuses for average forward speed, centerline adherence, and tangent alignment.
  - **Stagnation Auto-Advance:** Automatically retires stalled cars (`< 2.0m` progress over `2.5s` or near-zero speed) and rolls over generations seamlessly.

- **Real-Time Neural Network Visualizer (`#brain-panel`):**
  - HiDPI (`devicePixelRatio`-scaled) bottom-right overlay rendering the leading car's `[10, 8, 2]` network at 60 FPS without per-frame array allocations.
  - Color-coded weights and bias rings (cyan/emerald positive, coral/red negative), live node activation glow, input labels (`R1`–`R9`, `SPD`), and signed output readouts (`THR`, `STR`).
  - Collapsible via the HUD **Show Brain** toggle and dims automatically with a `Manual Override` badge in Manual Drive mode.

- **Manual Drive Override & Brain Persistence:**
  - Instant switch between **AI Evolution** and **Manual Drive** (`WASD` / `Arrow` keys, `R` to reset).
  - Save or discard the best-performing neural network via `localStorage`.

---

## Project Structure

```text
auto-cars-virtual-world/
├── index.html          # Fullscreen simulation canvas, top-right HUD, and bottom-right brain overlay
├── style.css           # Minimalist dark-glass UI styling and non-overlapping viewport layout
├── README.md           # Project documentation
└── js/
    ├── main.js         # 60 FPS loop, 1x/2x/5x sub-stepping, tiered GA, auto-rotate & HUD bindings
    ├── world.js        # Default + procedural Mulberry32 Catmull-Rom track generator, laps & obstacles
    ├── car.js          # 2D vehicle physics, polygon hitbox collisions, stagnation window & fitness
    ├── sensor.js       # 9-ray 165° raycasting distance sensor with AABB segment fast-rejection
    ├── network.js      # Continuous [10, 8, 2] tanh neural network, crossover & Gaussian mutation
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
| **Auto-Rotate Track** | Automatically rotate to a new random track every 5 generations or 2 completed laps |
| **AI Evolution / Manual Drive** | Switch between autonomous neuroevolution and manual keyboard driving |
| **`W A S D` / `Arrow Keys`** | Throttle, brake/reverse, and steer in Manual Drive mode (`R` resets car) |
| **Mutation Scale / Population** | Adjust Gaussian mutation intensity and AI population size (`10` – `120`) |
| **Simulation Speed (`1x`/`2x`/`5x`)** | Step physics multiple times per frame while keeping 60 FPS rendering |
| **Sensors / Show Brain** | Toggle leading car raycast lines and the bottom-right `[10, 8, 2]` visualizer |
| **Save / Discard Brain** | Persist or clear the champion neural network in `localStorage` |
