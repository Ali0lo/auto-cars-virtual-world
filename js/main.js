import { World } from './world.js';
import { Car, BRAIN_TOPOLOGY } from './car.js';
import { NeuralNetwork } from './network.js';
import { Visualizer } from './visualizer.js';
import { lerp, clamp } from './utils.js';

const STORAGE_KEY = 'autoCars_bestBrain_v3';
const LEGACY_KEYS = ['autoCars_bestBrain_v1', 'autoCars_bestBrain_v2'];
const PIXELS_PER_METER = 10;
const PLATEAU_GEN_THRESHOLD = 5;
const BOOST_SIGMA_MULTIPLIER = 1.8;
const MASTERY_ROTATE_LAPS = 1;

// Parent selection weights for top 4 performers (heavily favoring #1 and #2)
const TOP4_WEIGHTS = [0.42, 0.3, 0.17, 0.11];

// DOM Elements
const canvas = document.getElementById('simCanvas');
const ctx = canvas.getContext('2d');

const hudPanel = document.getElementById('hudPanel');
const modeDot = document.getElementById('modeDot');
const boostMutationBadge = document.getElementById('boostMutationBadge');
const brainStatusBadge = document.getElementById('brainStatusBadge');
const btnModeAI = document.getElementById('btnModeAI');
const btnModeManual = document.getElementById('btnModeManual');
const statGeneration = document.getElementById('statGeneration');
const labelAlive = document.getElementById('labelAlive');
const statAlive = document.getElementById('statAlive');
const statGenBest = document.getElementById('statGenBest');
const statAllTimeBest = document.getElementById('statAllTimeBest');

// Track Generator DOM Elements
const statTrackSeed = document.getElementById('statTrackSeed');
const statBestLaps = document.getElementById('statBestLaps');
const btnNewTrack = document.getElementById('btnNewTrack');
const btnDefaultTrack = document.getElementById('btnDefaultTrack');
const rowAutoRotate = document.getElementById('rowAutoRotate');
const chkAutoRotate = document.getElementById('chkAutoRotate');

const aiParamsSection = document.getElementById('aiParamsSection');
const sliderMutation = document.getElementById('sliderMutation');
const valMutation = document.getElementById('valMutation');
const sliderPopulation = document.getElementById('sliderPopulation');
const valPopulation = document.getElementById('valPopulation');

const speedButtons = document.querySelectorAll('[data-speed]');
const chkSensors = document.getElementById('chkSensors');
const chkBrain = document.getElementById('chkBrain');
const btnNextGen = document.getElementById('btnNextGen');
const brainActionsRow = document.getElementById('brainActionsRow');
const btnSaveBrain = document.getElementById('btnSaveBrain');
const btnDiscardBrain = document.getElementById('btnDiscardBrain');
const btnClearObstacles = document.getElementById('btnClearObstacles');
const hudToast = document.getElementById('hudToast');
const viewportHint = document.getElementById('viewportHint');

// Brain Visualizer DOM Elements
const brainPanel = document.getElementById('brain-panel');
const brainCanvas = document.getElementById('brain-canvas');
const brainManualBadge = document.getElementById('brainManualBadge');
const brainVisualizer = new Visualizer(brainCanvas, 320, 216);
const fallbackPreviewBrain = new NeuralNetwork(BRAIN_TOPOLOGY);

// Simulation State
const world = new World();

const state = {
  mode: 'AI', // 'AI' | 'MANUAL'
  generation: 1,
  populationSize: 50,
  mutationRate: 0.15, // Base slider reference (0.15 => 1.0x sigma scale)
  simSpeed: 1,
  showSensors: true,
  showBrain: true,
  autoRotateTrack: false,
  bestLapsOnTrack: 0,
  stagnantGenerations: 0,
  boostMultiplier: 1.0,
  improvedRecordThisGen: false,
  cars: [],
  leaderCar: null,
  genBestDistance: 0,
  allTimeBestDistance: 0,
  championEntry: null, // { brain, fitness, bestDistance }
  runnerUpEntry: null,
  toastTimer: null
};

const camera = {
  x: world.startPose.x,
  y: world.startPose.y,
  zoom: 0.78,
  targetZoom: 0.78,
  viewportWidth: window.innerWidth,
  viewportHeight: window.innerHeight
};

