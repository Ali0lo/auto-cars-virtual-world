import { World } from './world.js';
import { Car, BRAIN_TOPOLOGY } from './car.js';
import { NeuralNetwork } from './network.js';
import { Visualizer } from './visualizer.js';
import { lerp, clamp } from './utils.js';

const STORAGE_KEY = 'autoCars_bestBrain_v2';
const LEGACY_STORAGE_KEY = 'autoCars_bestBrain_v1';
const PIXELS_PER_METER = 10;
const AUTO_ROTATE_GENS = 5;
const AUTO_ROTATE_LAPS = 2;

// DOM Elements
const canvas = document.getElementById('simCanvas');
const ctx = canvas.getContext('2d');

const hudPanel = document.getElementById('hudPanel');
const modeDot = document.getElementById('modeDot');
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
  mutationRate: 0.15, // Base slider reference (0.15 = 1.0x tier scale)
  simSpeed: 1,
  showSensors: true,
  showBrain: true,
  autoRotateTrack: false,
  gensOnCurrentTrack: 0,
  bestLapsOnTrack: 0,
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

// Toast notification helper
function showToast(message) {
  hudToast.textContent = message;
  hudToast.classList.add('active');
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    hudToast.classList.remove('active');
  }, 2400);
}

// LocalStorage Brain Helpers (validates network dimensions)
function loadSavedBrain() {
  try {
    localStorage.removeItem(LEGACY_STORAGE_KEY);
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

function updateBrainBadge() {
  const hasSaved = Boolean(localStorage.getItem(STORAGE_KEY));
  if (hasSaved) {
    brainStatusBadge.textContent = 'Saved Brain';
    brainStatusBadge.classList.add('saved');
  } else {
    brainStatusBadge.textContent = state.championEntry ? 'Evolving' : 'Random Init';
    brainStatusBadge.classList.remove('saved');
  }
}

// Cleanup previous car listeners
function disposeCars() {
  for (let i = 0; i < state.cars.length; i++) {
    state.cars[i].dispose();
  }
  state.cars = [];
}

/**
 * Resets per-track records while keeping evolved neural networks intact.
 */
function resetPerTrackMetrics() {
  state.genBestDistance = 0;
  state.allTimeBestDistance = 0;
  state.bestLapsOnTrack = 0;
  state.gensOnCurrentTrack = 0;

  // Reset track-specific fitness scores so the new track evaluates brains fairly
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
  // Snapshot active population brains before disposing car physics bodies
  const existingBrains =
    preserveExactPopulation && state.mode === 'AI' && state.cars.length > 0
      ? state.cars.map((c) => ({
          brain: NeuralNetwork.clone(c.brain),
          isElite: Boolean(c.isElite)
        }))
      : null;

  // Promote current generation leader into championEntry if none stored yet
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
        NeuralNetwork.mutate(car.brain, state.mutationRate);
      }
      car.sensor.update(world.borders, world.obstacles);
      state.cars.push(car);
    }
    state.leaderCar = state.cars[0];
    updateBrainBadge();
    syncHUD();
  } else {
    spawnSimulation();
  }

  camera.x = world.startPose.x;
  camera.y = world.startPose.y;
}

/**
 * Fitness-weighted parent selection from the top 5-10 performers.
 */
function pickWeightedParent(parentPool) {
  let totalWeight = 0;
  for (let i = 0; i < parentPool.length; i++) {
    const rankScore = (parentPool.length - i) * 15;
    totalWeight += Math.max(1, parentPool[i].fitness) + rankScore;
  }

  let r = Math.random() * totalWeight;
  for (let i = 0; i < parentPool.length; i++) {
    const rankScore = (parentPool.length - i) * 15;
    r -= Math.max(1, parentPool[i].fitness) + rankScore;
    if (r <= 0) {
      return parentPool[i].brain;
    }
  }
  return parentPool[0].brain;
}

/**
 * Spawns an AI population (initial or bred from parentPool) or a single Manual car.
 *
 * Tiered AI population split:
 * - 2 exact elites (0% mutation, untouched top 2 brains)
 * - 40% fine-tuners (crossover + low Gaussian mutation: 0.05-0.15 scaled)
 * - 40% explorers (crossover + medium/high Gaussian mutation: 0.25-0.45 scaled)
 * - ~15% fresh random brains (prevents permanent local optima)
 */
