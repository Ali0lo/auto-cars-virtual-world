import { World } from './world.js';
import { Car, BRAIN_TOPOLOGY } from './car.js';
import { NeuralNetwork } from './network.js';
import { Visualizer } from './visualizer.js';
import { lerp, clamp } from './utils.js';

const STORAGE_KEY = 'autoCars_bestBrain_v2';
const LEGACY_STORAGE_KEY = 'autoCars_bestBrain_v1';
const PIXELS_PER_METER = 10;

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
  zoom: 0.82,
  targetZoom: 0.82,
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

  // Build effective parent pool if starting from saved brain or existing champion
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

  // Scale mutation bands smoothly with the HUD Mutation slider (default 15% => 1.0x)
  const scale = state.mutationRate / 0.15;

  const eliteCount = pool && pool.length > 0 ? Math.min(2, N) : 0;
  const fineCount = pool && pool.length > 0 ? Math.round(N * 0.4) : 0;
  const explorerCount = pool && pool.length > 0 ? Math.round(N * 0.4) : 0;

  for (let i = 0; i < N; i++) {
    const car = new Car(x, y, 26, 46, 'AI', angle);

    if (pool && pool.length > 0) {
      if (i < eliteCount) {
        // Exact untouched elites (top 1 and top 2)
        const srcEntry = pool[Math.min(i, pool.length - 1)];
        car.brain = NeuralNetwork.clone(srcEntry.brain);
        car.isElite = true;
      } else if (i < eliteCount + fineCount) {
        // 40% Fine-tuners: multi-parent crossover + low Gaussian perturbation (0.05 - 0.15)
        const pA = pickWeightedParent(pool);
        const pB = pickWeightedParent(pool);
        car.brain =
          pA === pB ? NeuralNetwork.clone(pA) : NeuralNetwork.crossover(pA, pB);
        const rate = lerp(0.05, 0.15, Math.random()) * scale;
        NeuralNetwork.mutate(car.brain, clamp(rate, 0, 1));
      } else if (i < eliteCount + fineCount + explorerCount) {
        // 40% Explorers: multi-parent crossover + medium/high Gaussian perturbation (0.25 - 0.45)
        const pA = pickWeightedParent(pool);
        const pB = pickWeightedParent(pool);
        car.brain =
          pA === pB ? NeuralNetwork.clone(pA) : NeuralNetwork.crossover(pA, pB);
        const rate = lerp(0.25, 0.45, Math.random()) * scale;
        NeuralNetwork.mutate(car.brain, clamp(rate, 0, 1));
      } else {
        // ~15% Fresh random brains (already initialized randomly in Car constructor)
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
function advanceGeneration() {
  if (state.mode !== 'AI') {
    spawnSimulation();
    showToast('Car reset to start line');
    return;
  }

  // Sort current generation descending by shaped fitness
  const ranked = [...state.cars].sort((a, b) => b.fitness - a.fitness);
  const parentCount = clamp(Math.round(state.cars.length * 0.16), 5, 10);

  const parentPool = ranked
    .slice(0, Math.min(parentCount, ranked.length))
    .map((c) => ({
      brain: NeuralNetwork.clone(c.brain),
      fitness: c.fitness,
      bestDistance: c.bestDistance
    }));

  // Preserve all-time champion in slot #0 if a transient generation dipped slightly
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
  labelAlive.textContent = isManual ? 'Status' : 'Alive Cars';
  btnNextGen.textContent = isManual ? 'Reset Car (R)' : 'Next Generation';

  // Dim brain visualizer and display Manual Override badge in Manual Mode
  brainPanel.classList.toggle('manual-mode', isManual);
  brainManualBadge.hidden = !isManual;

  viewportHint.innerHTML = isManual
    ? 'WASD / Arrows to drive &bull; R to reset &bull; Click track for obstacles'
    : 'Click track to add/remove obstacle &bull; Scroll to zoom';

  spawnSimulation();
  camera.x = world.startPose.x;
  camera.y = world.startPose.y;
}

// Update HUD readouts (Current Gen Best vs All-Time Best)
function syncHUD() {
  statGeneration.textContent = state.mode === 'AI' ? String(state.generation) : '—';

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

  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (!car.damaged) {
      car.update(world);
    }

    if (car.bestDistance > genMaxDist) {
      genMaxDist = car.bestDistance;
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

  state.leaderCar = bestAliveCar || bestOverallCar;

  // Automatically start next generation as soon as all AI cars are dead
  if (state.mode === 'AI' && aliveCount === 0 && state.cars.length > 0) {
    advanceGeneration();
  }
}

// Render Frame (World + Leading Car Brain Visualizer once per frame)
function render() {
  ctx.fillStyle = '#0b0f17';
  ctx.fillRect(0, 0, camera.viewportWidth, camera.viewportHeight);

  // Smooth camera tracking & zoom interpolation
  camera.zoom = lerp(camera.zoom, camera.targetZoom, 0.14);
  if (state.leaderCar) {
    camera.x = lerp(camera.x, state.leaderCar.x, 0.12);
    camera.y = lerp(camera.y, state.leaderCar.y, 0.12);
  }

  ctx.save();
  ctx.translate(camera.viewportWidth / 2, camera.viewportHeight / 2);
  ctx.scale(camera.zoom, camera.zoom);
  ctx.translate(-camera.x, -camera.y);

  // Draw 2D world, grid, track, and obstacles
  world.draw(ctx, camera);

  // Draw non-leading cars semi-transparently first
  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (car === state.leaderCar) continue;
    car.draw(ctx, { isLeader: false, showSensors: false });
  }

  // Draw leading car on top at full opacity with optional sensor rays
  if (state.leaderCar) {
    state.leaderCar.draw(ctx, {
      isLeader: true,
      showSensors: state.showSensors
    });
  }

  ctx.restore();

  // Render leading car's [10, 8, 2] network once per animation frame (not per physics sub-step)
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
  state.genBestDistance = 0;
  state.allTimeBestDistance = 0;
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
