import { World } from './world/world.js';
import { CityWorld } from './world/city.js';
import { Car, BRAIN_TOPOLOGY } from './core/car.js';
import { TrafficManager } from './world/traffic.js';
import { NeuralNetwork } from './ai/network.js';
import { Visualizer } from './ui/visualizer.js';
import { EvolutionChart } from './ui/chart.js';
import { AudioEngine } from './core/audio.js';
import { lerp, clamp } from './core/utils.js';

const STORAGE_KEY = 'autoCars_bestBrain_v3';
const LEGACY_KEYS = ['autoCars_bestBrain_v1', 'autoCars_bestBrain_v2'];
const PIXELS_PER_METER = 10;
const PLATEAU_GEN_THRESHOLD = 5;
const BOOST_SIGMA_MULTIPLIER = 1.8;
const MASTERY_ROTATE_LAPS = 1;
const MINIMAP_SIZE = 152;
const COUNTDOWN_TICKS = 180; // 3.0s (60Hz)
const GO_BANNER_TICKS = 45;
const RESPAWN_PENALTY_TICKS = 90; // 1.5s crash respawn penalty in Race AI

const TOP4_WEIGHTS = [0.42, 0.3, 0.17, 0.11];

// DOM Elements
const canvas = document.getElementById('simCanvas');
const ctx = canvas.getContext('2d');

const minimapTitle = document.getElementById('minimapTitle');
const minimapCanvas = document.getElementById('minimap-canvas');
const minimapCtx = minimapCanvas.getContext('2d');

// Race Mode HUD Elements
const raceHudBar = document.getElementById('raceHudBar');
const raceLapText = document.getElementById('raceLapText');
const raceTimerText = document.getElementById('raceTimerText');
const raceBestLapText = document.getElementById('raceBestLapText');
const raceGapText = document.getElementById('raceGapText');
const raceCountdown = document.getElementById('raceCountdown');
const raceFinishBanner = document.getElementById('raceFinishBanner');
const raceFinishTag = document.getElementById('raceFinishTag');
const raceFinishTitle = document.getElementById('raceFinishTitle');
const raceFinishSub = document.getElementById('raceFinishSub');
const raceFinalTime = document.getElementById('raceFinalTime');
const raceFinalBestLap = document.getElementById('raceFinalBestLap');
const btnRaceRematch = document.getElementById('btnRaceRematch');

const hudPanel = document.getElementById('hudPanel');
const modeDot = document.getElementById('modeDot');
const boostMutationBadge = document.getElementById('boostMutationBadge');
const brainStatusBadge = document.getElementById('brainStatusBadge');
const btnSoundToggle = document.getElementById('btnSoundToggle');
const soundIconMuted = document.getElementById('soundIconMuted');
const soundIconOn = document.getElementById('soundIconOn');
const soundLabel = document.getElementById('soundLabel');

const btnWorldTrack = document.getElementById('btnWorldTrack');
const btnWorldCity = document.getElementById('btnWorldCity');
const btnThemeDay = document.getElementById('btnThemeDay');
const btnThemeNight = document.getElementById('btnThemeNight');
const btnModeAI = document.getElementById('btnModeAI');
const btnModeManual = document.getElementById('btnModeManual');
const btnModeRace = document.getElementById('btnModeRace');

const statGeneration = document.getElementById('statGeneration');
const labelAlive = document.getElementById('labelAlive');
const statAlive = document.getElementById('statAlive');
const statOvertakes = document.getElementById('statOvertakes');
const statGenBest = document.getElementById('statGenBest');
const statAllTimeBest = document.getElementById('statAllTimeBest');
const statBestLaps = document.getElementById('statBestLaps');

// Track & Traffic DOM Elements
const statTrackSeed = document.getElementById('statTrackSeed');
const trackGenButtons = document.getElementById('trackGenButtons');
const btnNewTrack = document.getElementById('btnNewTrack');
const btnDefaultTrack = document.getElementById('btnDefaultTrack');
const rowAutoRotate = document.getElementById('rowAutoRotate');
const chkAutoRotate = document.getElementById('chkAutoRotate');
const trafficDivider = document.getElementById('trafficDivider');
const rowTrafficLights = document.getElementById('rowTrafficLights');
const chkTrafficLights = document.getElementById('chkTrafficLights');
const chkTraffic = document.getElementById('chkTraffic');
const trafficCountGroup = document.getElementById('trafficCountGroup');
const sliderTrafficCount = document.getElementById('sliderTrafficCount');
const valTrafficCount = document.getElementById('valTrafficCount');

const aiParamsSection = document.getElementById('aiParamsSection');
const raceParamsSection = document.getElementById('raceParamsSection');
const raceLapButtons = document.querySelectorAll('[data-racelaps]');
const sliderMutation = document.getElementById('sliderMutation');
const valMutation = document.getElementById('valMutation');
const sliderPopulation = document.getElementById('sliderPopulation');
const valPopulation = document.getElementById('valPopulation');

const speedButtons = document.querySelectorAll('[data-speed]');
const chkSensors = document.getElementById('chkSensors');
const chkBrain = document.getElementById('chkBrain');
const chkChart = document.getElementById('chkChart');
const btnNextGen = document.getElementById('btnNextGen');
const brainActionsRow = document.getElementById('brainActionsRow');
const btnSaveBrain = document.getElementById('btnSaveBrain');
const btnDiscardBrain = document.getElementById('btnDiscardBrain');
const btnExportBrain = document.getElementById('btnExportBrain');
const btnImportBrain = document.getElementById('btnImportBrain');
const inputImportBrain = document.getElementById('inputImportBrain');
const btnClearObstacles = document.getElementById('btnClearObstacles');
const hudToast = document.getElementById('hudToast');
const viewportHint = document.getElementById('viewportHint');

// Brain Visualizer & Live Evolution Chart DOM Elements
const brainPanel = document.getElementById('brain-panel');
const brainPanelTitle = document.getElementById('brainPanelTitle');
const brainCanvas = document.getElementById('brain-canvas');
const brainManualBadge = document.getElementById('brainManualBadge');
const brainVisualizer = new Visualizer(brainCanvas, 320, 216);

const chartPanel = document.getElementById('chart-panel');
const chartCanvas = document.getElementById('chart-canvas');
const evolutionChart = new EvolutionChart(chartCanvas, 304, 136);

/**
 * Builds a competent pre-tuned baseline [10, 8, 2] rival brain used when the user
 * enters Race AI before saving or training an evolved brain.
 */