function spawnSimulation(parentPool = null) {
  disposeCars();
  state.genBestDistance = 0;

  const { x, y, angle } = world.startPose;

  if (state.mode === 'MANUAL') {
    const manualCar = new Car(x, y, 26, 46, 'MANUAL', angle);
    manualCar.sensor.update(world.borders, world.obstacles);
    state.cars = [manualCar];
    state.leaderCar = manualCar;
    updateBrainBadge();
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

  const scale = state.mutationRate / 0.15;

  const eliteCount = pool && pool.length > 0 ? Math.min(2, N) : 0;
  const fineCount = pool && pool.length > 0 ? Math.round(N * 0.4) : 0;
  const explorerCount = pool && pool.length > 0 ? Math.round(N * 0.4) : 0;

  for (let i = 0; i < N; i++) {
    const car = new Car(x, y, 26, 46, 'AI', angle);

    if (pool && pool.length > 0) {
      if (i < eliteCount) {
        const srcEntry = pool[Math.min(i, pool.length - 1)];
        car.brain = NeuralNetwork.clone(srcEntry.brain);
        car.isElite = true;
      } else if (i < eliteCount + fineCount) {
        const pA = pickWeightedParent(pool);
        const pB = pickWeightedParent(pool);
        car.brain =
          pA === pB ? NeuralNetwork.clone(pA) : NeuralNetwork.crossover(pA, pB);
        const rate = lerp(0.05, 0.15, Math.random()) * scale;
        NeuralNetwork.mutate(car.brain, clamp(rate, 0, 1));
      } else if (i < eliteCount + fineCount + explorerCount) {
        const pA = pickWeightedParent(pool);
        const pB = pickWeightedParent(pool);
        car.brain =
          pA === pB ? NeuralNetwork.clone(pA) : NeuralNetwork.crossover(pA, pB);
        const rate = lerp(0.25, 0.45, Math.random()) * scale;
        NeuralNetwork.mutate(car.brain, clamp(rate, 0, 1));
      }
    }

    car.sensor.update(world.borders, world.obstacles);
    state.cars.push(car);
  }

  state.leaderCar = state.cars[0];
  updateBrainBadge();
  syncHUD();
}

// Breed Next AI Generation using Elitism + Top 5-10 Multi-Parent Selection
function advanceGeneration({ rotateReason = null } = {}) {
  if (state.mode !== 'AI') {
    spawnSimulation();
    showToast('Car reset to start line');
    return;
  }

  const ranked = [...state.cars].sort((a, b) => b.fitness - a.fitness);
  const parentCount = clamp(Math.round(state.cars.length * 0.16), 5, 10);

  const parentPool = ranked
    .slice(0, Math.min(parentCount, ranked.length))
    .map((c) => ({
      brain: NeuralNetwork.clone(c.brain),
      fitness: c.fitness,
      bestDistance: c.bestDistance
    }));

  if (parentPool.length > 0) {
    if (
      !state.championEntry ||
      parentPool[0].fitness >= state.championEntry.fitness
    ) {
      state.championEntry = {
        brain: NeuralNetwork.clone(parentPool[0].brain),
        fitness: parentPool[0].fitness,
        bestDistance: parentPool[0].bestDistance
      };
    } else {
      parentPool.unshift({
        brain: NeuralNetwork.clone(state.championEntry.brain),
        fitness: state.championEntry.fitness,
        bestDistance: state.championEntry.bestDistance
      });
      if (parentPool.length > 10) parentPool.pop();
    }

    if (parentPool.length > 1) {
      state.runnerUpEntry = {
        brain: NeuralNetwork.clone(parentPool[1].brain),
        fitness: parentPool[1].fitness,
        bestDistance: parentPool[1].bestDistance
      };
    }
  }

  state.generation += 1;
  state.gensOnCurrentTrack += 1;

  // Auto-Rotate Track check: every 5 generations or upon completing 2 full laps
  const shouldRotate =
    Boolean(rotateReason) ||
    (state.autoRotateTrack && state.gensOnCurrentTrack >= AUTO_ROTATE_GENS);

  if (shouldRotate) {
    world.clearObstacles();
    const newSeed = world.generateTrack();
    resetPerTrackMetrics();
    camera.x = world.startPose.x;
    camera.y = world.startPose.y;
    const prefix =
      rotateReason === 'laps' ? `${AUTO_ROTATE_LAPS} laps mastered!` : 'Auto-rotated';
    showToast(`${prefix} → Track #${newSeed}`);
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

// Update HUD readouts (Current Gen Best, Per-Track All-Time Best, Track Seed & Laps)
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
  if (genMaxDist > state.allTimeBestDistance) {
    state.allTimeBestDistance = genMaxDist;
  }
  if (genMaxLaps > state.bestLapsOnTrack) {
    state.bestLapsOnTrack = genMaxLaps;
  }

  state.leaderCar = bestAliveCar || bestOverallCar;

  // Auto-Rotate early if Auto-Rotate is enabled and leading car completes 2 full laps
  if (
    state.mode === 'AI' &&
    state.autoRotateTrack &&
    state.leaderCar &&
    state.leaderCar.bestLaps >= AUTO_ROTATE_LAPS
  ) {
    advanceGeneration({ rotateReason: 'laps' });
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
  state.gensOnCurrentTrack = 0;
  showToast(
    state.autoRotateTrack
      ? 'Auto-Rotate ON (every 5 gens or 2 laps)'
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
  updateBrainBadge();
  showToast('Saved best brain to localStorage');
});

btnDiscardBrain.addEventListener('click', () => {
  localStorage.removeItem(STORAGE_KEY);
  localStorage.removeItem(LEGACY_STORAGE_KEY);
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