// Resize high-DPI canvases cleanly
function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  camera.viewportWidth = window.innerWidth;
  camera.viewportHeight = window.innerHeight;
  canvas.width = Math.floor(camera.viewportWidth * dpr);
  canvas.height = Math.floor(camera.viewportHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  brainVisualizer.syncSize(320, 216);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function showToast(message) {
  hudToast.textContent = message;
  hudToast.classList.add('active');
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    hudToast.classList.remove('active');
  }, 2400);
}

// LocalStorage Brain Helpers (clears outdated v1/v2 brains so old throttle weights don't stall)
function loadSavedBrain() {
  try {
    for (let i = 0; i < LEGACY_KEYS.length; i++) {
      localStorage.removeItem(LEGACY_KEYS[i]);
    }
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (NeuralNetwork.matchesShape(parsed, BRAIN_TOPOLOGY)) {
      return NeuralNetwork.clone(parsed);
    }
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore malformed storage entries
  }
  return null;
}

function updateStatusBadges() {
  const hasSaved = Boolean(localStorage.getItem(STORAGE_KEY));
  if (hasSaved) {
    brainStatusBadge.textContent = 'Saved Brain';
    brainStatusBadge.classList.add('saved');
  } else {
    brainStatusBadge.textContent = state.championEntry ? 'Evolving' : 'Random Init';
    brainStatusBadge.classList.remove('saved');
  }

  const isBoosted = state.mode === 'AI' && state.boostMultiplier > 1.05;
  boostMutationBadge.hidden = !isBoosted;
}

function disposeCars() {
  for (let i = 0; i < state.cars.length; i++) {
    state.cars[i].dispose();
  }
  state.cars = [];
}

/**
 * Resets per-track records and plateau counters while preserving evolved brains.
 */
function resetPerTrackMetrics() {
  state.genBestDistance = 0;
  state.allTimeBestDistance = 0;
  state.bestLapsOnTrack = 0;
  state.stagnantGenerations = 0;
  state.boostMultiplier = 1.0;
  state.improvedRecordThisGen = false;

  if (state.championEntry) {
    state.championEntry.fitness = 0;
    state.championEntry.bestDistance = 0;
  }
  if (state.runnerUpEntry) {
    state.runnerUpEntry.fitness = 0;
    state.runnerUpEntry.bestDistance = 0;
  }
}

/**
 * Switches to a new procedural track (or restores Default) while preserving
 * the exact current neural network population and generation count.
 */
function changeTrack({ useDefault = false, seed = null, preserveExactPopulation = true } = {}) {
  const existingBrains =
    preserveExactPopulation && state.mode === 'AI' && state.cars.length > 0
      ? state.cars.map((c) => ({
          brain: NeuralNetwork.clone(c.brain),
          isElite: Boolean(c.isElite)
        }))
      : null;

  if (state.mode === 'AI' && state.cars.length > 0) {
    const topCar = [...state.cars].sort((a, b) => b.fitness - a.fitness)[0];
    if (topCar && (!state.championEntry || topCar.fitness > state.championEntry.fitness)) {
      state.championEntry = {
        brain: NeuralNetwork.clone(topCar.brain),
        fitness: topCar.fitness,
        bestDistance: topCar.bestDistance
      };
    }
  }

  world.clearObstacles();
  if (useDefault) {
    world.loadDefaultTrack();
  } else {
    world.generateTrack(seed);
  }

  resetPerTrackMetrics();

  if (existingBrains && existingBrains.length > 0) {
    disposeCars();
    const { x, y, angle } = world.startPose;
    const count = state.populationSize;

    for (let i = 0; i < count; i++) {
      const car = new Car(x, y, 26, 46, 'AI', angle);
      if (i < existingBrains.length) {
        car.brain = existingBrains[i].brain;
        car.isElite = existingBrains[i].isElite;
      } else if (state.championEntry) {
        car.brain = NeuralNetwork.clone(state.championEntry.brain);
        NeuralNetwork.mutate(car.brain, 0.1);
      }
      car.sensor.update(world.borders, world.obstacles);
      state.cars.push(car);
    }
    state.leaderCar = state.cars[0];
    updateStatusBadges();
    syncHUD();
  } else {
    spawnSimulation();
  }

  camera.x = world.startPose.x;
  camera.y = world.startPose.y;
}

/**
 * Picks a single parent from the top 4 performers (weighted toward #1 and #2).
 */