function createDefaultTrainedRivalBrain() {
  const net = new NeuralNetwork(BRAIN_TOPOLOGY);
  const preset = {
    b0: [0.079, -0.578, -0.462, -0.181, -0.201, -0.566, 0.135, 0.067],
    w0: [
      [0.892, 0.558, 0.463, 0.611, 0.553, 0.055, -0.64, -0.455],
      [-0.762, -0.239, 0.504, 0.444, 1.013, -0.539, -0.235, -0.716],
      [0.209, -0.716, 0.29, -0.071, 0.434, 0.59, 0.681, -0.207],
      [-0.619, -0.173, -1.206, 0.42, 0.775, 0.369, -0.389, 0.191],
      [0.439, 0.249, 0.421, 0.099, 0.273, 0.523, 0.847, -0.209],
      [-0.68, -0.58, -0.624, -0.898, -0.164, 0.582, -0.27, 0.103],
      [-1.184, 0.063, -0.627, -0.751, -0.373, -0.205, -0.371, -0.233],
      [-0.031, -0.425, -0.007, 0.453, 0.078, -0.801, -0.993, -0.347],
      [1.068, 1.317, -0.768, -0.051, -0.48, -0.222, 0.598, -0.3],
      [-1.361, -0.463, 0.195, 0.128, -0.038, 0.286, 0.152, 0.457]
    ],
    b1: [0.037, 0.51],
    w1: [
      [-0.992, 0.512],
      [1.192, -0.138],
      [0.227, -0.007],
      [-1.121, 0.96],
      [-0.481, -0.195],
      [0.4, -0.768],
      [-0.977, -0.264],
      [0.095, -0.718]
    ]
  };

  net.levels[0].biases = [...preset.b0];
  net.levels[0].weights = preset.w0.map((r) => [...r]);
  net.levels[1].biases = [...preset.b1];
  net.levels[1].weights = preset.w1.map((r) => [...r]);
  return net;
}

const fallbackPreviewBrain = createDefaultTrainedRivalBrain();

// Worlds & Traffic Manager
const trackWorld = new World();
const cityWorld = new CityWorld();
let activeWorld = trackWorld;

const trafficManager = new TrafficManager(4.4);
const audioEngine = new AudioEngine();

const state = {
  worldMode: 'TRACK', // 'TRACK' | 'CITY'
  mode: 'AI', // 'AI' | 'MANUAL' | 'RACE'
  generation: 1,
  populationSize: 50,
  mutationRate: 0.15,
  simSpeed: 1,
  isNight: false,
  showSensors: true,
  showBrain: true,
  showChart: true,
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
  toastTimer: null,
  race: {
    targetLaps: 2,
    phase: 'COUNTDOWN', // 'COUNTDOWN' | 'RACING' | 'FINISHED'
    countdownTicks: COUNTDOWN_TICKS,
    goFlashTicks: 0,
    raceTicks: 0,
    lapStartTick: 0,
    bestLapTicks: null,
    playerCar: null,
    rivalCar: null,
    rivalSourceLabel: 'Default Rival'
  }
};

const spawn = activeWorld.getSpawnPoint();
const camera = {
  x: spawn.x,
  y: spawn.y,
  zoom: 0.78,
  targetZoom: 0.78,
  viewportWidth: window.innerWidth,
  viewportHeight: window.innerHeight
};

