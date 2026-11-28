import {
  lerp,
  clamp,
  mulberry32,
  getIntersection,
  getPolyBounds,
  boundsOverlap,
  pointInPolygon,
  createRadialGlowSprite
} from './utils.js';

// 5x5 Street Grid geometry: 5 avenues x 5 cross-streets enclosing 16 (4x4) city blocks
const GRID_STREETS = 5;
const BLOCK_COUNT = GRID_STREETS - 1;
const STREET_WIDTH = 176;
const BLOCK_SIZE = 360;
const PITCH = BLOCK_SIZE + STREET_WIDTH; // 536px center-to-center
const CURB_RADIUS = 26;
const SIDEWALK_WIDTH = 20;
const LAMP_GLOW_RADIUS = 68;

// Traffic signal cycle timing at 60Hz physics ticks:
// Green 6.0s (360) -> Yellow 1.5s (90) -> All-Red clearance 0.5s (30) => 480 ticks per axis (960 full cycle)
const GREEN_TICKS = 360;
const YELLOW_TICKS = 90;
const ALL_RED_TICKS = 30;
const HALF_CYCLE_TICKS = GREEN_TICKS + YELLOW_TICKS + ALL_RED_TICKS; // 480
const FULL_CYCLE_TICKS = HALF_CYCLE_TICKS * 2; // 960
const LATE_YELLOW_TICKS = 55; // Expose stop-line to AI rays during late Yellow + Red
const STOP_LINE_OFFSET = STREET_WIDTH * 0.5 + 22; // 110px from intersection center (before crosswalk)

// Winding 20-intersection closed-loop City Circuit visiting straights, 90° turns & chicanes
const CIRCUIT_NODES = [
  { c: 0, r: 4 },
  { c: 0, r: 3 },
  { c: 0, r: 2 },
  { c: 0, r: 1 },
  { c: 0, r: 0 },
  { c: 1, r: 0 },
  { c: 2, r: 0 },
  { c: 2, r: 1 },
  { c: 3, r: 1 },
  { c: 4, r: 1 },
  { c: 4, r: 2 },
  { c: 4, r: 3 },
  { c: 4, r: 4 },
  { c: 3, r: 4 },
  { c: 3, r: 3 },
  { c: 3, r: 2 },
  { c: 2, r: 2 },
  { c: 1, r: 2 },
  { c: 1, r: 3 },
  { c: 1, r: 4 }
];

const ROOF_PALETTE_DAY = [
  '#1f293d',
  '#263348',
  '#2c3647',
  '#243542',
  '#2e3244',
  '#303d52'
];

const ROOF_PALETTE_NIGHT = [
  '#111827',
  '#151e30',
  '#182030',
  '#131f2b',
  '#1a1d2e',
  '#192335'
];

const NEON_COLORS = [
  { core: '#22d3ee', halo: 'rgba(34, 211, 238, 0.24)' },
  { core: '#fbbf24', halo: 'rgba(251, 191, 36, 0.22)' },
  { core: '#fb7185', halo: 'rgba(251, 113, 133, 0.22)' }
];

/**
 * Top-Down 2D City Map featuring Day & Night atmosphere, pre-baked streetlamp light pools,
 * lit building facade windows, neon rooftop accents, pulsing helipads, parks, and a 5x5 road network.
 */
export class CityWorld {
  constructor() {
    this.isCity = true;
    this.isDefaultTrack = false;
    this.trackSeed = 5050;
    this.trackName = 'Downtown 5×5';
    this.trackWidth = STREET_WIDTH;

    this.streetCenters = [];
    for (let i = 0; i < GRID_STREETS; i++) {
      this.streetCenters.push((i - 2) * PITCH);
    }
    this.outerCurbLimit =
      this.streetCenters[GRID_STREETS - 1] + STREET_WIDTH * 0.5; // 1160
    this.worldHalfExtent = this.outerCurbLimit + 44; // 1204

    this.blocks = [];
    this.streetlamps = [];
    this.crosswalks = [];
    this.intersections = [];
    this.activeStopLines = [];
    this.violationFlashes = [];
    this.trafficLightsEnabled = true;
    this.signalTick = 0;

    this.baseBorders = [];
    this.routeBarriers = [];
    this.borders = [];
    this.obstacles = [];

    this.routeRestrictions = true;

    this.centerline = [];
    this.centerSegments = [];
    this.vertexTangents = [];
    this.chevrons = [];
    this.totalTrackLength = 0;
    this.startArcPos = 0;
    this.startPose = { x: 0, y: 0, angle: 0 };

    // Pre-render warm-amber streetlamp & R/Y/G traffic light glow sprites once at startup
    this._lampGlowSprite = createRadialGlowSprite(128, [
      [0, 'rgba(254, 240, 138, 0.34)'],
      [0.32, 'rgba(251, 191, 36, 0.16)'],
      [0.68, 'rgba(245, 158, 11, 0.045)'],
      [1, 'rgba(245, 158, 11, 0)']
    ]);
    this._redLightSprite = createRadialGlowSprite(56, [
      [0, 'rgba(255, 42, 85, 0.46)'],
      [0.45, 'rgba(244, 63, 94, 0.16)'],
      [1, 'rgba(244, 63, 94, 0)']
    ]);
    this._yellowLightSprite = createRadialGlowSprite(56, [
      [0, 'rgba(251, 191, 36, 0.44)'],
      [0.45, 'rgba(245, 158, 11, 0.15)'],
      [1, 'rgba(245, 158, 11, 0)']
    ]);
    this._greenLightSprite = createRadialGlowSprite(56, [
      [0, 'rgba(34, 197, 94, 0.4)'],
      [0.45, 'rgba(16, 185, 129, 0.14)'],
      [1, 'rgba(16, 185, 129, 0)']
    ]);

    this.#buildCityBlocksAndCurbs();
    this.#buildCrosswalks();
    this.#buildIntersectionsAndSignals();
    this.#buildCityCircuit();
    this.#syncActiveBorders();
    this.resetSignals();
  }

  getSpawnPoint() {
    return {
      x: this.startPose.x,
      y: this.startPose.y,
      angle: this.startPose.angle
    };
  }

  setRouteRestrictions(enabled) {
    if (this.routeRestrictions === enabled) return;
    this.routeRestrictions = enabled;
    this.#syncActiveBorders();
  }