function pickTop4Parent(parentPool) {
  let sum = 0;
  const limit = Math.min(4, parentPool.length);
  for (let i = 0; i < limit; i++) {
    sum += TOP4_WEIGHTS[i];
  }

  let r = Math.random() * sum;
  for (let i = 0; i < limit; i++) {
    r -= TOP4_WEIGHTS[i];
    if (r <= 0) {
      return parentPool[i].brain;
    }
  }
  return parentPool[0].brain;
}

/**
 * Spawns an AI population via pure asexual cloning + Gaussian mutation (no crossover):
 * - Top 2 exact elites (0% mutation)
 * - 50% low-noise fine-tuners around top 4 parents (sigma 0.05-0.12)
 * - 35% medium-noise explorers around top 4 parents (sigma 0.20-0.35)
 * - 13% fresh random networks
 *
 * When Adaptive Plateau Escape is active (`boostMultiplier > 1`), mutation sigma scales
 * by 1.8x and shifts extra share into explorers until a new track record is set.
 */
function spawnSimulation(parentPool = null) {
  disposeCars();
  state.genBestDistance = 0;
  state.improvedRecordThisGen = false;

  const { x, y, angle } = world.startPose;

  if (state.mode === 'MANUAL') {
    const manualCar = new Car(x, y, 26, 46, 'MANUAL', angle);
    manualCar.sensor.update(world.borders, world.obstacles);
    state.cars = [manualCar];
    state.leaderCar = manualCar;
    updateStatusBadges();
    syncHUD();
    return;
  }

  const N = state.populationSize;

  let pool = parentPool;
  if (!pool || pool.length === 0) {
    const seed = loadSavedBrain() || (state.championEntry && state.championEntry.brain);
    if (seed) {
      pool = [{ brain: seed, fitness: 100 }];
      if (state.runnerUpEntry) {
        pool.push(state.runnerUpEntry);
      }
    }
  }

  const sliderScale = state.mutationRate / 0.15;
  const sigmaBoost = sliderScale * state.boostMultiplier;
  const isBoosted = state.boostMultiplier > 1.05;

  // Normal: 2 elites, 50% fine, 35% explorer, ~13% random
  // Boosted plateau escape: 2 elites, 26% fine, 54% explorer, ~16% random
  const eliteCount = pool && pool.length > 0 ? Math.min(2, N) : 0;
  const randomRatio = isBoosted ? 0.16 : 0.13;
  const fineRatio = isBoosted ? 0.26 : 0.5;

  const randomCount =
    pool && pool.length > 0 ? Math.max(1, Math.round(N * randomRatio)) : N;
  const fineCount =
    pool && pool.length > 0
      ? Math.min(N - eliteCount - randomCount, Math.round(N * fineRatio))
      : 0;
  const explorerCount =
    pool && pool.length > 0
      ? Math.max(0, N - eliteCount - fineCount - randomCount)
      : 0;

  for (let i = 0; i < N; i++) {
    const car = new Car(x, y, 26, 46, 'AI', angle);

    if (pool && pool.length > 0) {
      if (i < eliteCount) {
        // Top 2 exact untouched elites (0% mutation)
        const srcEntry = pool[Math.min(i, pool.length - 1)];
        car.brain = NeuralNetwork.clone(srcEntry.brain);
        car.isElite = true;
      } else if (i < eliteCount + fineCount) {
        // Low-noise fine-tuners around top 4 parents (sigma 0.05 - 0.12)
        const parent = pickTop4Parent(pool);
        car.brain = NeuralNetwork.clone(parent);
        const sigma = lerp(0.05, 0.12, Math.random()) * sigmaBoost;
        NeuralNetwork.mutate(car.brain, sigma);
      } else if (i < eliteCount + fineCount + explorerCount) {
        // Medium-noise explorers around top 4 parents (sigma 0.20 - 0.35)
        const parent = pickTop4Parent(pool);
        car.brain = NeuralNetwork.clone(parent);
        const sigma = lerp(0.2, 0.35, Math.random()) * sigmaBoost;
        NeuralNetwork.mutate(car.brain, sigma);
      } else {
        // Fresh random networks (initialized in Car constructor)
      }
    }

    car.sensor.update(world.borders, world.obstacles);
    state.cars.push(car);
  }

  state.leaderCar = state.cars[0];
  updateStatusBadges();
  syncHUD();
}