function formatRaceTicks(ticks) {
  const totalSec = Math.max(0, ticks) / 60;
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const centis = Math.floor((totalSec - Math.floor(totalSec)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(
    centis
  ).padStart(2, '0')}`;
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  camera.viewportWidth = window.innerWidth;
  camera.viewportHeight = window.innerHeight;
  canvas.width = Math.floor(camera.viewportWidth * dpr);
  canvas.height = Math.floor(camera.viewportHeight * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  minimapCanvas.width = Math.round(MINIMAP_SIZE * dpr);
  minimapCanvas.height = Math.round(MINIMAP_SIZE * dpr);
  minimapCtx.setTransform(dpr, 0, 0, dpr, 0, 0);

  brainVisualizer.syncSize(320, 216);
  evolutionChart.syncSize(304, 136);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function showToast(message, { danger = false } = {}) {
  hudToast.textContent = message;
  hudToast.classList.toggle('danger', danger);
  hudToast.classList.add('active');
  if (state.toastTimer) clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => {
    hudToast.classList.remove('active');
    hudToast.classList.remove('danger');
  }, 2200);
}

function syncSoundButtonUI() {
  const isOn = !audioEngine.muted;
  btnSoundToggle.classList.toggle('active', isOn);
  btnSoundToggle.setAttribute('aria-pressed', String(isOn));
  soundIconMuted.hidden = isOn;
  soundIconOn.hidden = !isOn;
  soundLabel.textContent = isOn ? 'Sound On' : 'Muted';
}

function toggleSound() {
  const muted = audioEngine.toggleMute();
  syncSoundButtonUI();
  showToast(muted ? 'Sound Muted' : 'Synthesized Web Audio ON');
}

function setSimSpeed(speed) {
  state.simSpeed = speed;
  speedButtons.forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.speed) === speed);
  });
}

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

function selectRivalBrain() {
  const saved = loadSavedBrain();
  if (saved) {
    return { brain: saved, label: 'Saved Brain', isFallback: false };
  }
  if (
    state.championEntry &&
    state.championEntry.brain &&
    state.championEntry.bestDistance >= 1500
  ) {
    return {
      brain: NeuralNetwork.clone(state.championEntry.brain),
      label: 'Best Evolved Brain',
      isFallback: false
    };
  }
  return {
    brain: createDefaultTrainedRivalBrain(),
    label: 'Default AI Rival',
    isFallback: true
  };
}

function updateStatusBadges() {
  const hasSaved = Boolean(localStorage.getItem(STORAGE_KEY));
  if (state.mode === 'RACE') {
    brainStatusBadge.textContent = state.race.rivalSourceLabel;
    brainStatusBadge.classList.toggle('saved', hasSaved);
  } else if (hasSaved) {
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
  state.race.playerCar = null;
  state.race.rivalCar = null;
}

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
 * Synchronizes HUD visibility for Track vs City and AI vs Manual vs Race AI modes.
 */
function syncModeControlsUI() {
  const isCity = state.worldMode === 'CITY';
  const isAI = state.mode === 'AI';
  const isManual = state.mode === 'MANUAL';
  const isRace = state.mode === 'RACE';

  btnWorldTrack.classList.toggle('active', !isCity);
  btnWorldCity.classList.toggle('active', isCity);
  btnModeAI.classList.toggle('active', isAI);
  btnModeManual.classList.toggle('active', isManual);
  btnModeRace.classList.toggle('active', isRace);

  modeDot.classList.toggle('manual', isManual);
  modeDot.classList.toggle('race', isRace);

  minimapTitle.textContent = isCity ? 'City Radar' : 'Track Radar';
  brainPanelTitle.innerHTML = isRace
    ? 'Rival Brain &middot; [10, 8, 2]'
    : 'Live Brain &middot; [10, 8, 2]';

  trackGenButtons.hidden = isCity;
  rowAutoRotate.hidden = isCity || !isAI;
  rowTrafficLights.hidden = !isCity;
  trafficDivider.hidden = false;

  aiParamsSection.hidden = !isAI;
  raceParamsSection.hidden = !isRace;
  brainActionsRow.hidden = !isAI;

  raceHudBar.hidden = !isRace;
  if (!isRace) {
    raceCountdown.hidden = true;
    raceFinishBanner.hidden = true;
  }

  labelAlive.textContent = isAI ? 'Alive' : isRace ? 'Rank' : 'Status';
  btnNextGen.textContent = isAI
    ? 'Next Generation'
    : isRace
      ? 'Restart Race (R)'
      : 'Reset Car (R)';

  brainPanel.classList.toggle('manual-mode', isManual);
  brainManualBadge.hidden = !isManual;

  if (isRace) {
    viewportHint.innerHTML =
      'Race vs AI: WASD / Arrows &bull; R to restart race &bull; Scroll to zoom';
  } else if (isManual) {
    viewportHint.innerHTML = isCity
      ? 'Free-Roam City: WASD / Arrows &bull; R to reset &bull; Scroll to zoom'
      : 'WASD / Arrows to drive &bull; R to reset &bull; Click road for obstacles';
  } else {
    viewportHint.innerHTML =
      'Click road to add/remove obstacle &bull; Scroll to zoom';
  }
}

/**
 * Starts or restarts a head-to-head Human vs AI Rival race on `activeWorld`.
 */
function startRace({ announceFallback = false } = {}) {
  disposeCars();
  // Keep City circuit route barriers active during Race AI so both cars race the same route
  activeWorld.setRouteRestrictions(true);
  activeWorld.resetSignals();
  trafficManager.reset(activeWorld);

  const activeTraffic = trafficManager.activeCars;
  const activeStopLines = activeWorld.getActiveStopLines();
  const { x, y, angle } = activeWorld.getSpawnPoint();

  // Left-hand unit normal for side-by-side grid slots (+/- 21px from centerline)
  const lx = -Math.cos(angle);
  const ly = Math.sin(angle);
  const gridOffset = 21;

  const playerCar = new Car(
    x + lx * gridOffset,
    y + ly * gridOffset,
    26,
    46,
    'MANUAL',
    angle
  );
  playerCar.isPlayerRacer = true;

  const rivalCar = new Car(
    x - lx * gridOffset,
    y - ly * gridOffset,
    26,
    46,
    'AI',
    angle
  );
  rivalCar.isRival = true;

  const rivalInfo = selectRivalBrain();
  rivalCar.brain = rivalInfo.brain;

  // Prime initial metrics & sensor rays on starting grid
  activeWorld.updateCarMetrics(playerCar);
  activeWorld.updateCarMetrics(rivalCar);
  playerCar.sensor.update(
    activeWorld.borders,
    activeWorld.obstacles,
    activeTraffic,
    activeStopLines
  );
  rivalCar.sensor.update(
    activeWorld.borders,
    activeWorld.obstacles,
    activeTraffic,
    activeStopLines
  );

  // Run one initial forward pass so Rival Brain visualizer displays live starting weights/inputs
  const initInputs = [...rivalCar.sensor.values, 0];
  NeuralNetwork.feedForward(initInputs, rivalCar.brain);

  state.cars = [rivalCar, playerCar];
  state.leaderCar = playerCar;

  state.race.playerCar = playerCar;
  state.race.rivalCar = rivalCar;
  state.race.rivalSourceLabel = rivalInfo.label;
  state.race.phase = 'COUNTDOWN';
  state.race.countdownTicks = COUNTDOWN_TICKS;
  state.race.goFlashTicks = 0;
  state.race.raceTicks = 0;
  state.race.lapStartTick = 0;
  state.race.bestLapTicks = null;

  raceFinishBanner.hidden = true;
  raceCountdown.hidden = false;
  raceCountdown.classList.remove('go');
  raceCountdown.textContent = '3';
  audioEngine.playCountdownBeep(3);

  camera.x = playerCar.x;
  camera.y = playerCar.y;

  updateStatusBadges();
  syncHUD();

  if (announceFallback && rivalInfo.isFallback) {
    showToast('No saved brain — racing default trained AI');
  }
}

function restartCurrentPopulationOnWorld({ resetRecords = false } = {}) {
  if (state.mode === 'RACE') {
    if (resetRecords) resetPerTrackMetrics();
    startRace();
    return;
  }

  const existingBrains =
    state.mode === 'AI' && state.cars.length > 0
      ? state.cars.map((c) => ({
          brain: NeuralNetwork.clone(c.brain),
          isElite: Boolean(c.isElite)
        }))
      : null;

  if (resetRecords) {
    resetPerTrackMetrics();
  } else {
    state.genBestDistance = 0;
    state.improvedRecordThisGen = false;
  }

  activeWorld.setRouteRestrictions(state.mode !== 'MANUAL');
  activeWorld.resetSignals();
  trafficManager.reset(activeWorld);
  const activeTraffic = trafficManager.activeCars;
  const activeStopLines = activeWorld.getActiveStopLines();

  if (existingBrains && existingBrains.length > 0) {
    disposeCars();
    const { x, y, angle } = activeWorld.getSpawnPoint();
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
      car.sensor.update(
        activeWorld.borders,
        activeWorld.obstacles,
        activeTraffic,
        activeStopLines
      );
      state.cars.push(car);
    }
    state.leaderCar = state.cars[0];
    updateStatusBadges();
    syncHUD();
  } else {
    spawnSimulation();
  }
}

function snapshotTopBrainIfAI() {
  if (state.mode === 'AI' && state.cars.length > 0) {
    const topCar = [...state.cars].sort((a, b) => b.fitness - a.fitness)[0];
    if (
      topCar &&
      topCar.bestDistance >= 1500 &&
      (!state.championEntry || topCar.fitness > state.championEntry.fitness)
    ) {
      state.championEntry = {
        brain: NeuralNetwork.clone(topCar.brain),
        fitness: topCar.fitness,
        bestDistance: topCar.bestDistance
      };
    }
  }
}

function setWorldMode(nextWorldMode) {
  if (state.worldMode === nextWorldMode) return;
  snapshotTopBrainIfAI();

  state.worldMode = nextWorldMode;
  activeWorld = nextWorldMode === 'CITY' ? cityWorld : trackWorld;
  activeWorld.clearObstacles();
  activeWorld.setRouteRestrictions(state.mode !== 'MANUAL');
  evolutionChart.markTrackSwitch();

  syncModeControlsUI();
  restartCurrentPopulationOnWorld({ resetRecords: true });

  const pt = activeWorld.getSpawnPoint();
  camera.x = pt.x;
  camera.y = pt.y;
  camera.targetZoom = nextWorldMode === 'CITY' ? 0.72 : 0.78;

  showToast(
    nextWorldMode === 'CITY'
      ? 'Switched to City Map — brains preserved'
      : 'Switched to Track Mode — brains preserved'
  );
}

function changeTrack({ useDefault = false, seed = null } = {}) {
  if (state.worldMode !== 'TRACK') return;
  snapshotTopBrainIfAI();

  trackWorld.clearObstacles();
  if (useDefault) {
    trackWorld.loadDefaultTrack();
  } else {
    trackWorld.generateTrack(seed);
  }
  evolutionChart.markTrackSwitch();

  restartCurrentPopulationOnWorld({ resetRecords: true });
  const pt = trackWorld.getSpawnPoint();
  camera.x = pt.x;
  camera.y = pt.y;
}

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

function spawnSimulation(parentPool = null) {
  if (state.mode === 'RACE') {
    startRace();
    return;
  }

  disposeCars();
  state.genBestDistance = 0;
  state.improvedRecordThisGen = false;

  activeWorld.setRouteRestrictions(state.mode !== 'MANUAL');
  activeWorld.resetSignals();
  trafficManager.reset(activeWorld);
  const activeTraffic = trafficManager.activeCars;
  const activeStopLines = activeWorld.getActiveStopLines();
  const { x, y, angle } = activeWorld.getSpawnPoint();

  if (state.mode === 'MANUAL') {
    const manualCar = new Car(x, y, 26, 46, 'MANUAL', angle);
    manualCar.sensor.update(
      activeWorld.borders,
      activeWorld.obstacles,
      activeTraffic,
      activeStopLines
    );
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
        const srcEntry = pool[Math.min(i, pool.length - 1)];
        car.brain = NeuralNetwork.clone(srcEntry.brain);
        car.isElite = true;
      } else if (i < eliteCount + fineCount) {
        const parent = pickTop4Parent(pool);
        car.brain = NeuralNetwork.clone(parent);
        const sigma = lerp(0.05, 0.12, Math.random()) * sigmaBoost;
        NeuralNetwork.mutate(car.brain, sigma);
      } else if (i < eliteCount + fineCount + explorerCount) {
        const parent = pickTop4Parent(pool);
        car.brain = NeuralNetwork.clone(parent);
        const sigma = lerp(0.2, 0.35, Math.random()) * sigmaBoost;
        NeuralNetwork.mutate(car.brain, sigma);
      }
    }

    car.sensor.update(
      activeWorld.borders,
      activeWorld.obstacles,
      activeTraffic,
      activeStopLines
    );
    state.cars.push(car);
  }

  state.leaderCar = state.cars[0];
  updateStatusBadges();
  syncHUD();
}

function advanceGeneration({ rotateReason = null } = {}) {
  if (state.mode === 'RACE') {
    startRace();
    showToast('Race restarted!');
    return;
  }

  if (state.mode === 'MANUAL') {
    spawnSimulation();
    showToast('Car and traffic reset to start');
    return;
  }

  const ranked = [...state.cars].sort((a, b) => b.fitness - a.fitness);

  const parentPool = ranked
    .slice(0, Math.min(4, ranked.length))
    .map((c) => ({
      brain: NeuralNetwork.clone(c.brain),
      fitness: c.fitness,
      bestDistance: c.bestDistance
    }));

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

  let distSum = 0;
  for (let i = 0; i < state.cars.length; i++) {
    distSum += state.cars[i].bestDistance;
  }
  const genAvgDist = state.cars.length > 0 ? distSum / state.cars.length : 0;

  evolutionChart.recordGeneration({
    gen: state.generation,
    allTimeBestM: state.allTimeBestDistance / PIXELS_PER_METER,
    genBestM: state.genBestDistance / PIXELS_PER_METER,
    genAvgM: genAvgDist / PIXELS_PER_METER,
    rotatedTrack: rotateReason === 'lap_mastered'
  });

  state.generation += 1;

  if (rotateReason === 'lap_mastered' && state.worldMode === 'TRACK') {
    trackWorld.clearObstacles();
    const newSeed = trackWorld.generateTrack();
    resetPerTrackMetrics();
    const pt = trackWorld.getSpawnPoint();
    camera.x = pt.x;
    camera.y = pt.y;
    showToast(`Lap mastered! Transferring brains → Track #${newSeed}`);
  }

  spawnSimulation(parentPool);
}