  #syncActiveBorders() {
    if (this.routeRestrictions) {
      this.borders = [...this.baseBorders, ...this.routeBarriers];
    } else {
      this.borders = [...this.baseBorders];
    }
  }

  #buildCityBlocksAndCurbs() {
    const rng = mulberry32(202605);
    const halfSt = STREET_WIDTH * 0.5;

    const outerLoop = this.#createRoundedRectPoints(
      -this.outerCurbLimit,
      -this.outerCurbLimit,
      this.outerCurbLimit * 2,
      this.outerCurbLimit * 2,
      CURB_RADIUS + 10,
      5
    );
    this.#appendLoopSegments(this.baseBorders, outerLoop);

    const parkCoords = new Set(['1,0', '2,2', '0,3']);
    const parkingCoords = new Set(['3,1']);

    for (let by = 0; by < BLOCK_COUNT; by++) {
      for (let bx = 0; bx < BLOCK_COUNT; bx++) {
        const x = this.streetCenters[bx] + halfSt;
        const y = this.streetCenters[by] + halfSt;
        const w = BLOCK_SIZE;
        const h = BLOCK_SIZE;

        const curbPoly = this.#createRoundedRectPoints(x, y, w, h, CURB_RADIUS, 4);
        this.#appendLoopSegments(this.baseBorders, curbPoly);

        const key = `${bx},${by}`;
        let kind = 'buildings';
        if (parkCoords.has(key)) kind = 'park';
        else if (parkingCoords.has(key)) kind = 'parking';

        const block = {
          bx,
          by,
          x,
          y,
          w,
          h,
          kind,
          curbPoly,
          bounds: {
            minX: x - 16,
            minY: y - 16,
            maxX: x + w + 24,
            maxY: y + h + 24
          },
          buildings: [],
          trees: [],
          hasPond: key === '2,2',
          parkedCars: []
        };

        if (kind === 'park') {
          this.#populateParkBlock(block, rng);
        } else if (parkingCoords.has(key)) {
          this.#populateParkingBlock(block, rng);
        } else {
          this.#populateBuildingBlock(block, rng);
        }

        this.#populateBlockStreetlamps(block);
        this.blocks.push(block);
      }
    }
  }

  /**
   * Places 8 minimalist streetlamps around each sidewalk perimeter (4 corners + 4 mid-avenue).
   */
  #populateBlockStreetlamps(block) {
    const { x, y, w, h } = block;
    const inset = 6;
    const arm = 8;
    const cornerOffset = CURB_RADIUS + 10;

    // North & South sidewalk edges (projecting toward top/bottom streets)
    const xPositions = [x + cornerOffset, x + w * 0.5, x + w - cornerOffset];
    for (let i = 0; i < xPositions.length; i++) {
      const px = xPositions[i];
      // North edge
      this.streetlamps.push({
        px,
        py: y + inset,
        lx: px,
        ly: y - arm
      });
      // South edge
      this.streetlamps.push({
        px,
        py: y + h - inset,
        lx: px,
        ly: y + h + arm
      });
    }

    // West & East mid-block avenue lamps (projecting toward left/right avenues)
    const midY = y + h * 0.5;
    this.streetlamps.push(
      { px: x + inset, py: midY, lx: x - arm, ly: midY },
      { px: x + w - inset, py: midY, lx: x + w + arm, ly: midY }
    );
  }

  #populateParkBlock(block, rng) {
    const pad = SIDEWALK_WIDTH + 18;
    const innerW = block.w - pad * 2;
    const innerH = block.h - pad * 2;
    const cx = block.x + block.w * 0.5;
    const cy = block.y + block.h * 0.5;

    const treeCount = block.hasPond ? 11 : 14;
    for (let i = 0; i < treeCount; i++) {
      const tx = block.x + pad + rng() * innerW;
      const ty = block.y + pad + rng() * innerH;
      if (block.hasPond && Math.hypot(tx - cx, ty - cy) < 62) continue;
      if (Math.abs(tx - cx - (ty - cy)) < 18) continue;

      block.trees.push({
        x: tx,
        y: ty,
        r: 13 + rng() * 9,
        shadeDay: rng() > 0.45 ? '#15803d' : '#166534',
        shadeNight: rng() > 0.45 ? '#0f4c2a' : '#0b3b21'
      });
    }
  }

  #populateParkingBlock(block, rng) {
    const lotX = block.x + SIDEWALK_WIDTH + 8;
    const lotY = block.y + SIDEWALK_WIDTH + 8;
    const bayPitch = 32;
    const cols = 8;
    const palette = ['#475569', '#334155', '#3b4c63', '#52525b', '#1e3a5f'];

    const rowYs = [lotY + 34, lotY + 132, lotY + 236];
    for (let r = 0; r < rowYs.length; r++) {
      for (let c = 0; c < cols; c++) {
        if (rng() < 0.52) {
          block.parkedCars.push({
            x: lotX + 34 + c * bayPitch,
            y: rowYs[r],
            color: palette[Math.floor(rng() * palette.length)],
            facingDown: rng() < 0.5
          });
        }
      }
    }
  }

  #populateBuildingBlock(block, rng) {
    const ix = block.x + SIDEWALK_WIDTH + 6;
    const iy = block.y + SIDEWALK_WIDTH + 6;
    const iw = block.w - (SIDEWALK_WIDTH + 6) * 2;
    const ih = block.h - (SIDEWALK_WIDTH + 6) * 2;
    const gap = 14;

    const layoutType = Math.floor(rng() * 3);
    const footprints = [];

    if (layoutType === 0) {
      const hw = (iw - gap) * 0.5;
      const hh = (ih - gap) * 0.5;
      footprints.push(
        { x: ix, y: iy, w: hw, h: hh },
        { x: ix + hw + gap, y: iy, w: hw, h: hh },
        { x: ix, y: iy + hh + gap, w: hw, h: hh },
        { x: ix + hw + gap, y: iy + hh + gap, w: hw, h: hh }
      );
    } else if (layoutType === 1) {
      const topH = Math.round(ih * 0.54);
      const botH = ih - topH - gap;
      const hw = (iw - gap) * 0.5;
      footprints.push(
        { x: ix, y: iy, w: iw, h: topH },
        { x: ix, y: iy + topH + gap, w: hw, h: botH },
        { x: ix + hw + gap, y: iy + topH + gap, w: hw, h: botH }
      );
    } else {
      const leftW = Math.round(iw * 0.46);
      const rightW = iw - leftW - gap;
      const hh = (ih - gap) * 0.5;
      footprints.push(
        { x: ix, y: iy, w: leftW, h: ih },
        { x: ix + leftW + gap, y: iy, w: rightW, h: hh },
        { x: ix + leftW + gap, y: iy + hh + gap, w: rightW, h: hh }
      );
    }

    for (let i = 0; i < footprints.length; i++) {
      const fp = footprints[i];
      const paletteIdx = Math.floor(rng() * ROOF_PALETTE_DAY.length);
      const elevation = 8 + Math.floor(rng() * 7);
      const hasHelipad = fp.w > 135 && fp.h > 135 && rng() < 0.24;
      const neon =
        !hasHelipad && rng() < 0.28
          ? NEON_COLORS[Math.floor(rng() * NEON_COLORS.length)]
          : null;

      const vents = [];
      if (!hasHelipad) {
        const ventCount = 1 + Math.floor(rng() * 3);
        for (let v = 0; v < ventCount; v++) {
          const vw = 14 + Math.floor(rng() * 14);
          const vh = 12 + Math.floor(rng() * 12);
          vents.push({
            x: fp.x + 16 + rng() * Math.max(8, fp.w - vw - 32),
            y: fp.y + 16 + rng() * Math.max(8, fp.h - vh - 32),
            w: vw,
            h: vh,
            skylight: rng() < 0.32
          });
        }
      }

      // Deterministic lit perimeter window strips for Night Mode
      const windowStrips = this.#generatePerimeterWindows(fp, rng);

      block.buildings.push({
        ...fp,
        colorDay: ROOF_PALETTE_DAY[paletteIdx],
        colorNight: ROOF_PALETTE_NIGHT[paletteIdx],
        elevation,
        hasHelipad,
        neon,
        vents,
        windowStrips
      });
    }
  }

  #generatePerimeterWindows(fp, rng) {
    const strips = [];
    const winColors = [
      'rgba(253, 230, 138, 0.78)',
      'rgba(252, 211, 77, 0.68)',
      'rgba(186, 230, 253, 0.72)'
    ];
    const step = 12;
    const winLen = 7;
    const inset = 2.5;

    // Horizontal top & bottom edges
    for (let wx = fp.x + 10; wx <= fp.x + fp.w - 16; wx += step) {
      if (rng() < 0.56) {
        strips.push({
          x: wx,
          y: fp.y + inset,
          w: winLen,
          h: 2.2,
          color: winColors[Math.floor(rng() * winColors.length)]
        });
      }
      if (rng() < 0.56) {
        strips.push({
          x: wx,
          y: fp.y + fp.h - inset - 2.2,
          w: winLen,
          h: 2.2,
          color: winColors[Math.floor(rng() * winColors.length)]
        });
      }
    }

    // Vertical left & right edges
    for (let wy = fp.y + 10; wy <= fp.y + fp.h - 16; wy += step) {
      if (rng() < 0.56) {
        strips.push({
          x: fp.x + inset,
          y: wy,
          w: 2.2,
          h: winLen,
          color: winColors[Math.floor(rng() * winColors.length)]
        });
      }
      if (rng() < 0.56) {
        strips.push({
          x: fp.x + fp.w - inset - 2.2,
          y: wy,
          w: 2.2,
          h: winLen,
          color: winColors[Math.floor(rng() * winColors.length)]
        });
      }
    }

    return strips;
  }

  #buildCrosswalks() {
    const halfSt = STREET_WIDTH * 0.5;
    for (let r = 0; r < GRID_STREETS; r++) {
      for (let c = 0; c < GRID_STREETS; c++) {
        const ix = this.streetCenters[c];
        const iy = this.streetCenters[r];

        if (r > 0) this.crosswalks.push({ x: ix, y: iy - halfSt - 11, horizontal: true });
        if (r < GRID_STREETS - 1)
          this.crosswalks.push({ x: ix, y: iy + halfSt + 11, horizontal: true });
        if (c > 0) this.crosswalks.push({ x: ix - halfSt - 11, y: iy, horizontal: false });
        if (c < GRID_STREETS - 1)
          this.crosswalks.push({ x: ix + halfSt + 11, y: iy, horizontal: false });
      }
    }
  }

  /**
   * Builds the 5x5 = 25 signalized intersections with staggered phase offsets,
   * mast-arm signal heads aligned directly to each approach stop-line,
   * full-width painted stop bars, and wide virtual raycast stop-line segments.
   */
  #buildIntersectionsAndSignals() {
    const halfSt = STREET_WIDTH * 0.5; // 88px
    const raySpanHalf = halfSt + 20; // 108px (> half-width so diagonal AI rays cannot peek around curbs)
    const paintSpanHalf = halfSt - 5; // 83px full road width painted stop-line bar
    this.intersections = [];

    for (let r = 0; r < GRID_STREETS; r++) {
      for (let c = 0; c < GRID_STREETS; c++) {
        const ix = this.streetCenters[c];
        const iy = this.streetCenters[r];

        let phaseOffset = (c * 175 + r * 235 + ((c + r) % 2) * 160) % FULL_CYCLE_TICKS;
        if (c === 0 && r === 1) {
          phaseOffset = 310;
        }

        const approaches = [];

        // 1. Northbound approach (arriving from South +Y, moving North (0, -1), axis NS)
        if (r < GRID_STREETS - 1) {
          const sy = iy + STOP_LINE_OFFSET;
          const p1 = { x: ix - raySpanHalf, y: sy };
          const p2 = { x: ix + raySpanHalf, y: sy };
          approaches.push({
            axis: 'NS',
            nx: 0,
            ny: -1,
            lineCoord: -sy,
            p1,
            p2,
            paintP1: { x: ix - paintSpanHalf, y: sy },
            paintP2: { x: ix + paintSpanHalf, y: sy },
            poleX: ix + halfSt + 8,
            poleY: sy,
            headX: ix + halfSt - 16,
            headY: sy,
            horizontalHead: true,
            state: 'GREEN',
            blockRays: false,
            bounds: { minX: p1.x, maxX: p2.x, minY: sy - 2, maxY: sy + 2 }
          });
        }

        // 2. Southbound approach (arriving from North -Y, moving South (0, +1), axis NS)
        if (r > 0) {
          const sy = iy - STOP_LINE_OFFSET;
          const p1 = { x: ix - raySpanHalf, y: sy };
          const p2 = { x: ix + raySpanHalf, y: sy };
          approaches.push({
            axis: 'NS',
            nx: 0,
            ny: 1,
            lineCoord: sy,
            p1,
            p2,
            paintP1: { x: ix - paintSpanHalf, y: sy },
            paintP2: { x: ix + paintSpanHalf, y: sy },
            poleX: ix - halfSt - 8,
            poleY: sy,
            headX: ix - halfSt + 16,
            headY: sy,
            horizontalHead: true,
            state: 'GREEN',
            blockRays: false,
            bounds: { minX: p1.x, maxX: p2.x, minY: sy - 2, maxY: sy + 2 }
          });
        }

        // 3. Eastbound approach (arriving from West -X, moving East (+1, 0), axis EW)
        if (c > 0) {
          const sx = ix - STOP_LINE_OFFSET;
          const p1 = { x: sx, y: iy - raySpanHalf };
          const p2 = { x: sx, y: iy + raySpanHalf };
          approaches.push({
            axis: 'EW',
            nx: 1,
            ny: 0,
            lineCoord: sx,
            p1,
            p2,
            paintP1: { x: sx, y: iy - paintSpanHalf },
            paintP2: { x: sx, y: iy + paintSpanHalf },
            poleX: sx,
            poleY: iy + halfSt + 8,
            headX: sx,
            headY: iy + halfSt - 16,
            horizontalHead: false,
            state: 'RED',
            blockRays: true,
            bounds: { minX: sx - 2, maxX: sx + 2, minY: p1.y, maxY: p2.y }
          });
        }

        // 4. Westbound approach (arriving from East +X, moving West (-1, 0), axis EW)
        if (c < GRID_STREETS - 1) {
          const sx = ix + STOP_LINE_OFFSET;
          const p1 = { x: sx, y: iy - raySpanHalf };
          const p2 = { x: sx, y: iy + raySpanHalf };
          approaches.push({
            axis: 'EW',
            nx: -1,
            ny: 0,
            lineCoord: -sx,
            p1,
            p2,
            paintP1: { x: sx, y: iy - paintSpanHalf },
            paintP2: { x: sx, y: iy + paintSpanHalf },
            poleX: sx,
            poleY: iy - halfSt - 8,
            headX: sx,
            headY: iy - halfSt + 16,
            horizontalHead: false,
            state: 'RED',
            blockRays: true,
            bounds: { minX: sx - 2, maxX: sx + 2, minY: p1.y, maxY: p2.y }
          });
        }

        this.intersections.push({
          c,
          r,
          x: ix,
          y: iy,
          phaseOffset,
          nsState: 'GREEN',
          ewState: 'RED',
          approaches
        });
      }
    }
  }

  resetSignals() {
    this.signalTick = 0;
    this.violationFlashes = [];
    this.#syncSignalStates();
  }

  updateSignals() {
    if (!this.trafficLightsEnabled) {
      if (this.activeStopLines.length > 0) {
        this.activeStopLines.length = 0;
      }
      return;
    }

    this.signalTick += 1;
    this.#syncSignalStates();

    for (let i = this.violationFlashes.length - 1; i >= 0; i--) {
      this.violationFlashes[i].life -= 1;
      if (this.violationFlashes[i].life <= 0) {
        this.violationFlashes.splice(i, 1);
      }
    }
  }

  #syncSignalStates() {
    this.activeStopLines.length = 0;
    if (!this.trafficLightsEnabled) return;

    for (let i = 0; i < this.intersections.length; i++) {
      const inter = this.intersections[i];
      const t = (this.signalTick + inter.phaseOffset) % FULL_CYCLE_TICKS;

      let nsState = 'RED';
      let ewState = 'RED';
      let nsBlockRays = true;
      let ewBlockRays = true;

      if (t < GREEN_TICKS) {
        nsState = 'GREEN';
        nsBlockRays = false;
      } else if (t < GREEN_TICKS + YELLOW_TICKS) {
        nsState = 'YELLOW';
        nsBlockRays = t - GREEN_TICKS >= YELLOW_TICKS - LATE_YELLOW_TICKS;
      } else if (t < HALF_CYCLE_TICKS) {
        // Brief 0.5s All-Red clearance
        nsState = 'RED';
        ewState = 'RED';
      } else if (t < HALF_CYCLE_TICKS + GREEN_TICKS) {
        ewState = 'GREEN';
        ewBlockRays = false;
      } else if (t < HALF_CYCLE_TICKS + GREEN_TICKS + YELLOW_TICKS) {
        ewState = 'YELLOW';
        ewBlockRays =
          t - (HALF_CYCLE_TICKS + GREEN_TICKS) >= YELLOW_TICKS - LATE_YELLOW_TICKS;
      }

      inter.nsState = nsState;
      inter.ewState = ewState;

      const apps = inter.approaches;
      for (let a = 0; a < apps.length; a++) {
        const app = apps[a];
        if (app.axis === 'NS') {
          app.state = nsState;
          app.blockRays = nsBlockRays;
        } else {
          app.state = ewState;
          app.blockRays = ewBlockRays;
        }

        if (app.blockRays) {
          this.activeStopLines.push(app);
        }
      }
    }
  }

  getActiveStopLines() {
    return this.trafficLightsEnabled ? this.activeStopLines : [];
  }

  /**
   * Returns true if `car` is lawfully stopped or creeping within ~220px upstream
   * of an active Red or Yellow stop-line (including behind queued NPCs) so stagnation pauses.
   */
  isWaitingAtRedLight(car) {
    if (!this.trafficLightsEnabled || Math.abs(car.speed) > 0.85) {
      return false;
    }

    const fx = -Math.sin(car.angle);
    const fy = -Math.cos(car.angle);
    const halfSt = STREET_WIDTH * 0.5 + 12;

    for (let i = 0; i < this.intersections.length; i++) {
      const inter = this.intersections[i];
      if (Math.abs(car.x - inter.x) > 340 || Math.abs(car.y - inter.y) > 340) {
        continue;
      }
      const apps = inter.approaches;
      for (let a = 0; a < apps.length; a++) {
        const app = apps[a];
        if (app.state === 'GREEN') continue;
        if (fx * app.nx + fy * app.ny <= 0.35) continue;

        if (app.axis === 'NS' && Math.abs(car.x - inter.x) > halfSt) continue;
        if (app.axis === 'EW' && Math.abs(car.y - inter.y) > halfSt) continue;

        const signedDist = app.lineCoord - (car.x * app.nx + car.y * app.ny);
        if (signedDist >= 0 && signedDist <= 220) {
          return true;
        }
      }
    }
    return false;
  }

  /**
   * Swept segment check comparing `(prevX, prevY) -> (currX, currY)` against active RED
   * stop-line segments so fast cars cannot tunnel through a red light between ticks.
   */
  checkRedLightViolation(prevX, prevY, currX, currY, angle) {
    if (!this.trafficLightsEnabled) return false;

    const moveDx = currX - prevX;
    const moveDy = currY - prevY;
    if (Math.abs(moveDx) < 1e-5 && Math.abs(moveDy) < 1e-5) return false;

    const fx = -Math.sin(angle);
    const fy = -Math.cos(angle);
    const prevPt = { x: prevX, y: prevY };
    const currPt = { x: currX, y: currY };

    for (let i = 0; i < this.intersections.length; i++) {
      const inter = this.intersections[i];
      if (Math.abs(currX - inter.x) > 175 || Math.abs(currY - inter.y) > 175) {
        continue;
      }
      const apps = inter.approaches;
      for (let a = 0; a < apps.length; a++) {
        const app = apps[a];
        if (app.state !== 'RED') continue;
        if (fx * app.nx + fy * app.ny <= 0.35) continue;
        // Must be moving upstream -> downstream across the stop-line
        if (moveDx * app.nx + moveDy * app.ny <= 0) continue;

        const prevSigned = app.lineCoord - (prevX * app.nx + prevY * app.ny);
        const currSigned = app.lineCoord - (currX * app.nx + currY * app.ny);
        if (prevSigned >= 0 && currSigned < 0) {
          const hit = getIntersection(prevPt, currPt, app.p1, app.p2);
          if (hit) {
            this.violationFlashes.push({ x: hit.x, y: hit.y, life: 22 });
            return true;
          }
        }
      }
    }
    return false;
  }

  /**
   * Returns distance (in px) from vehicle center `(x, y)` to the closest upcoming RED
   * or stoppable YELLOW stop-line ahead within `maxLookahead` px, or null if clear/Green.
   */
  getUpcomingStopDistance(x, y, angle, maxLookahead = 155) {
    if (!this.trafficLightsEnabled) return null;

    const fx = -Math.sin(angle);
    const fy = -Math.cos(angle);
    const halfSt = STREET_WIDTH * 0.5 + 10;
    let minStopDist = null;

    for (let i = 0; i < this.intersections.length; i++) {
      const inter = this.intersections[i];
      if (Math.abs(x - inter.x) > 275 || Math.abs(y - inter.y) > 275) continue;

      const apps = inter.approaches;
      for (let a = 0; a < apps.length; a++) {
        const app = apps[a];
        if (app.state === 'GREEN') continue;
        if (fx * app.nx + fy * app.ny < 0.55) continue;

        if (app.axis === 'NS' && Math.abs(x - inter.x) > halfSt) continue;
        if (app.axis === 'EW' && Math.abs(y - inter.y) > halfSt) continue;

        const signedDist = app.lineCoord - (x * app.nx + y * app.ny);
        // Stop target for NPC center is 28px upstream (front bumper 6px before line).
        // Never freeze an NPC whose front bumper (22px) has already crossed the stop-line (< 22px).
        const minCommit = app.state === 'YELLOW' ? 38 : 22;
        if (signedDist >= minCommit && signedDist <= maxLookahead) {
          if (minStopDist === null || signedDist < minStopDist) {
            minStopDist = signedDist;
          }
        }
      }
    }

    return minStopDist;
  }

  #buildCityCircuit() {
    const nNodes = CIRCUIT_NODES.length;
    const cornerPullback = 94;
    const nodeMeta = new Array(nNodes);

    for (let i = 0; i < nNodes; i++) {
      const prevNode = CIRCUIT_NODES[(i - 1 + nNodes) % nNodes];
      const currNode = CIRCUIT_NODES[i];
      const nextNode = CIRCUIT_NODES[(i + 1) % nNodes];

      const pPrev = {
        x: this.streetCenters[prevNode.c],
        y: this.streetCenters[prevNode.r]
      };
      const pCurr = {
        x: this.streetCenters[currNode.c],
        y: this.streetCenters[currNode.r]
      };
      const pNext = {
        x: this.streetCenters[nextNode.c],
        y: this.streetCenters[nextNode.r]
      };

      const inDx = pCurr.x - pPrev.x;
      const inDy = pCurr.y - pPrev.y;
      const inLen = Math.hypot(inDx, inDy) || 1;
      const inUx = inDx / inLen;
      const inUy = inDy / inLen;

      const outDx = pNext.x - pCurr.x;
      const outDy = pNext.y - pCurr.y;
      const outLen = Math.hypot(outDx, outDy) || 1;
      const outUx = outDx / outLen;
      const outUy = outDy / outLen;

      const isTurn = Math.abs(inUx - outUx) > 0.1 || Math.abs(inUy - outUy) > 0.1;
      const entry = isTurn
        ? { x: pCurr.x - inUx * cornerPullback, y: pCurr.y - inUy * cornerPullback }
        : pCurr;
      const exit = isTurn
        ? { x: pCurr.x + outUx * cornerPullback, y: pCurr.y + outUy * cornerPullback }
        : pCurr;

      nodeMeta[i] = { pCurr, isTurn, entry, exit };
      this.#addIntersectionRouteBarriers(prevNode, currNode, nextNode);
    }

    const pts = [];
    for (let i = 0; i < nNodes; i++) {
      const curr = nodeMeta[i];
      const next = nodeMeta[(i + 1) % nNodes];

      if (curr.isTurn) {
        const arcSteps = 8;
        for (let s = 0; s < arcSteps; s++) {
          const t = s / arcSteps;
          const omt = 1 - t;
          pts.push({
            x:
              omt * omt * curr.entry.x +
              2 * omt * t * curr.pCurr.x +
              t * t * curr.exit.x,
            y:
              omt * omt * curr.entry.y +
              2 * omt * t * curr.pCurr.y +
              t * t * curr.exit.y
          });
        }
      }

      const runDx = next.entry.x - curr.exit.x;
      const runDy = next.entry.y - curr.exit.y;
      const runLen = Math.hypot(runDx, runDy);
      const steps = Math.max(1, Math.round(runLen / 44));
      for (let s = 0; s < steps; s++) {
        const frac = s / steps;
        pts.push({
          x: curr.exit.x + runDx * frac,
          y: curr.exit.y + runDy * frac
        });
      }
    }

    const targetStartX = this.streetCenters[0];
    const targetStartY = this.streetCenters[2] + 90;
    let bestStartIdx = 0;
    let bestStartDist = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const d = Math.hypot(pts[i].x - targetStartX, pts[i].y - targetStartY);
      if (d < bestStartDist) {
        bestStartDist = d;
        bestStartIdx = i;
      }
    }

    const totalPts = pts.length;
    this.centerline = new Array(totalPts);
    for (let i = 0; i < totalPts; i++) {
      this.centerline[i] = pts[(i + bestStartIdx) % totalPts];
    }

    this.vertexTangents = [];
    for (let i = 0; i < totalPts; i++) {
      const prev = this.centerline[(i - 1 + totalPts) % totalPts];
      const next = this.centerline[(i + 1) % totalPts];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      this.vertexTangents.push({ tx: dx / len, ty: dy / len });
    }

    this.centerSegments = [];
    let cum = 0;
    for (let i = 0; i < totalPts; i++) {
      const a = this.centerline[i];
      const b = this.centerline[(i + 1) % totalPts];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1e-6;
      this.centerSegments.push({
        a,
        b,
        dx,
        dy,
        len,
        lenSq: dx * dx + dy * dy,
        startArc: cum
      });
      cum += len;
    }
    this.totalTrackLength = cum;
    this.startArcPos = 0;

    const sp = this.centerline[0];
    const vt = this.vertexTangents[0];
    this.startPose = {
      x: sp.x,
      y: sp.y,
      angle: Math.atan2(-vt.tx, -vt.ty),
      tx: vt.tx,
      ty: vt.ty
    };

    this.chevrons = [];
    const chevronCount = Math.floor(this.totalTrackLength / 230);
    for (let i = 0; i < chevronCount; i++) {
      const arc = (i + 0.5) * (this.totalTrackLength / chevronCount);
      this.chevrons.push(this.sampleAtArc(arc, 0));
    }
  }

  #addIntersectionRouteBarriers(prevNode, currNode, nextNode) {
    const ix = this.streetCenters[currNode.c];
    const iy = this.streetCenters[currNode.r];
    const halfSt = STREET_WIDTH * 0.5;

    const usedDirs = new Set([
      `${prevNode.c - currNode.c},${prevNode.r - currNode.r}`,
      `${nextNode.c - currNode.c},${nextNode.r - currNode.r}`
    ]);

    const dirs = [
      { dc: 0, dr: -1 },
      { dc: 1, dr: 0 },
      { dc: 0, dr: 1 },
      { dc: -1, dr: 0 }
    ];

    for (let d = 0; d < dirs.length; d++) {
      const { dc, dr } = dirs[d];
      const nc = currNode.c + dc;
      const nr = currNode.r + dr;
      if (nc < 0 || nc >= GRID_STREETS || nr < 0 || nr >= GRID_STREETS) continue;
      if (usedDirs.has(`${dc},${dr}`)) continue;

      let p1;
      let p2;
      if (dc === 0) {
        const by = iy + dr * (halfSt + 4);
        p1 = { x: ix - halfSt, y: by };
        p2 = { x: ix + halfSt, y: by };
      } else {
        const bx = ix + dc * (halfSt + 4);
        p1 = { x: bx, y: iy - halfSt };
        p2 = { x: bx, y: iy + halfSt };
      }

      this.routeBarriers.push({
        p1,
        p2,
        bounds: {
          minX: Math.min(p1.x, p2.x),
          maxX: Math.max(p1.x, p2.x),
          minY: Math.min(p1.y, p2.y),
          maxY: Math.max(p1.y, p2.y)
        }
      });
    }
  }

  #createRoundedRectPoints(x, y, w, h, r, arcSegments = 4) {
    const pts = [];
    const corners = [
      { cx: x + w - r, cy: y + r, start: -Math.PI * 0.5, end: 0 },
      { cx: x + w - r, cy: y + h - r, start: 0, end: Math.PI * 0.5 },
      { cx: x + r, cy: y + h - r, start: Math.PI * 0.5, end: Math.PI },
      { cx: x + r, cy: y + r, start: Math.PI, end: Math.PI * 1.5 }
    ];

    for (let c = 0; c < 4; c++) {
      const corner = corners[c];
      for (let s = 0; s <= arcSegments; s++) {
        const ang = lerp(corner.start, corner.end, s / arcSegments);
        pts.push({
          x: corner.cx + Math.cos(ang) * r,
          y: corner.cy + Math.sin(ang) * r
        });
      }
    }
    return pts;
  }

  #appendLoopSegments(target, loop) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const p1 = loop[i];
      const p2 = loop[(i + 1) % n];
      target.push({
        p1,
        p2,
        bounds: {
          minX: Math.min(p1.x, p2.x),
          maxX: Math.max(p1.x, p2.x),
          minY: Math.min(p1.y, p2.y),
          maxY: Math.max(p1.y, p2.y)
        }
      });
    }
  }

  sampleAtArc(arcPos, lateralOffset = 0) {
    const segs = this.centerSegments;
    const n = segs.length;
    if (n === 0 || this.totalTrackLength <= 0) {
      return { x: 0, y: 0, angle: 0 };
    }

    let s = arcPos % this.totalTrackLength;
    if (s < 0) s += this.totalTrackLength;

    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid].startArc <= s) lo = mid;
      else hi = mid - 1;
    }

    const seg = segs[lo];
    const t = clamp((s - seg.startArc) / seg.len, 0, 1);

    const cx = seg.a.x + seg.dx * t;
    const cy = seg.a.y + seg.dy * t;

    const vt0 = this.vertexTangents[lo];
    const vt1 = this.vertexTangents[(lo + 1) % n];
    const rawTx = lerp(vt0.tx, vt1.tx, t);
    const rawTy = lerp(vt0.ty, vt1.ty, t);
    const tLen = Math.hypot(rawTx, rawTy) || 1;
    const tx = rawTx / tLen;
    const ty = rawTy / tLen;

    const nx = ty;
    const ny = -tx;

    return {
      x: cx + nx * lateralOffset,
      y: cy + ny * lateralOffset,
      angle: Math.atan2(-tx, -ty)
    };
  }

  projectToTrack(x, y) {
    let bestDistSq = Infinity;
    let bestArc = 0;
    let bestSeg = this.centerSegments[0];

    for (let i = 0; i < this.centerSegments.length; i++) {
      const seg = this.centerSegments[i];
      let t = ((x - seg.a.x) * seg.dx + (y - seg.a.y) * seg.dy) / seg.lenSq;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;

      const projX = seg.a.x + seg.dx * t;
      const projY = seg.a.y + seg.dy * t;
      const dSq = (x - projX) * (x - projX) + (y - projY) * (y - projY);

      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestArc = seg.startArc + t * seg.len;
        bestSeg = seg;
      }
    }

    const utx = bestSeg.dx / bestSeg.len;
    const uty = bestSeg.dy / bestSeg.len;

    return {
      dist: Math.sqrt(bestDistSq),
      arcPos: bestArc,
      angle: Math.atan2(-utx, -uty)
    };
  }

  updateCarMetrics(car) {
    if (!this.routeRestrictions && car.controlType === 'MANUAL') {
      car._freeRoamDist = (car._freeRoamDist || 0) + Math.max(0, car.speed);
      return {
        progress: car._freeRoamDist,
        centerOffset: 0,
        trackAngle: car.angle,
        laps: Math.floor(car._freeRoamDist / this.totalTrackLength),
        bestLaps: car.bestLaps || 0,
        completedNewLap: false
      };
    }

    const { dist, arcPos, angle } = this.projectToTrack(car.x, car.y);
    if (car._lastArcPos === null || car._lastArcPos === undefined) {
      car._lastArcPos = arcPos;
      car._unwrappedProgress = 0;
      car.laps = 0;
      car.bestLaps = 0;
      return {
        progress: 0,
        centerOffset: dist,
        trackAngle: angle,
        laps: 0,
        bestLaps: 0,
        completedNewLap: false
      };
    }

    let delta = arcPos - car._lastArcPos;
    const halfTrack = this.totalTrackLength * 0.5;
    if (delta > halfTrack) delta -= this.totalTrackLength;
    else if (delta < -halfTrack) delta += this.totalTrackLength;

    car._lastArcPos = arcPos;
    car._unwrappedProgress = (car._unwrappedProgress || 0) + delta;

    const progress = Math.max(0, car._unwrappedProgress);
    const laps =
      this.totalTrackLength > 0
        ? Math.floor(progress / this.totalTrackLength)
        : 0;
    const prevBestLaps = car.bestLaps || 0;
    const completedNewLap = laps > prevBestLaps;
    car.laps = laps;
    if (completedNewLap) {
      car.bestLaps = laps;
    }

    return {
      progress,
      centerOffset: dist,
      trackAngle: angle,
      laps,
      bestLaps: car.bestLaps || 0,
      completedNewLap
    };
  }

  toggleObstacleAt(wx, wy) {
    const clickPt = { x: wx, y: wy };

    for (let i = this.obstacles.length - 1; i >= 0; i--) {
      const obs = this.obstacles[i];
      if (
        pointInPolygon(clickPt, obs.polygon) ||
        Math.hypot(wx - obs.x, wy - obs.y) < 24
      ) {
        this.obstacles.splice(i, 1);
        return { action: 'removed' };
      }
    }

    if (
      Math.abs(wx) > this.outerCurbLimit - 18 ||
      Math.abs(wy) > this.outerCurbLimit - 18
    ) {
      return { action: 'outside_track' };
    }

    for (let i = 0; i < this.blocks.length; i++) {
      if (pointInPolygon(clickPt, this.blocks[i].curbPoly)) {
        return { action: 'outside_track' };
      }
    }

    if (Math.hypot(wx - this.startPose.x, wy - this.startPose.y) < 80) {
      return { action: 'near_spawn' };
    }

    const proj = this.projectToTrack(wx, wy);
    const obstacle = this.#createRectObstacle(wx, wy, 42, 22, proj.angle);
    this.obstacles.push(obstacle);
    return { action: 'added', obstacle };
  }

  clearObstacles() {
    this.obstacles = [];
  }

  #createRectObstacle(x, y, width, height, angle) {
    const rad = Math.hypot(width, height) / 2;
    const alpha = Math.atan2(width, height);
    const a1 = angle - alpha;
    const a2 = angle + alpha;
    const a3 = Math.PI + angle - alpha;
    const a4 = Math.PI + angle + alpha;

    const polygon = [
      { x: x - Math.sin(a1) * rad, y: y - Math.cos(a1) * rad },
      { x: x - Math.sin(a2) * rad, y: y - Math.cos(a2) * rad },
      { x: x - Math.sin(a3) * rad, y: y - Math.cos(a3) * rad },
      { x: x - Math.sin(a4) * rad, y: y - Math.cos(a4) * rad }
    ];

    const segments = [];
    for (let i = 0; i < 4; i++) {
      segments.push({ p1: polygon[i], p2: polygon[(i + 1) % 4] });
    }

    return { x, y, width, height, angle, polygon, segments, bounds: getPolyBounds(polygon) };
  }

  /**
   * Renders the viewport-culled top-down 2.5D city environment in Day or Night Mode.
   */
  draw(ctx, camera, { isNight = false } = {}) {
    const halfW = camera.viewportWidth / (2 * camera.zoom) + 90;
    const halfH = camera.viewportHeight / (2 * camera.zoom) + 90;
    const viewBounds = {
      minX: camera.x - halfW,
      maxX: camera.x + halfW,
      minY: camera.y - halfH,
      maxY: camera.y + halfH
    };

    const pulse = isNight ? 0.5 + 0.5 * Math.sin(performance.now() * 0.0045) : 0;

    this.#drawOuterFrameAndAsphalt(ctx, isNight);
    this.#drawStreetMarkingsAndCrosswalks(ctx, viewBounds, isNight);
    this.#drawCircuitChevronsAndStart(ctx, viewBounds, isNight);
    if (this.routeRestrictions) {
      this.#drawRouteBarriers(ctx, viewBounds, isNight);
    }
    this.#drawCityBlocks(ctx, viewBounds, isNight, pulse);
    this.#drawStreetlamps(ctx, viewBounds, isNight);
    if (this.trafficLightsEnabled) {
      this.#drawTrafficSignals(ctx, viewBounds, isNight);
    }
    this.#drawObstacles(ctx, isNight);
  }

  #drawOuterFrameAndAsphalt(ctx, isNight) {
    const ext = this.worldHalfExtent;
    const curb = this.outerCurbLimit;

    ctx.save();
    ctx.fillStyle = isNight ? '#111827' : '#334155';
    ctx.beginPath();
    ctx.roundRect(-ext, -ext, ext * 2, ext * 2, 46);
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = isNight ? '#1e293b' : '#475569';
    ctx.stroke();

    ctx.fillStyle = isNight ? '#080c15' : '#131a26';
    ctx.beginPath();
    ctx.roundRect(-curb, -curb, curb * 2, curb * 2, CURB_RADIUS + 10);
    ctx.fill();
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = isNight ? '#64748b' : '#94a3b8';
    ctx.stroke();
    ctx.restore();
  }

  #drawStreetMarkingsAndCrosswalks(ctx, viewBounds, isNight) {
    const halfSt = STREET_WIDTH * 0.5;
    const laneOffset = STREET_WIDTH * 0.25;

    ctx.save();

    // White Zebra Crosswalks
    ctx.fillStyle = isNight
      ? 'rgba(226, 232, 240, 0.22)'
      : 'rgba(226, 232, 240, 0.28)';
    for (let i = 0; i < this.crosswalks.length; i++) {
      const cw = this.crosswalks[i];
      if (
        cw.x < viewBounds.minX - 90 ||
        cw.x > viewBounds.maxX + 90 ||
        cw.y < viewBounds.minY - 90 ||
        cw.y > viewBounds.maxY + 90
      ) {
        continue;
      }

      const stripes = 7;
      const span = STREET_WIDTH - 28;
      const step = span / stripes;
      if (cw.horizontal) {
        for (let s = 0; s < stripes; s++) {
          const sx = cw.x - span * 0.5 + s * step + 3;
          ctx.fillRect(sx, cw.y - 8, step - 7, 16);
        }
      } else {
        for (let s = 0; s < stripes; s++) {
          const sy = cw.y - span * 0.5 + s * step + 3;
          ctx.fillRect(cw.x - 8, sy, 16, step - 7);
        }
      }
    }

    // Solid Double-Yellow Centerlines & Dashed White Sub-Lane Dividers
    for (let segIdx = 0; segIdx < BLOCK_COUNT; segIdx++) {
      const segStart = this.streetCenters[segIdx] + halfSt + 24;
      const segEnd = this.streetCenters[segIdx + 1] - halfSt - 24;

      for (let s = 0; s < GRID_STREETS; s++) {
        const pos = this.streetCenters[s];

        ctx.strokeStyle = isNight
          ? 'rgba(250, 204, 21, 0.54)'
          : 'rgba(234, 179, 8, 0.48)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([]);
        ctx.beginPath();
        ctx.moveTo(pos - 2.2, segStart);
        ctx.lineTo(pos - 2.2, segEnd);
        ctx.moveTo(pos + 2.2, segStart);
        ctx.lineTo(pos + 2.2, segEnd);
        ctx.moveTo(segStart, pos - 2.2);
        ctx.lineTo(segEnd, pos - 2.2);
        ctx.moveTo(segStart, pos + 2.2);
        ctx.lineTo(segEnd, pos + 2.2);
        ctx.stroke();

        ctx.strokeStyle = isNight
          ? 'rgba(226, 232, 240, 0.14)'
          : 'rgba(226, 232, 240, 0.16)';
        ctx.lineWidth = 1.2;
        ctx.setLineDash([12, 16]);
        ctx.beginPath();
        ctx.moveTo(pos - laneOffset, segStart);
        ctx.lineTo(pos - laneOffset, segEnd);
        ctx.moveTo(pos + laneOffset, segStart);
        ctx.lineTo(pos + laneOffset, segEnd);
        ctx.moveTo(segStart, pos - laneOffset);
        ctx.lineTo(segEnd, pos - laneOffset);
        ctx.moveTo(segStart, pos + laneOffset);
        ctx.lineTo(segEnd, pos + laneOffset);
        ctx.stroke();
      }
    }

    ctx.setLineDash([]);
    ctx.restore();
  }

  #drawCircuitChevronsAndStart(ctx, viewBounds, isNight) {
    ctx.save();

    if (this.routeRestrictions) {
      ctx.strokeStyle = isNight
        ? 'rgba(56, 189, 248, 0.5)'
        : 'rgba(56, 189, 248, 0.34)';
    } else {
      ctx.strokeStyle = isNight
        ? 'rgba(56, 189, 248, 0.22)'
        : 'rgba(56, 189, 248, 0.15)';
    }
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < this.chevrons.length; i++) {
      const ch = this.chevrons[i];
      if (
        ch.x < viewBounds.minX ||
        ch.x > viewBounds.maxX ||
        ch.y < viewBounds.minY ||
        ch.y > viewBounds.maxY
      ) {
        continue;
      }

      ctx.save();
      ctx.translate(ch.x, ch.y);
      ctx.rotate(-ch.angle);
      ctx.beginPath();
      ctx.moveTo(-11, 6);
      ctx.lineTo(0, -7);
      ctx.lineTo(11, 6);
      ctx.stroke();
      ctx.restore();
    }

    const { x, y, angle } = this.startPose;
    const usableW = STREET_WIDTH - 10;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-angle);

    const cols = 10;
    const cellW = usableW / cols;
    const cellH = 6.5;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle =
          (r + c) % 2 === 0
            ? 'rgba(248, 250, 252, 0.78)'
            : 'rgba(15, 23, 42, 0.88)';
        ctx.fillRect(-usableW * 0.5 + c * cellW, -cellH + r * cellH, cellW, cellH);
      }
    }
    ctx.restore();

    ctx.restore();
  }

  #drawRouteBarriers(ctx, viewBounds, isNight) {
    ctx.save();
    ctx.lineCap = 'round';

    for (let i = 0; i < this.routeBarriers.length; i++) {
      const b = this.routeBarriers[i];
      if (!boundsOverlap(viewBounds, b.bounds)) continue;

      ctx.beginPath();
      ctx.moveTo(b.p1.x, b.p1.y);
      ctx.lineTo(b.p2.x, b.p2.y);
      ctx.lineWidth = isNight ? 5 : 4;
      ctx.strokeStyle = isNight
        ? 'rgba(56, 189, 248, 0.58)'
        : 'rgba(56, 189, 248, 0.42)';
      ctx.stroke();

      ctx.setLineDash([10, 10]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
      ctx.stroke();
      ctx.setLineDash([]);
    }

    ctx.restore();
  }

  #drawCityBlocks(ctx, viewBounds, isNight, pulse) {
    ctx.save();

    for (let i = 0; i < this.blocks.length; i++) {
      const block = this.blocks[i];
      if (!boundsOverlap(viewBounds, block.bounds)) continue;

      // Sidewalk base with rounded curbs
      ctx.beginPath();
      ctx.roundRect(block.x, block.y, block.w, block.h, CURB_RADIUS);
      ctx.fillStyle = isNight ? '#1b2434' : '#3b4758';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = isNight ? '#64748b' : '#94a3b8';
      ctx.stroke();

      const ix = block.x + SIDEWALK_WIDTH;
      const iy = block.y + SIDEWALK_WIDTH;
      const iw = block.w - SIDEWALK_WIDTH * 2;
      const ih = block.h - SIDEWALK_WIDTH * 2;

      if (block.kind === 'park') {
        this.#drawParkParcel(ctx, block, ix, iy, iw, ih, isNight);
      } else if (block.kind === 'parking') {
        this.#drawParkingParcel(ctx, block, ix, iy, iw, ih, isNight);
      } else {
        this.#drawBuildingParcel(ctx, block, ix, iy, iw, ih, isNight, pulse);
      }
    }

    ctx.restore();
  }

  #drawParkParcel(ctx, block, ix, iy, iw, ih, isNight) {
    ctx.beginPath();
    ctx.roundRect(ix, iy, iw, ih, 12);
    ctx.fillStyle = isNight ? '#0a1c17' : '#132e25';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = isNight ? '#15352b' : '#1f493b';
    ctx.stroke();

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(ix, iy, iw, ih, 12);
    ctx.clip();

    ctx.strokeStyle = isNight ? '#182230' : '#2d3a4b';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(ix, iy);
    ctx.lineTo(ix + iw, iy + ih);
    ctx.moveTo(ix + iw, iy + 40);
    ctx.lineTo(ix + 40, iy + ih);
    ctx.stroke();

    if (block.hasPond) {
      const cx = ix + iw * 0.5;
      const cy = iy + ih * 0.5;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 46, 32, 0.25, 0, Math.PI * 2);
      ctx.fillStyle = isNight ? '#082534' : '#0e3a4c';
      ctx.fill();
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#38bdf8';
      ctx.globalAlpha = isNight ? 0.55 : 0.45;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    for (let t = 0; t < block.trees.length; t++) {
      const tr = block.trees[t];
      ctx.beginPath();
      ctx.arc(tr.x + 4, tr.y + 5, tr.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(3, 6, 12, 0.5)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(tr.x, tr.y, tr.r, 0, Math.PI * 2);
      ctx.fillStyle = isNight ? tr.shadeNight : tr.shadeDay;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(tr.x - tr.r * 0.24, tr.y - tr.r * 0.24, tr.r * 0.52, 0, Math.PI * 2);
      ctx.fillStyle = isNight
        ? 'rgba(52, 211, 153, 0.14)'
        : 'rgba(74, 222, 128, 0.25)';
      ctx.fill();
    }

    ctx.restore();
  }

  #drawParkingParcel(ctx, block, ix, iy, iw, ih, isNight) {
    ctx.beginPath();
    ctx.roundRect(ix, iy, iw, ih, 10);
    ctx.fillStyle = isNight ? '#0c121d' : '#17202e';
    ctx.fill();
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = isNight ? '#1e293b' : '#334155';
    ctx.stroke();

    ctx.strokeStyle = isNight
      ? 'rgba(226, 232, 240, 0.18)'
      : 'rgba(226, 232, 240, 0.26)';
    ctx.lineWidth = 1.2;
    const bayPitch = 32;
    const cols = 8;
    const startX = ix + 24;
    const rowTops = [iy + 16, iy + 114, iy + 218];

    ctx.beginPath();
    for (let r = 0; r < rowTops.length; r++) {
      const ry = rowTops[r];
      ctx.moveTo(startX, ry);
      ctx.lineTo(startX + cols * bayPitch, ry);
      for (let c = 0; c <= cols; c++) {
        ctx.moveTo(startX + c * bayPitch, ry);
        ctx.lineTo(startX + c * bayPitch, ry + 42);
      }
    }
    ctx.stroke();

    for (let i = 0; i < block.parkedCars.length; i++) {
      const pc = block.parkedCars[i];
      ctx.save();
      ctx.translate(pc.x, pc.y);
      if (pc.facingDown) ctx.rotate(Math.PI);

      ctx.fillStyle = 'rgba(3, 6, 12, 0.55)';
      ctx.beginPath();
      ctx.roundRect(-9, -16, 20, 36, 3.5);
      ctx.fill();

      ctx.fillStyle = isNight ? '#243247' : pc.color;
      ctx.beginPath();
      ctx.roundRect(-10, -18, 20, 36, 3.5);
      ctx.fill();

      ctx.fillStyle = '#090d16';
      ctx.fillRect(-7, -10, 14, 16);
      ctx.restore();
    }
  }

  #drawBuildingParcel(ctx, block, ix, iy, iw, ih, isNight, pulse) {
    ctx.beginPath();
    ctx.roundRect(ix, iy, iw, ih, 10);
    ctx.fillStyle = isNight ? '#121926' : '#242f3f';
    ctx.fill();

    for (let b = 0; b < block.buildings.length; b++) {
      const bld = block.buildings[b];

      // 2.5D Drop Shadow
      ctx.fillStyle = isNight ? 'rgba(2, 4, 10, 0.72)' : 'rgba(4, 7, 14, 0.55)';
      ctx.beginPath();
      ctx.roundRect(
        bld.x + bld.elevation,
        bld.y + bld.elevation * 1.15,
        bld.w,
        bld.h,
        6
      );
      ctx.fill();

      // Outer Parapet Roof
      ctx.fillStyle = isNight ? bld.colorNight : bld.colorDay;
      ctx.beginPath();
      ctx.roundRect(bld.x, bld.y, bld.w, bld.h, 6);
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = isNight
        ? 'rgba(148, 163, 184, 0.22)'
        : 'rgba(148, 163, 184, 0.28)';
      ctx.stroke();

      // Recessed Inner Roof Deck
      ctx.fillStyle = isNight ? 'rgba(5, 8, 16, 0.42)' : 'rgba(11, 15, 25, 0.26)';
      ctx.beginPath();
      ctx.roundRect(bld.x + 7, bld.y + 7, bld.w - 14, bld.h - 14, 4);
      ctx.fill();

      // Night Mode: Lit Window Strips & Commercial Neon Rooftop Trim
      if (isNight) {
        const strips = bld.windowStrips;
        for (let wIdx = 0; wIdx < strips.length; wIdx++) {
          const ws = strips[wIdx];
          ctx.fillStyle = ws.color;
          ctx.fillRect(ws.x, ws.y, ws.w, ws.h);
        }

        if (bld.neon) {
          ctx.beginPath();
          ctx.roundRect(bld.x + 6, bld.y + 6, bld.w - 12, bld.h - 12, 4);
          ctx.lineWidth = 4.5;
          ctx.strokeStyle = bld.neon.halo;
          ctx.stroke();
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = bld.neon.core;
          ctx.stroke();
        }
      }

      // Helipad (with pulsing perimeter beacons at night) or HVAC / Skylight Details
      if (bld.hasHelipad) {
        const cx = bld.x + bld.w * 0.5;
        const cy = bld.y + bld.h * 0.5;
        ctx.beginPath();
        ctx.arc(cx, cy, 24, 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = isNight
          ? 'rgba(251, 191, 36, 0.72)'
          : 'rgba(251, 191, 36, 0.55)';
        ctx.stroke();

        ctx.fillStyle = isNight
          ? 'rgba(251, 191, 36, 0.82)'
          : 'rgba(251, 191, 36, 0.65)';
        ctx.font = '700 16px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('H', cx, cy + 1);

        if (isNight) {
          const beaconCount = 8;
          for (let k = 0; k < beaconCount; k++) {
            const ang = (k / beaconCount) * Math.PI * 2;
            const bx = cx + Math.cos(ang) * 28;
            const by = cy + Math.sin(ang) * 28;
            const isAlt = k % 2 === 0;
            const alpha = isAlt ? 0.35 + pulse * 0.65 : 0.35 + (1 - pulse) * 0.65;
            ctx.beginPath();
            ctx.arc(bx, by, 2.2, 0, Math.PI * 2);
            ctx.fillStyle = isAlt
              ? `rgba(251, 113, 133, ${alpha.toFixed(2)})`
              : `rgba(251, 191, 36, ${alpha.toFixed(2)})`;
            ctx.fill();
          }
        }
      } else {
        for (let v = 0; v < bld.vents.length; v++) {
          const vt = bld.vents[v];
          if (vt.skylight) {
            ctx.fillStyle = isNight
              ? 'rgba(56, 189, 248, 0.36)'
              : 'rgba(56, 189, 248, 0.18)';
            ctx.strokeStyle = isNight
              ? 'rgba(125, 211, 252, 0.65)'
              : 'rgba(56, 189, 248, 0.42)';
          } else {
            ctx.fillStyle = isNight ? '#0d131f' : '#161e2c';
            ctx.strokeStyle = 'rgba(148, 163, 184, 0.26)';
          }
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(vt.x, vt.y, vt.w, vt.h, 2);
          ctx.fill();
          ctx.stroke();

          if (!vt.skylight && vt.w >= 16 && vt.h >= 14) {
            ctx.beginPath();
            ctx.arc(vt.x + vt.w * 0.5, vt.y + vt.h * 0.5, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#070b12';
            ctx.fill();
          }
        }
      }
    }
  }

  /**
   * Renders viewport-culled streetlamp poles along sidewalks, plus warm-amber
   * additive light pools on the night asphalt using a pre-baked offscreen sprite.
   */
  #drawStreetlamps(ctx, viewBounds, isNight) {
    const pad = LAMP_GLOW_RADIUS;
    const minX = viewBounds.minX - pad;
    const maxX = viewBounds.maxX + pad;
    const minY = viewBounds.minY - pad;
    const maxY = viewBounds.maxY + pad;

    ctx.save();

    // 1. Minimalist lamp poles & luminaire heads
    ctx.strokeStyle = isNight ? '#64748b' : '#475569';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (let i = 0; i < this.streetlamps.length; i++) {
      const lamp = this.streetlamps[i];
      if (lamp.lx < minX || lamp.lx > maxX || lamp.ly < minY || lamp.ly > maxY) {
        continue;
      }
      ctx.moveTo(lamp.px, lamp.py);
      ctx.lineTo(lamp.lx, lamp.ly);
    }
    ctx.stroke();

    ctx.fillStyle = isNight ? '#fef08a' : '#cbd5e1';
    for (let i = 0; i < this.streetlamps.length; i++) {
      const lamp = this.streetlamps[i];
      if (lamp.lx < minX || lamp.lx > maxX || lamp.ly < minY || lamp.ly > maxY) {
        continue;
      }
      ctx.beginPath();
      ctx.arc(lamp.lx, lamp.ly, isNight ? 2.4 : 1.9, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Warm-amber additive radial light pools in Night Mode
    if (isNight && this._lampGlowSprite) {
      ctx.globalCompositeOperation = 'lighter';
      const diam = LAMP_GLOW_RADIUS * 2;
      for (let i = 0; i < this.streetlamps.length; i++) {
        const lamp = this.streetlamps[i];
        if (lamp.lx < minX || lamp.lx > maxX || lamp.ly < minY || lamp.ly > maxY) {
          continue;
        }
        ctx.drawImage(
          this._lampGlowSprite,
          lamp.lx - LAMP_GLOW_RADIUS,
          lamp.ly - LAMP_GLOW_RADIUS,
          diam,
          diam
        );
      }
    }

    ctx.restore();
  }

  #drawObstacles(ctx, isNight) {
    if (this.obstacles.length === 0) return;

    ctx.save();
    for (let i = 0; i < this.obstacles.length; i++) {
      const obs = this.obstacles[i];
      const poly = obs.polygon;

      ctx.beginPath();
      ctx.moveTo(poly[0].x, poly[0].y);
      for (let j = 1; j < poly.length; j++) {
        ctx.lineTo(poly[j].x, poly[j].y);
      }
      ctx.closePath();

      ctx.fillStyle = isNight
        ? 'rgba(244, 63, 94, 0.38)'
        : 'rgba(244, 63, 94, 0.28)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fb7185';
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Renders painted/lit approach stop-line bars, corner R/Y/G signal heads,
   * Night Mode radial signal glows, and brief red-light violation flash rings.
   */
  #drawTrafficSignals(ctx, viewBounds, isNight) {
    ctx.save();
    ctx.lineCap = 'round';

    for (let i = 0; i < this.intersections.length; i++) {
      const inter = this.intersections[i];
      if (
        inter.x < viewBounds.minX - 150 ||
        inter.x > viewBounds.maxX + 150 ||
        inter.y < viewBounds.minY - 150 ||
        inter.y > viewBounds.maxY + 150
      ) {
        continue;
      }

      const apps = inter.approaches;
      for (let a = 0; a < apps.length; a++) {
        const app = apps[a];
        const st = app.state;

        // 1. Full-width stop-line bar across the approach:
        // Bright crimson on RED, bright amber on YELLOW, subtle faint guide on GREEN
        if (st === 'RED') {
          ctx.beginPath();
          ctx.moveTo(app.paintP1.x, app.paintP1.y);
          ctx.lineTo(app.paintP2.x, app.paintP2.y);
          ctx.lineWidth = 7;
          ctx.strokeStyle = isNight
            ? 'rgba(255, 42, 85, 0.28)'
            : 'rgba(255, 42, 85, 0.2)';
          ctx.stroke();

          ctx.lineWidth = 3.8;
          ctx.strokeStyle = '#ff2a55';
          ctx.stroke();
        } else if (st === 'YELLOW') {
          ctx.beginPath();
          ctx.moveTo(app.paintP1.x, app.paintP1.y);
          ctx.lineTo(app.paintP2.x, app.paintP2.y);
          ctx.lineWidth = 6;
          ctx.strokeStyle = 'rgba(251, 191, 36, 0.22)';
          ctx.stroke();

          ctx.lineWidth = 3.4;
          ctx.strokeStyle = '#fbbf24';
          ctx.stroke();
        } else {
          ctx.beginPath();
          ctx.setLineDash([8, 10]);
          ctx.moveTo(app.paintP1.x, app.paintP1.y);
          ctx.lineTo(app.paintP2.x, app.paintP2.y);
          ctx.lineWidth = 1.4;
          ctx.strokeStyle = isNight
            ? 'rgba(34, 197, 94, 0.24)'
            : 'rgba(34, 197, 94, 0.16)';
          ctx.stroke();
          ctx.setLineDash([]);
        }

        // 2. Mast-arm pole connecting sidewalk anchor directly to overhanging signal head
        const hx = app.headX;
        const hy = app.headY;
        ctx.beginPath();
        ctx.moveTo(app.poleX, app.poleY);
        ctx.lineTo(hx, hy);
        ctx.lineWidth = 2.2;
        ctx.strokeStyle = '#64748b';
        ctx.stroke();

        ctx.beginPath();
        ctx.arc(app.poleX, app.poleY, 2.5, 0, Math.PI * 2);
        ctx.fillStyle = '#94a3b8';
        ctx.fill();

        const hw = app.horizontalHead ? 19 : 8;
        const hh = app.horizontalHead ? 8 : 19;

        ctx.fillStyle = '#090d16';
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.roundRect(hx - hw * 0.5, hy - hh * 0.5, hw, hh, 3);
        ctx.fill();
        ctx.stroke();

        const offsets = [-5.2, 0, 5.2];
        const states = ['RED', 'YELLOW', 'GREEN'];
        const activeColors = ['#ff2a55', '#fbbf24', '#22c55e'];
        const dimColors = ['#3b121d', '#3b2e10', '#0e3321'];

        for (let k = 0; k < 3; k++) {
          const lx = app.horizontalHead ? hx + offsets[k] : hx;
          const ly = app.horizontalHead ? hy : hy + offsets[k];
          const isLit = st === states[k];

          ctx.beginPath();
          ctx.arc(lx, ly, isLit ? 2.3 : 1.6, 0, Math.PI * 2);
          ctx.fillStyle = isLit ? activeColors[k] : dimColors[k];
          ctx.fill();

          if (isNight && isLit) {
            const sprite =
              k === 0
                ? this._redLightSprite
                : k === 1
                  ? this._yellowLightSprite
                  : this._greenLightSprite;
            if (sprite) {
              ctx.save();
              ctx.globalCompositeOperation = 'lighter';
              ctx.drawImage(sprite, lx - 24, ly - 24, 48, 48);
              ctx.restore();
            }
          }
        }
      }
    }

    // 3. Red-light violation flash rings
    for (let i = 0; i < this.violationFlashes.length; i++) {
      const fl = this.violationFlashes[i];
      const progress = 1 - fl.life / 20;
      const radius = 16 + progress * 34;
      const alpha = (1 - progress) * 0.75;

      ctx.beginPath();
      ctx.arc(fl.x, fl.y, radius, 0, Math.PI * 2);
      ctx.lineWidth = 3;
      ctx.strokeStyle = `rgba(255, 42, 85, ${alpha.toFixed(2)})`;
      ctx.stroke();
    }

    ctx.restore();
  }

  drawMinimap(
    ctx,
    width,
    height,
    {
      leaderCar = null,
      rivalCar = null,
      trafficCars = [],
      isManual = false,
      isNight = false
    } = {}
  ) {
    ctx.clearRect(0, 0, width, height);

    const pad = 10;
    const scale = (Math.min(width, height) - pad * 2) / (this.outerCurbLimit * 2);
    const toMiniX = (wx) => width * 0.5 + wx * scale;
    const toMiniY = (wy) => height * 0.5 + wy * scale;

    const curbSpan = this.outerCurbLimit * 2 * scale;
    ctx.fillStyle = isNight ? '#060a13' : '#0f1623';
    ctx.beginPath();
    ctx.roundRect(
      width * 0.5 - curbSpan * 0.5,
      height * 0.5 - curbSpan * 0.5,
      curbSpan,
      curbSpan,
      5
    );
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = isNight
      ? 'rgba(56, 189, 248, 0.25)'
      : 'rgba(148, 163, 184, 0.25)';
    ctx.stroke();

    for (let i = 0; i < this.blocks.length; i++) {
      const b = this.blocks[i];
      const bx = toMiniX(b.x);
      const by = toMiniY(b.y);
      const bw = b.w * scale;
      const bh = b.h * scale;

      if (isNight) {
        ctx.fillStyle =
          b.kind === 'park'
            ? '#0d2920'
            : b.kind === 'parking'
              ? '#111827'
              : '#182234';
      } else {
        ctx.fillStyle =
          b.kind === 'park'
            ? '#184234'
            : b.kind === 'parking'
              ? '#1e293b'
              : '#283548';
      }
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, 2);
      ctx.fill();

      // Tiny warm amber window accent on night minimap building blocks
      if (isNight && b.kind === 'buildings') {
        ctx.strokeStyle = 'rgba(251, 191, 36, 0.24)';
        ctx.lineWidth = 0.7;
        ctx.stroke();
      }
    }

    if (this.routeRestrictions && this.centerline.length > 0) {
      ctx.beginPath();
      ctx.moveTo(toMiniX(this.centerline[0].x), toMiniY(this.centerline[0].y));
      for (let i = 1; i < this.centerline.length; i++) {
        ctx.lineTo(toMiniX(this.centerline[i].x), toMiniY(this.centerline[i].y));
      }
      ctx.closePath();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = isNight
        ? 'rgba(56, 189, 248, 0.6)'
        : 'rgba(56, 189, 248, 0.42)';
      ctx.stroke();
    }

    ctx.fillStyle = isNight ? '#cbd5e1' : '#94a3b8';
    for (let i = 0; i < trafficCars.length; i++) {
      const npc = trafficCars[i];
      ctx.beginPath();
      ctx.arc(toMiniX(npc.x), toMiniY(npc.y), 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    if (rivalCar) {
      const rx = toMiniX(rivalCar.x);
      const ry = toMiniY(rivalCar.y);
      ctx.beginPath();
      ctx.arc(rx, ry, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(251, 191, 36, 0.32)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(rx, ry, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = '#fbbf24';
      ctx.fill();
    }

    if (leaderCar) {
      const lx = toMiniX(leaderCar.x);
      const ly = toMiniY(leaderCar.y);
      const dotColor = rivalCar ? '#38bdf8' : isManual ? '#34d399' : '#38bdf8';

      ctx.beginPath();
      ctx.arc(lx, ly, 5.5, 0, Math.PI * 2);
      ctx.fillStyle =
        !rivalCar && isManual
          ? 'rgba(52, 211, 153, 0.32)'
          : 'rgba(56, 189, 248, 0.34)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(lx, ly, 2.9, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
    }
  }
}