// Breed Next AI Generation via Top-4 Pure Cloning + Adaptive Plateau Escape
function advanceGeneration({ rotateReason = null } = {}) {
  if (state.mode !== 'AI') {
    spawnSimulation();
    showToast('Car reset to start line');
    return;
  }

  const ranked = [...state.cars].sort((a, b) => b.fitness - a.fitness);

  // Select top 4 performers
  const parentPool = ranked
    .slice(0, Math.min(4, ranked.length))
    .map((c) => ({
      brain: NeuralNetwork.clone(c.brain),
      fitness: c.fitness,
      bestDistance: c.bestDistance
    }));

  // Guarantee all-time track champion stays in elite slot #0
  if (parentPool.length > 0) {
    if (
      !state.championEntry ||
      parentPool[0].bestDistance >= state.championEntry.bestDistance - 0.5 ||
      parentPool[0].fitness >= state.championEntry.fitness
    ) {
      if (
        !state.championEntry ||
        parentPool[0].fitness >= state.championEntry.fitness
      ) {
        state.championEntry = {
          brain: NeuralNetwork.clone(parentPool[0].brain),
          fitness: parentPool[0].fitness,
          bestDistance: parentPool[0].bestDistance
        };
      }
    } else {
      parentPool.unshift({
        brain: NeuralNetwork.clone(state.championEntry.brain),
        fitness: state.championEntry.fitness,
        bestDistance: state.championEntry.bestDistance
      });
      if (parentPool.length > 4) parentPool.pop();
    }

    if (parentPool.length > 1) {
      state.runnerUpEntry = {
        brain: NeuralNetwork.clone(parentPool[1].brain),
        fitness: parentPool[1].fitness,
        bestDistance: parentPool[1].bestDistance
      };
    }
  }

  // Adaptive Mutation (Automatic Plateau Escape):
  // Boost sigma 1.8x after 5 stagnant generations; decay smoothly once a new record is set
  if (state.improvedRecordThisGen) {
    state.stagnantGenerations = 0;
    if (state.boostMultiplier > 1.0) {
      state.boostMultiplier =
        state.boostMultiplier > 1.35 ? 1.25 : 1.0;
    }
  } else {
    state.stagnantGenerations += 1;
    if (state.stagnantGenerations >= PLATEAU_GEN_THRESHOLD) {
      const wasBoosted = state.boostMultiplier > 1.05;
      state.boostMultiplier = BOOST_SIGMA_MULTIPLIER;
      if (!wasBoosted && !rotateReason) {
        showToast('Plateau detected — Boosted Mutation (1.8x) active');
      }
    }
  }

  state.generation += 1;

  // Mastery-Based Track Rotation: rotate ONLY when 1 full lap is completed (never on a fixed timer)
  if (rotateReason === 'lap_mastered') {
    world.clearObstacles();
    const newSeed = world.generateTrack();
    resetPerTrackMetrics();
    camera.x = world.startPose.x;
    camera.y = world.startPose.y;
    showToast(`Lap mastered! Transferring brains → Track #${newSeed}`);
  }

  spawnSimulation(parentPool);
}

// Switch between AI Evolution Mode and Manual Override Mode
function setMode(nextMode) {
  if (state.mode === nextMode) return;
  state.mode = nextMode;

  const isManual = nextMode === 'MANUAL';
  btnModeAI.classList.toggle('active', !isManual);
  btnModeManual.classList.toggle('active', isManual);
  modeDot.classList.toggle('manual', isManual);

  aiParamsSection.hidden = isManual;
  brainActionsRow.hidden = isManual;
  rowAutoRotate.hidden = isManual;
  labelAlive.textContent = isManual ? 'Status' : 'Alive Cars';
  btnNextGen.textContent = isManual ? 'Reset Car (R)' : 'Next Generation';

  brainPanel.classList.toggle('manual-mode', isManual);
  brainManualBadge.hidden = !isManual;

  viewportHint.innerHTML = isManual
    ? 'WASD / Arrows to drive &bull; R to reset &bull; Click track for obstacles'
    : 'Click track to add/remove obstacle &bull; Scroll to zoom';

  spawnSimulation();
  camera.x = world.startPose.x;
  camera.y = world.startPose.y;
}