// Switch between AI Evolution, Manual Drive, and Race AI
function setMode(nextMode) {
  if (state.mode === nextMode) return;
  snapshotTopBrainIfAI();

  state.mode = nextMode;

  // Default human driving modes to 1x real-time simulation speed
  if (nextMode === 'MANUAL' || nextMode === 'RACE') {
    setSimSpeed(1);
  }

  activeWorld.setRouteRestrictions(nextMode !== 'MANUAL');
  syncModeControlsUI();

  if (nextMode === 'RACE') {
    startRace({ announceFallback: true });
  } else {
    spawnSimulation();
    const pt = activeWorld.getSpawnPoint();
    camera.x = pt.x;
    camera.y = pt.y;
    if (state.worldMode === 'CITY' && nextMode === 'MANUAL') {
      showToast('Manual Free-Roam unlocked across all city streets');
    }
  }
}

function syncHUD() {
  statGeneration.textContent = state.mode === 'AI' ? String(state.generation) : '—';

  if (state.worldMode === 'CITY') {
    statTrackSeed.textContent =
      state.mode === 'MANUAL' ? 'City: Free-Roam' : 'City: Circuit (5×5)';
  } else {
    statTrackSeed.textContent = trackWorld.isDefaultTrack
      ? 'Track: Default'
      : trackWorld.trackName;
  }

  if (state.mode === 'RACE') {
    const pCar = state.race.playerCar;
    const rCar = state.race.rivalCar;
    const pDist = pCar ? pCar.distance : 0;
    const rDist = rCar ? rCar.distance : 0;
    const gapM = (pDist - rDist) / PIXELS_PER_METER;
    const playerAhead = gapM >= -0.04;

    statAlive.textContent = playerAhead ? '1st / 2' : '2nd / 2';
    statOvertakes.textContent = pCar ? String(pCar.overtakes) : '0';
    statGenBest.textContent = `${((pCar ? pCar.bestDistance : 0) / PIXELS_PER_METER).toFixed(
      1
    )} m`;
    statAllTimeBest.textContent = `${(state.allTimeBestDistance / PIXELS_PER_METER).toFixed(
      1
    )} m`;
    statBestLaps.textContent = pCar ? String(pCar.bestLaps) : '0';

    // Sync top-center live Race HUD Bar
    const currentLap = Math.min(
      state.race.targetLaps,
      (pCar ? pCar.bestLaps : 0) + 1
    );
    raceLapText.textContent = `${currentLap} / ${state.race.targetLaps}`;
    raceTimerText.textContent = formatRaceTicks(state.race.raceTicks);
    raceBestLapText.textContent =
      state.race.bestLapTicks !== null
        ? formatRaceTicks(state.race.bestLapTicks)
        : '—';

    const absGap = Math.abs(gapM).toFixed(1);
    if (playerAhead) {
      raceGapText.textContent = `1st · +${absGap}m`;
      raceGapText.classList.add('pos-lead');
      raceGapText.classList.remove('pos-behind');
    } else {
      raceGapText.textContent = `2nd · -${absGap}m`;
      raceGapText.classList.add('pos-behind');
      raceGapText.classList.remove('pos-lead');
    }
  } else if (state.mode === 'MANUAL') {
    const car = state.cars[0];
    statAlive.textContent = car && car.damaged ? 'Crash' : 'Drive';
    statOvertakes.textContent = car ? String(car.overtakes) : '0';
    const curM = ((car ? car.bestDistance : 0) / PIXELS_PER_METER).toFixed(1);
    const allM = (state.allTimeBestDistance / PIXELS_PER_METER).toFixed(1);
    statGenBest.textContent = `${curM} m`;
    statAllTimeBest.textContent = `${allM} m`;
    statBestLaps.textContent = String(state.bestLapsOnTrack);
  } else {
    let aliveCount = 0;
    for (let i = 0; i < state.cars.length; i++) {
      if (!state.cars[i].damaged) aliveCount++;
    }
    statAlive.textContent = `${aliveCount}/${state.cars.length}`;
    statOvertakes.textContent = state.leaderCar ? String(state.leaderCar.overtakes) : '0';
    statGenBest.textContent = `${(state.genBestDistance / PIXELS_PER_METER).toFixed(1)} m`;
    statAllTimeBest.textContent = `${(state.allTimeBestDistance / PIXELS_PER_METER).toFixed(1)} m`;
    statBestLaps.textContent = String(state.bestLapsOnTrack);
  }

  const obsCount = activeWorld.obstacles.length;
  btnClearObstacles.hidden = obsCount === 0;
  if (obsCount > 0) {
    btnClearObstacles.textContent = `Clear Obstacles (${obsCount})`;
  }
}

/**
 * Handles 1.5s crash penalty respawning for either racer during Race AI.
 */
function handleRacerRespawn(car, activeTraffic, isPlayer) {
  if (!car.damaged) return;

  if (car.respawnTicks <= 0) {
    car.respawnTicks = RESPAWN_PENALTY_TICKS;
    if (isPlayer) {
      showToast(
        car.ranRedLight
          ? 'Red light! 1.5s respawn penalty'
          : 'Crashed! Respawning in 1.5s...',
        { danger: true }
      );
    }
    return;
  }

  car.respawnTicks -= 1;
  if (car.respawnTicks <= 0) {
    const pullback = car.ranRedLight ? 38 : 12;
    const safeProgress = Math.max(0, (car._unwrappedProgress || 0) - pullback);
    car._unwrappedProgress = safeProgress;
    const pose = activeWorld.sampleAtArc(
      activeWorld.startArcPos + safeProgress,
      isPlayer ? 16 : -16
    );
    car.respawnAtPose(pose, activeWorld, activeTraffic);
  }
}

function stepRaceSimulation() {
  const { playerCar, rivalCar } = state.race;
  if (!playerCar || !rivalCar) return;

  state.leaderCar = playerCar;

  // 1. Pre-race 3 - 2 - 1 Countdown (hold racers & traffic on grid)
  if (state.race.phase === 'COUNTDOWN') {
    const prevSec = Math.ceil(state.race.countdownTicks / 60);
    state.race.countdownTicks -= 1;
    if (state.race.countdownTicks > 0) {
      const sec = Math.ceil(state.race.countdownTicks / 60);
      if (sec !== prevSec) {
        audioEngine.playCountdownBeep(sec);
      }
      raceCountdown.textContent = String(sec);
      raceCountdown.classList.remove('go');
      raceCountdown.hidden = false;
    } else {
      state.race.phase = 'RACING';
      state.race.goFlashTicks = GO_BANNER_TICKS;
      raceCountdown.textContent = 'GO!';
      raceCountdown.classList.add('go');
      raceCountdown.hidden = false;
      audioEngine.playCountdownBeep('GO');
    }
    return;
  }

  if (state.race.phase === 'FINISHED') {
    return;
  }

  // Fade out 'GO!' banner shortly after launch
  if (state.race.goFlashTicks > 0) {
    state.race.goFlashTicks -= 1;
    if (state.race.goFlashTicks === 0) {
      raceCountdown.hidden = true;
    }
  }

  // 2. Active Racing Tick
  state.race.raceTicks += 1;
  activeWorld.updateSignals();
  trafficManager.update(activeWorld);
  const activeTraffic = trafficManager.activeCars;

  if (!playerCar.damaged) {
    playerCar.update(activeWorld, activeTraffic);
    // In Race AI, crossing an active red stop-line also triggers the 1.5s penalty for fair rules
    if (playerCar.manualRedLightAlert) {
      playerCar.damaged = true;
      playerCar.ranRedLight = true;
      audioEngine.playRedLightBuzz();
    } else if (playerCar.damaged) {
      audioEngine.playCrash();
    }
  }
  if (!rivalCar.damaged) {
    rivalCar.update(activeWorld, activeTraffic);
  }

  handleRacerRespawn(playerCar, activeTraffic, true);
  handleRacerRespawn(rivalCar, activeTraffic, false);

  // Track Player lap split times
  if (playerCar.completedNewLap) {
    const lapTicks = state.race.raceTicks - state.race.lapStartTick;
    if (
      lapTicks > 30 &&
      (state.race.bestLapTicks === null || lapTicks < state.race.bestLapTicks)
    ) {
      state.race.bestLapTicks = lapTicks;
    }
    state.race.lapStartTick = state.race.raceTicks;
    if (playerCar.bestLaps < state.race.targetLaps) {
      audioEngine.playLapChime({ isWin: false });
    }
  }

  const maxDist = Math.max(playerCar.bestDistance, rivalCar.bestDistance);
  if (maxDist > state.allTimeBestDistance) {
    state.allTimeBestDistance = maxDist;
  }

  // 3. Checkered Flag Finish Condition
  const targetLaps = state.race.targetLaps;
  const playerDone = playerCar.bestLaps >= targetLaps;
  const rivalDone = rivalCar.bestLaps >= targetLaps;

  if (playerDone || rivalDone) {
    state.race.phase = 'FINISHED';
    raceCountdown.hidden = true;

    const playerWon =
      playerDone && (!rivalDone || playerCar.distance >= rivalCar.distance);
    if (playerWon) {
      audioEngine.playLapChime({ isWin: true });
    } else {
      audioEngine.playRedLightBuzz();
    }
    const marginM = Math.abs(playerCar.distance - rivalCar.distance) / PIXELS_PER_METER;

    raceFinishTag.textContent = `${
      state.worldMode === 'CITY' ? 'City Circuit' : trackWorld.trackName
    } · ${targetLaps} ${targetLaps === 1 ? 'Lap' : 'Laps'}`;
    raceFinishTitle.textContent = playerWon ? 'You Win!' : 'AI Wins!';
    raceFinishTitle.classList.toggle('ai-win', !playerWon);
    raceFinishSub.textContent = playerWon
      ? `Finished +${marginM.toFixed(1)}m ahead of ${state.race.rivalSourceLabel}`
      : `${state.race.rivalSourceLabel} finished +${marginM.toFixed(1)}m ahead`;

    raceFinalTime.textContent = formatRaceTicks(state.race.raceTicks);
    raceFinalBestLap.textContent =
      state.race.bestLapTicks !== null
        ? formatRaceTicks(state.race.bestLapTicks)
        : formatRaceTicks(Math.round(state.race.raceTicks / targetLaps));
    raceFinishBanner.hidden = false;
  }
}