// Update HUD readouts
function syncHUD() {
  statGeneration.textContent = state.mode === 'AI' ? String(state.generation) : '—';
  statTrackSeed.textContent = world.isDefaultTrack
    ? 'Track: Default'
    : world.trackName;
  statBestLaps.textContent = `Best Laps: ${state.bestLapsOnTrack}`;

  if (state.mode === 'MANUAL') {
    const car = state.cars[0];
    statAlive.textContent = car && car.damaged ? 'Crashed' : 'Driving';
    const curM = ((car ? car.bestDistance : 0) / PIXELS_PER_METER).toFixed(1);
    const allM = (state.allTimeBestDistance / PIXELS_PER_METER).toFixed(1);
    statGenBest.textContent = `${curM} m`;
    statAllTimeBest.textContent = `${allM} m`;
  } else {
    let aliveCount = 0;
    for (let i = 0; i < state.cars.length; i++) {
      if (!state.cars[i].damaged) aliveCount++;
    }
    statAlive.textContent = `${aliveCount} / ${state.cars.length}`;
    statGenBest.textContent = `${(state.genBestDistance / PIXELS_PER_METER).toFixed(1)} m`;
    statAllTimeBest.textContent = `${(state.allTimeBestDistance / PIXELS_PER_METER).toFixed(1)} m`;
  }

  const obsCount = world.obstacles.length;
  btnClearObstacles.hidden = obsCount === 0;
  if (obsCount > 0) {
    btnClearObstacles.textContent = `Clear Obstacles (${obsCount})`;
  }
}

// Step physics simulation by 1 tick
function stepSimulation() {
  let aliveCount = 0;
  let bestAliveCar = null;
  let bestOverallCar = state.cars[0] || null;
  let genMaxDist = 0;
  let genMaxLaps = 0;

  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (!car.damaged) {
      car.update(world);
    }

    if (car.bestDistance > genMaxDist) {
      genMaxDist = car.bestDistance;
    }
    if (car.bestLaps > genMaxLaps) {
      genMaxLaps = car.bestLaps;
    }

    if (!car.damaged) {
      aliveCount++;
      if (!bestAliveCar || car.distance > bestAliveCar.distance) {
        bestAliveCar = car;
      }
    }

    if (bestOverallCar && car.fitness > bestOverallCar.fitness) {
      bestOverallCar = car;
    }
  }

  state.genBestDistance = genMaxDist;
  if (genMaxDist > state.allTimeBestDistance + 0.5) {
    state.allTimeBestDistance = genMaxDist;
    state.improvedRecordThisGen = true;
  } else if (genMaxDist > state.allTimeBestDistance) {
    state.allTimeBestDistance = genMaxDist;
  }

  if (genMaxLaps > state.bestLapsOnTrack) {
    state.bestLapsOnTrack = genMaxLaps;
  }

  state.leaderCar = bestAliveCar || bestOverallCar;

  // Mastery-Based Auto-Rotate: rotate to a new track once leading car completes 1 full lap
  if (
    state.mode === 'AI' &&
    state.autoRotateTrack &&
    state.leaderCar &&
    state.leaderCar.bestLaps >= MASTERY_ROTATE_LAPS
  ) {
    advanceGeneration({ rotateReason: 'lap_mastered' });
    return;
  }

  // Automatically start next generation as soon as all AI cars are dead
  if (state.mode === 'AI' && aliveCount === 0 && state.cars.length > 0) {
    advanceGeneration();
  }
}

// Render Frame (World + Leading Car Brain Visualizer once per frame)
function render() {
  ctx.fillStyle = '#0b0f17';
  ctx.fillRect(0, 0, camera.viewportWidth, camera.viewportHeight);

  camera.zoom = lerp(camera.zoom, camera.targetZoom, 0.14);
  if (state.leaderCar) {
    camera.x = lerp(camera.x, state.leaderCar.x, 0.12);
    camera.y = lerp(camera.y, state.leaderCar.y, 0.12);
  }

  ctx.save();
  ctx.translate(camera.viewportWidth / 2, camera.viewportHeight / 2);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  world.draw(ctx, camera);

  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (car === state.leaderCar) continue;
    car.draw(ctx, { isLeader: false, showSensors: false });
  }

  if (state.leaderCar) {
    state.leaderCar.draw(ctx, {
      isLeader: true,
      showSensors: state.showSensors
    });
  }

  ctx.restore();

  if (state.showBrain) {
    const activeBrain =
      state.mode === 'AI' && state.leaderCar && state.leaderCar.brain
        ? state.leaderCar.brain
        : (state.championEntry && state.championEntry.brain) || fallbackPreviewBrain;
    brainVisualizer.render(activeBrain);
  }
}

// Main 60 FPS Animation Loop
function animate() {
  for (let s = 0; s < state.simSpeed; s++) {
    stepSimulation();
  }
  render();
  syncHUD();
  requestAnimationFrame(animate);
}