function stepSimulation() {
  if (state.mode === 'RACE') {
    stepRaceSimulation();
    return;
  }

  activeWorld.updateSignals();
  trafficManager.update(activeWorld);
  const activeTraffic = trafficManager.activeCars;

  const prevLeader = state.leaderCar;
  const wasPrevLeaderDamaged = prevLeader ? prevLeader.damaged : true;

  let aliveCount = 0;
  let bestAliveCar = null;
  let bestOverallCar = state.cars[0] || null;
  let genMaxDist = 0;
  let genMaxLaps = 0;

  for (let i = 0; i < state.cars.length; i++) {
    const car = state.cars[i];
    if (!car.damaged) {
      car.update(activeWorld, activeTraffic);
      if (car.manualRedLightAlert) {
        showToast('Red Light!', { danger: true });
        audioEngine.playRedLightBuzz();
      }
      if (state.mode === 'MANUAL') {
        if (car.damaged) {
          audioEngine.playCrash();
        } else if (car.completedNewLap) {
          audioEngine.playLapChime({ isWin: false });
        }
      }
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

  if (
    state.mode === 'AI' &&
    state.simSpeed < 5 &&
    prevLeader &&
    !wasPrevLeaderDamaged &&
    prevLeader.damaged
  ) {
    if (prevLeader.ranRedLight) {
      audioEngine.playRedLightBuzz();
    } else {
      audioEngine.playCrash();
    }
  }

  if (genMaxLaps > state.bestLapsOnTrack) {
    state.bestLapsOnTrack = genMaxLaps;
    if (state.mode === 'AI') {
      audioEngine.playLapChime({ isWin: false });
    }
  }

  state.leaderCar = bestAliveCar || bestOverallCar;

  if (
    state.worldMode === 'TRACK' &&
    state.mode === 'AI' &&
    state.autoRotateTrack &&
    state.leaderCar &&
    state.leaderCar.bestLaps >= MASTERY_ROTATE_LAPS
  ) {
    advanceGeneration({ rotateReason: 'lap_mastered' });
    return;
  }

  if (state.mode === 'AI' && aliveCount === 0 && state.cars.length > 0) {
    advanceGeneration();
  }
}

function render() {
  const isNight = state.isNight;
  ctx.fillStyle = isNight ? '#050811' : '#0b0f17';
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

  activeWorld.draw(ctx, camera, { isNight });
  trafficManager.draw(ctx, { isNight });

  if (state.mode === 'RACE') {
    const { rivalCar, playerCar } = state.race;
    if (rivalCar) {
      rivalCar.draw(ctx, {
        isHero: true,
        showSensors: state.showSensors,
        isNight
      });
    }
    if (playerCar) {
      playerCar.draw(ctx, {
        isLeader: true,
        showSensors: false,
        isNight
      });
    }
  } else {
    for (let i = 0; i < state.cars.length; i++) {
      const car = state.cars[i];
      if (car === state.leaderCar) continue;
      car.draw(ctx, { isLeader: false, showSensors: false, isNight });
    }

    if (state.leaderCar) {
      state.leaderCar.draw(ctx, {
        isLeader: true,
        showSensors: state.showSensors,
        isNight
      });
    }
  }

  ctx.restore();

  // Render Minimap once per animation frame (Player = cyan, AI Rival = amber)
  activeWorld.drawMinimap(minimapCtx, MINIMAP_SIZE, MINIMAP_SIZE, {
    leaderCar: state.leaderCar,
    rivalCar: state.mode === 'RACE' ? state.race.rivalCar : null,
    trafficCars: trafficManager.activeCars,
    isManual: state.mode === 'MANUAL',
    isNight
  });

  // Render Neural Network Visualizer once per animation frame
  if (state.showBrain) {
    let activeBrain = fallbackPreviewBrain;
    if (state.mode === 'RACE' && state.race.rivalCar && state.race.rivalCar.brain) {
      activeBrain = state.race.rivalCar.brain;
    } else if (state.mode === 'AI' && state.leaderCar && state.leaderCar.brain) {
      activeBrain = state.leaderCar.brain;
    } else if (state.championEntry && state.championEntry.brain) {
      activeBrain = state.championEntry.brain;
    }
    brainVisualizer.render(activeBrain);
  }

  // Render Live Evolution Chart once per animation frame
  if (state.showChart) {
    let livePoint = null;
    if (state.mode === 'AI' && state.cars.length > 0) {
      let sumBest = 0;
      for (let i = 0; i < state.cars.length; i++) {
        sumBest += state.cars[i].bestDistance;
      }
      livePoint = {
        gen: state.generation,
        allTimeBestM: state.allTimeBestDistance / PIXELS_PER_METER,
        genBestM: state.genBestDistance / PIXELS_PER_METER,
        genAvgM: sumBest / state.cars.length / PIXELS_PER_METER
      };
    }
    evolutionChart.render(livePoint);
  }
}

function animate() {
  for (let s = 0; s < state.simSpeed; s++) {
    stepSimulation();
  }

  const activeAudioCar =
    state.mode === 'RACE'
      ? state.race.playerCar
      : state.mode === 'MANUAL'
        ? state.cars[0]
        : state.leaderCar;
  audioEngine.updateFrame(activeAudioCar, {
    simSpeed: state.simSpeed,
    isActiveDriving: state.mode !== 'RACE' || state.race.phase === 'RACING'
  });

  render();
  syncHUD();
  requestAnimationFrame(animate);
}

// UI & Canvas Event Bindings
btnWorldTrack.addEventListener('click', () => setWorldMode('TRACK'));
btnWorldCity.addEventListener('click', () => setWorldMode('CITY'));
btnModeAI.addEventListener('click', () => setMode('AI'));
btnModeManual.addEventListener('click', () => setMode('MANUAL'));
btnModeRace.addEventListener('click', () => setMode('RACE'));

btnRaceRematch.addEventListener('click', () => {
  startRace();
});

raceLapButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    raceLapButtons.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.race.targetLaps = Number(btn.dataset.racelaps) || 2;
    if (state.mode === 'RACE') {
      startRace();
    }
  });
});

function setNightMode(enableNight) {
  if (state.isNight === enableNight) return;
  state.isNight = enableNight;
  btnThemeDay.classList.toggle('active', !enableNight);
  btnThemeNight.classList.toggle('active', enableNight);
  if (document.body && document.body.classList) {
    document.body.classList.toggle('night-mode', enableNight);
  }
  showToast(enableNight ? 'Night Mode enabled' : 'Day Mode enabled');
}

btnThemeDay.addEventListener('click', () => setNightMode(false));
btnThemeNight.addEventListener('click', () => setNightMode(true));

btnNewTrack.addEventListener('click', () => {
  changeTrack({ useDefault: false });
  showToast(`Generated ${trackWorld.trackName} — brains preserved`);
});

btnDefaultTrack.addEventListener('click', () => {
  changeTrack({ useDefault: true });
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

chkTrafficLights.addEventListener('change', (e) => {
  cityWorld.trafficLightsEnabled = e.target.checked;
  restartCurrentPopulationOnWorld({ resetRecords: true });
  showToast(
    cityWorld.trafficLightsEnabled
      ? 'City Traffic Lights ON'
      : 'City Traffic Lights OFF'
  );
});

chkTraffic.addEventListener('change', (e) => {
  trafficManager.enabled = e.target.checked;
  trafficCountGroup.hidden = !trafficManager.enabled;
  restartCurrentPopulationOnWorld({ resetRecords: true });
  showToast(
    trafficManager.enabled
      ? `NPC Traffic ON (${trafficManager.count} cars)`
      : 'NPC Traffic OFF'
  );
});

sliderTrafficCount.addEventListener('input', (e) => {
  const count = Number(e.target.value);
  trafficManager.count = count;
  valTrafficCount.textContent = String(count);
});

sliderTrafficCount.addEventListener('change', () => {
  restartCurrentPopulationOnWorld({ resetRecords: true });
  showToast(`Spawned ${trafficManager.count} NPC traffic cars`);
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
    setSimSpeed(Number(btn.dataset.speed) || 1);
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

chkChart.addEventListener('change', (e) => {
  state.showChart = e.target.checked;
  chartPanel.hidden = !state.showChart;
});

function isValidNetworkPayload(net) {
  if (!NeuralNetwork.matchesShape(net, BRAIN_TOPOLOGY)) return false;
  for (let l = 0; l < net.levels.length; l++) {
    const lvl = net.levels[l];
    const inLen = lvl.inputs.length;
    const outLen = lvl.outputs.length;
    if (
      !Array.isArray(lvl.biases) ||
      lvl.biases.length !== outLen ||
      !lvl.biases.every(Number.isFinite)
    ) {
      return false;
    }
    if (!Array.isArray(lvl.weights) || lvl.weights.length !== inLen) {
      return false;
    }
    for (let i = 0; i < inLen; i++) {
      const row = lvl.weights[i];
      if (
        !Array.isArray(row) ||
        row.length !== outLen ||
        !row.every(Number.isFinite)
      ) {
        return false;
      }
    }
  }
  return true;
}

export function createBrainExportPayload() {
  const bestInGen = [...state.cars].sort((a, b) => b.fitness - a.fitness)[0];
  const candidate =
    (state.mode === 'AI' && bestInGen && bestInGen.brain) ||
    (state.mode === 'RACE' && state.race.rivalCar && state.race.rivalCar.brain) ||
    (state.championEntry && state.championEntry.brain) ||
    loadSavedBrain();

  if (!candidate) return null;

  const bestDistPx = Math.max(
    state.allTimeBestDistance,
    bestInGen ? bestInGen.bestDistance : 0,
    state.championEntry ? state.championEntry.bestDistance : 0
  );

  return {
    version: 3,
    topology: [...BRAIN_TOPOLOGY],
    mode: state.worldMode.toLowerCase(),
    generation: state.generation,
    bestDistance: Number((bestDistPx / PIXELS_PER_METER).toFixed(1)),
    network: NeuralNetwork.clone(candidate)
  };
}

export function importBrainFromJson(rawJsonText) {
  let parsed = null;
  try {
    parsed = JSON.parse(rawJsonText);
  } catch {
    showToast('Invalid JSON file — could not parse', { danger: true });
    return false;
  }

  if (!parsed || typeof parsed !== 'object') {
    showToast('Invalid brain JSON structure', { danger: true });
    return false;
  }

  if (parsed.topology !== undefined) {
    const validTopo =
      Array.isArray(parsed.topology) &&
      parsed.topology.length === BRAIN_TOPOLOGY.length &&
      parsed.topology.every((n, idx) => n === BRAIN_TOPOLOGY[idx]);
    if (!validTopo) {
      showToast('Incompatible topology — expected [10, 8, 2]', { danger: true });
      return false;
    }
  }

  const netCandidate =
    parsed.network && typeof parsed.network === 'object'
      ? parsed.network
      : parsed;

  if (!isValidNetworkPayload(netCandidate)) {
    showToast('Invalid [10, 8, 2] network weights or biases', { danger: true });
    return false;
  }

  const importedBrain = NeuralNetwork.clone(netCandidate);
  localStorage.setItem(STORAGE_KEY, JSON.stringify(importedBrain));

  const importedBestM =
    Number.isFinite(parsed.bestDistance) && parsed.bestDistance >= 0
      ? parsed.bestDistance
      : 160;
  const importedBestPx = importedBestM * PIXELS_PER_METER;

  state.championEntry = {
    brain: NeuralNetwork.clone(importedBrain),
    fitness: Math.max(100, importedBestPx),
    bestDistance: importedBestPx
  };
  state.runnerUpEntry = null;

  if (Number.isFinite(parsed.generation) && parsed.generation >= 1) {
    state.generation = Math.max(1, Math.floor(parsed.generation));
  }

  if (state.mode === 'RACE') {
    startRace();
    showToast('Imported JSON brain as AI Rival!');
  } else if (state.mode === 'AI') {
    spawnSimulation([
      {
        brain: importedBrain,
        fitness: Math.max(100, importedBestPx),
        bestDistance: importedBestPx
      }
    ]);
    showToast(`Imported [10, 8, 2] brain (Gen ${state.generation})`);
  } else {
    updateStatusBadges();
    syncHUD();
    showToast('Imported [10, 8, 2] brain to localStorage');
  }

  return true;
}

btnNextGen.addEventListener('click', () => {
  advanceGeneration();
});

btnSaveBrain.addEventListener('click', () => {
  const bestInGen = [...state.cars].sort((a, b) => b.fitness - a.fitness)[0];
  const candidate =
    (state.mode === 'AI' && state.leaderCar && state.leaderCar.brain) ||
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
  evolutionChart.clear();
  resetPerTrackMetrics();
  state.generation = 1;
  spawnSimulation(null);
  showToast('Discarded saved brain — reset to random');
});

btnExportBrain.addEventListener('click', () => {
  const payload = createBrainExportPayload();
  if (!payload) {
    showToast('No AI brain available to export', { danger: true });
    return;
  }

  const filename = `brain-gen${payload.generation}-${payload.mode}.json`;
  const jsonText = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  if (document.body && typeof document.body.appendChild === 'function') {
    document.body.appendChild(link);
  }
  if (typeof link.click === 'function') {
    link.click();
  }
  if (typeof link.remove === 'function') {
    link.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Exported ${filename}`);
});

btnImportBrain.addEventListener('click', () => {
  if (typeof inputImportBrain.click === 'function') {
    inputImportBrain.click();
  }
});

inputImportBrain.addEventListener('change', async (e) => {
  const file = e.target && e.target.files ? e.target.files[0] : null;
  if (!file) return;
  try {
    const rawText = await file.text();
    importBrainFromJson(rawText);
  } catch {
    showToast('Failed to read JSON file', { danger: true });
  } finally {
    inputImportBrain.value = '';
  }
});

btnClearObstacles.addEventListener('click', () => {
  activeWorld.clearObstacles();
  syncHUD();
  showToast('Cleared all road obstacles');
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const zoomFactor = e.deltaY < 0 ? 1.1 : 0.9;
    camera.targetZoom = clamp(camera.targetZoom * zoomFactor, 0.3, 2.4);
  },
  { passive: false }
);

canvas.addEventListener('click', (e) => {
  const rect = canvas.getBoundingClientRect();
  const screenX = e.clientX - rect.left;
  const screenY = e.clientY - rect.top;

  const worldX = (screenX - camera.viewportWidth / 2) / camera.zoom + camera.x;
  const worldY = (screenY - camera.viewportHeight / 2) / camera.zoom + camera.y;

  const res = activeWorld.toggleObstacleAt(worldX, worldY);
  if (res.action === 'added') {
    syncHUD();
    showToast('Placed obstacle on road');
  } else if (res.action === 'removed') {
    syncHUD();
    showToast('Removed obstacle');
  } else if (res.action === 'near_spawn') {
    showToast('Cannot block starting line');
  }
});

// Lazy Web Audio unlock on first user interaction + Mute toggle (button or M key)
const unlockAudioOnce = () => {
  audioEngine.unlock();
};
window.addEventListener('pointerdown', unlockAudioOnce, { passive: true });
window.addEventListener('keydown', unlockAudioOnce, { passive: true });

btnSoundToggle.addEventListener('click', toggleSound);

window.addEventListener('keydown', (e) => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) {
    return;
  }
  if (e.code === 'KeyM') {
    toggleSound();
    return;
  }
  if (e.code === 'KeyR') {
    if (state.mode === 'RACE') {
      startRace();
      showToast('Race restarted!');
    } else if (state.mode === 'MANUAL') {
      spawnSimulation();
      showToast('Car and traffic reset to start');
    }
  }
});

// Initialize from localStorage if available & start simulation
syncSoundButtonUI();
const initialSaved = loadSavedBrain();
if (initialSaved) {
  state.championEntry = {
    brain: initialSaved,
    fitness: 100,
    bestDistance: 0
  };
}
syncModeControlsUI();
spawnSimulation();
requestAnimationFrame(animate);