// UI & Canvas Event Bindings
btnModeAI.addEventListener('click', () => setMode('AI'));
btnModeManual.addEventListener('click', () => setMode('MANUAL'));

btnNewTrack.addEventListener('click', () => {
  changeTrack({ useDefault: false, preserveExactPopulation: true });
  showToast(`Generated ${world.trackName} — brains preserved`);
});

btnDefaultTrack.addEventListener('click', () => {
  changeTrack({ useDefault: true, preserveExactPopulation: true });
  showToast('Restored Default track — brains preserved');
});

chkAutoRotate.addEventListener('change', (e) => {
  state.autoRotateTrack = e.target.checked;
  showToast(
    state.autoRotateTrack
      ? 'Auto-Rotate ON (rotates after 1 full lap)'
      : 'Auto-Rotate OFF'
  );
});

sliderMutation.addEventListener('input', (e) => {
  const pct = Number(e.target.value);
  state.mutationRate = pct / 100;
  valMutation.textContent = `${pct}%`;
});

sliderPopulation.addEventListener('input', (e) => {
  const pop = Number(e.target.value);
  state.populationSize = pop;
  valPopulation.textContent = String(pop);
});

sliderPopulation.addEventListener('change', () => {
  if (state.mode === 'AI') {
    spawnSimulation();
    showToast(`Respawned ${state.populationSize} AI cars`);
  }
});

speedButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    speedButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.simSpeed = Number(btn.dataset.speed) || 1;
  });
});

chkSensors.addEventListener('change', (e) => {
  state.showSensors = e.target.checked;
});

chkBrain.addEventListener('change', (e) => {
  state.showBrain = e.target.checked;
  brainPanel.hidden = !state.showBrain;
  hudPanel.classList.toggle('brain-collapsed', !state.showBrain);
});

btnNextGen.addEventListener('click', () => {
  advanceGeneration();
});

btnSaveBrain.addEventListener('click', () => {
  const bestInGen = [...state.cars].sort((a, b) => b.fitness - a.fitness)[0];
  const candidate =
    (state.leaderCar && state.leaderCar.brain) ||
    (bestInGen && bestInGen.brain) ||
    (state.championEntry && state.championEntry.brain);

  if (!candidate) {
    showToast('No AI brain available to save');
    return;
  }

  const cloned = NeuralNetwork.clone(candidate);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cloned));
  updateStatusBadges();
  showToast('Saved best brain to localStorage');
});

btnDiscardBrain.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEY);
  for (let i = 0; i < LEGACY_KEYS.length; i++) {
    localStorage.removeItem(LEGACY_KEYS[i]);
  }
  state.championEntry = null;
  state.runnerUpEntry = null;
  resetPerTrackMetrics();
  state.generation = 1;
  spawnSimulation(null);
  showToast('Discarded saved brain — reset to random');
});

btnClearObstacles.addEventListener('click', () => {
  world.clearObstacles();
  syncHUD();
  showToast('Cleared all track obstacles');
});

// Mouse-wheel zoom on canvas
canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
    camera.targetZoom = clamp(camera.targetZoom * zoomFactor, 0.3, 2.4);
  },
  { passive: false }
);

// Click on track to place or remove static rectangular obstacles
canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const screenX = e.clientX - rect.left;
  const screenY = e.clientY - rect.top;

  const worldX = (screenX - camera.viewportWidth / 2) / camera.zoom + camera.x;
  const worldY = (screenY - camera.viewportHeight / 2) / camera.zoom + camera.y;

  const res = world.toggleObstacleAt(worldX, worldY);
  if (res.action === 'added') {
    syncHUD();
    showToast('Placed obstacle on track');
  } else if (res.action === 'removed') {
    syncHUD();
    showToast('Removed obstacle');
  } else if (res.action === 'near_spawn') {
    showToast('Cannot block starting line');
  }
});

// Keyboard shortcut 'R' to reset manual car quickly
window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' && state.mode === 'MANUAL') {
    spawnSimulation();
    showToast('Car reset to start line');
  }
});

// Initialize from localStorage if available & start simulation
const initialSaved = loadSavedBrain();
if (initialSaved) {
  state.championEntry = {
    brain: initialSaved,
    fitness: 100,
    bestDistance: 0
  };
}
spawnSimulation();
requestAnimationFrame(animate);
