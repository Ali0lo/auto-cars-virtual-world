import {
  lerp,
  clamp,
  mulberry32,
  normalizeAngle,
  getIntersection,
  getPolyBounds,
  pointInPolygon
} from './utils.js';

const DEFAULT_WAYPOINTS = [
  { x: 0, y: 260 },
  { x: 0, y: -260 },
  { x: 220, y: -680 },
  { x: 740, y: -780 },
  { x: 1260, y: -620 },
  { x: 1520, y: -180 },
  { x: 1320, y: 260 },
  { x: 1020, y: 420 },
  { x: 1180, y: 820 },
  { x: 760, y: 1080 },
  { x: 240, y: 960 },
  { x: -40, y: 640 }
];

/**
 * Plain 2D world featuring an infinite subtle coordinate grid,
 * a Default circuit + seeded Procedural Closed-Loop Catmull-Rom Track Generator,
 * lap counting, centerline offset metrics, and interactive rectangular obstacles.
 */
export class World {
  constructor() {
    this.trackWidth = 156;
    this.gridSpacing = 80;

    this.isDefaultTrack = true;
    this.trackSeed = null;
    this.trackName = 'Default';

    this.centerline = [];
    this.outerLoop = [];
    this.innerLoop = [];
    this.borders = [];
    this.obstacles = [];

    this.centerSegments = [];
    this.vertexTangents = [];
    this.totalTrackLength = 0;
    this.startArcPos = 0;
    this.startPose = { x: 0, y: 0, angle: 0 };

    this.loadDefaultTrack();
  }

  getSpawnPoint() {
    return {
      x: this.startPose.x,
      y: this.startPose.y,
      angle: this.startPose.angle
    };
  }

  setRouteRestrictions() {
    // Closed-loop circuits are naturally bounded by inner/outer borders
  }

  resetSignals() {}

  updateSignals() {}

  getActiveStopLines() {
    return [];
  }

  isWaitingAtRedLight() {
    return false;
  }

  checkRedLightViolation() {
    return false;
  }

  getUpcomingStopDistance() {
    return null;
  }

  /**
   * Restores the original hand-crafted closed-loop circuit (`Default`).
   */
  loadDefaultTrack() {
    this.isDefaultTrack = true;
    this.trackSeed = null;
    this.trackName = 'Default';

    const centerline = this.#sampleClosedSpline(DEFAULT_WAYPOINTS, 10, false);
    const geom = this.#computeTrackGeometry(centerline, 4);
    this.#applyTrackGeometry(geom);
    return this.trackName;
  }

  /**
   * Generates a reproducible, validated, non-self-intersecting closed-loop Catmull-Rom track.
   * Uses 10-14 radial control points with radial modulation and angular jitter to mix
   * straights, sweeping turns, and tight chicanes in either CW or CCW direction.
   */
  generateTrack(seed = null) {
    const numericSeed =
      Number.isFinite(seed) && seed > 0
        ? Math.floor(seed)
        : Math.floor(1000 + Math.random() * 9000);

    const maxAttempts = 40;
    let validGeom = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const rng = mulberry32(numericSeed + attempt * 7919);
      // Gradually calm extreme radial swings if early attempts pinch too tight
      const calm = Math.max(0.35, 1 - attempt * 0.022);
      const waypoints = this.#synthesizeWaypoints(rng, calm);
      const rawCenterline = this.#sampleClosedSpline(waypoints, 11, true);
      const startIdx = this.#findStraightestStartIndex(rawCenterline);

      // Rotate centerline so startIdx sits consistently near index 4
      const n = rawCenterline.length;
      const shift = (startIdx - 4 + n) % n;
      const rotated = new Array(n);
      for (let i = 0; i < n; i++) {
        rotated[i] = rawCenterline[(i + shift) % n];
      }

      const candidate = this.#computeTrackGeometry(rotated, 4);
      if (this.#validateTrackGeometry(candidate)) {
        validGeom = candidate;
        break;
      }
    }

    if (!validGeom) {
      // Safe oval-chicane fallback guaranteed never to self-intersect
      const rng = mulberry32(numericSeed);
      const fallbackPts = [];
      const count = 12;
      const dir = rng() < 0.5 ? 1 : -1;
      for (let i = 0; i < count; i++) {
        const theta = dir * ((i / count) * Math.PI * 2);
        const r = 820 + Math.sin(theta * 2) * 110;
        fallbackPts.push({ x: Math.cos(theta) * r * 1.15, y: Math.sin(theta) * r });
      }
      const cl = this.#sampleClosedSpline(fallbackPts, 10, true);
      validGeom = this.#computeTrackGeometry(cl, 4);
    }

    this.isDefaultTrack = false;
    this.trackSeed = numericSeed;
    this.trackName = `Track #${numericSeed}`;
    this.#applyTrackGeometry(validGeom);
    return numericSeed;
  }

  #synthesizeWaypoints(rng, calm = 1) {
    // 10 to 14 control points around a closed loop
    const numPoints = 10 + Math.floor(rng() * 5);
    const direction = rng() < 0.5 ? 1 : -1; // Randomize CW vs CCW to prevent turn memorization
    const baseRx = 820 + rng() * 260;
    const baseRy = 660 + rng() * 220;
    const angleStep = (Math.PI * 2) / numPoints;
    const phaseA = rng() * Math.PI * 2;
    const phaseB = rng() * Math.PI * 2;

    const radii = new Array(numPoints);
    for (let i = 0; i < numPoints; i++) {
      const baseTheta = i * angleStep;
      // Blend macro oval/kidney shape with local chicane indentations & straight extensions
      const macro =
        1 +
        0.16 * calm * Math.sin(2 * baseTheta + phaseA) +
        0.1 * calm * Math.cos(3 * baseTheta + phaseB);
      const local = 1 + (rng() * 2 - 1) * 0.28 * calm;
      radii[i] = clamp(macro * local, 0.56, 1.34);
    }

    // Light 3-tap smoothing so tight chicanes stay smooth enough for 156px road width
    const smoothedRadii = new Array(numPoints);
    for (let i = 0; i < numPoints; i++) {
      const prev = radii[(i - 1 + numPoints) % numPoints];
      const next = radii[(i + 1) % numPoints];
      smoothedRadii[i] = prev * 0.18 + radii[i] * 0.64 + next * 0.18;
    }

    const rawPoints = [];
    for (let i = 0; i < numPoints; i++) {
      const jitter = (rng() * 2 - 1) * angleStep * 0.18 * calm;
      const theta = direction * (i * angleStep + jitter);
      const rScale = smoothedRadii[i];
      rawPoints.push({
        x: Math.cos(theta) * baseRx * rScale,
        y: Math.sin(theta) * baseRy * rScale
      });
    }

    // Center track around world origin (0, 0)
    let cx = 0;
    let cy = 0;
    for (let i = 0; i < numPoints; i++) {
      cx += rawPoints[i].x;
      cy += rawPoints[i].y;
    }
    cx /= numPoints;
    cy /= numPoints;

    for (let i = 0; i < numPoints; i++) {
      rawPoints[i].x -= cx;
      rawPoints[i].y -= cy;
    }

    return rawPoints;
  }

  /**
   * Samples a closed Catmull-Rom loop.
   * Uses centripetal parameterization on procedural tracks to prevent cusps/loops.
   */
  #sampleClosedSpline(waypoints, samplesPerSegment = 10, centripetal = false) {
    const n = waypoints.length;
    const pts = [];

    for (let i = 0; i < n; i++) {
      const p0 = waypoints[(i - 1 + n) % n];
      const p1 = waypoints[i];
      const p2 = waypoints[(i + 1) % n];
      const p3 = waypoints[(i + 2) % n];

      for (let s = 0; s < samplesPerSegment; s++) {
        const t = s / samplesPerSegment;
        pts.push(
          centripetal
            ? this.#centripetalCatmullRom(p0, p1, p2, p3, t)
            : this.#uniformCatmullRom(p0, p1, p2, p3, t)
        );
      }
    }

    return pts;
  }

  #uniformCatmullRom(p0, p1, p2, p3, t) {
    const t2 = t * t;
    const t3 = t2 * t;

    const x =
      0.5 *
      (2 * p1.x +
        (-p0.x + p2.x) * t +
        (2 * p0.x - 5 * p1.x + 4 * p2.x - p3.x) * t2 +
        (-p0.x + 3 * p1.x - 3 * p2.x + p3.x) * t3);

    const y =
      0.5 *
      (2 * p1.y +
        (-p0.y + p2.y) * t +
        (2 * p0.y - 5 * p1.y + 4 * p2.y - p3.y) * t2 +
        (-p0.y + 3 * p1.y - 3 * p2.y + p3.y) * t3);

    return { x, y };
  }

  #centripetalCatmullRom(p0, p1, p2, p3, u) {
    const knotDist = (a, b) => Math.pow(Math.hypot(b.x - a.x, b.y - a.y), 0.5) || 1e-4;
    const t0 = 0;
    const t1 = t0 + knotDist(p0, p1);
    const t2 = t1 + knotDist(p1, p2);
    const t3 = t2 + knotDist(p2, p3);
    const t = t1 + (t2 - t1) * u;

    const interp = (a, b, ta, tb) => {
      const denom = tb - ta || 1e-6;
      const wA = (tb - t) / denom;
      const wB = (t - ta) / denom;
      return {
        x: a.x * wA + b.x * wB,
        y: a.y * wA + b.y * wB
      };
    };

    const A1 = interp(p0, p1, t0, t1);
    const A2 = interp(p1, p2, t1, t2);
    const A3 = interp(p2, p3, t2, t3);
    const B1 = interp(A1, A2, t0, t2);
    const B2 = interp(A2, A3, t1, t3);
    return interp(B1, B2, t1, t2);
  }

  #findStraightestStartIndex(centerline) {
    const n = centerline.length;
    let bestIdx = 0;
    let lowestCurvature = Infinity;

    for (let i = 0; i < n; i++) {
      let curvatureSum = 0;
      for (let k = -2; k <= 4; k++) {
        const a = centerline[(i + k - 1 + n) % n];
        const b = centerline[(i + k + n) % n];
        const c = centerline[(i + k + 1 + n) % n];
        const ang1 = Math.atan2(b.y - a.y, b.x - a.x);
        const ang2 = Math.atan2(c.y - b.y, c.x - b.x);
        curvatureSum += Math.abs(normalizeAngle(ang2 - ang1));
      }
      if (curvatureSum < lowestCurvature) {
        lowestCurvature = curvatureSum;
        bestIdx = i;
      }
    }

    return bestIdx;
  }

  #computeTrackGeometry(centerline, startIdx = 4) {
    const totalPts = centerline.length;
    const halfWidth = this.trackWidth / 2;
    const outerLoop = [];
    const innerLoop = [];
    const vertexTangents = [];

    for (let i = 0; i < totalPts; i++) {
      const prev = centerline[(i - 1 + totalPts) % totalPts];
      const next = centerline[(i + 1) % totalPts];
      const curr = centerline[i];

      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const tx = dx / len;
      const ty = dy / len;

      vertexTangents.push({ tx, ty });

      const nx = ty;
      const ny = -tx;

      outerLoop.push({
        x: curr.x - nx * halfWidth,
        y: curr.y - ny * halfWidth
      });
      innerLoop.push({
        x: curr.x + nx * halfWidth,
        y: curr.y + ny * halfWidth
      });
    }

    const borders = [];
    this.#appendLoopSegmentsTo(borders, outerLoop);
    this.#appendLoopSegmentsTo(borders, innerLoop);

    const centerSegments = [];
    let cum = 0;
    for (let i = 0; i < totalPts; i++) {
      const a = centerline[i];
      const b = centerline[(i + 1) % totalPts];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1e-6;
      centerSegments.push({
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

    const clampedStartIdx = startIdx % totalPts;
    const startArcPos = centerSegments[clampedStartIdx].startArc;
    const sp = centerline[clampedStartIdx];
    const spNext = centerline[(clampedStartIdx + 1) % totalPts];
    const tdx = spNext.x - sp.x;
    const tdy = spNext.y - sp.y;
    const tLen = Math.hypot(tdx, tdy) || 1;
    const utx = tdx / tLen;
    const uty = tdy / tLen;

    const startPose = {
      x: sp.x,
      y: sp.y,
      angle: Math.atan2(-utx, -uty),
      tx: utx,
      ty: uty,
      nx: uty,
      ny: -utx
    };

    return {
      centerline,
      outerLoop,
      innerLoop,
      borders,
      centerSegments,
      vertexTangents,
      totalTrackLength: cum,
      startArcPos,
      startPose
    };
  }

  /**
   * Validates that inner/outer borders never self-intersect, cross each other,
   * fold sharply, or pinch opposite sides of the track too close together.
   */
  #validateTrackGeometry(geom) {
    const { centerline, outerLoop, innerLoop } = geom;
    const n = centerline.length;

    // 1. Check local turning angle & minimum segment length so inner border never folds
    for (let i = 0; i < n; i++) {
      const prev = centerline[(i - 1 + n) % n];
      const curr = centerline[i];
      const next = centerline[(i + 1) % n];

      const d1 = Math.hypot(curr.x - prev.x, curr.y - prev.y);
      if (d1 < 8) return false;

      const a1 = Math.atan2(curr.y - prev.y, curr.x - prev.x);
      const a2 = Math.atan2(next.y - curr.y, next.x - curr.x);
      if (Math.abs(normalizeAngle(a2 - a1)) > 0.33) {
        return false;
      }
    }

    // 2. Non-local centerline clearance check (prevents narrow pinches between opposite lanes)
    const minNonLocalClearanceSq = Math.pow(this.trackWidth * 1.65, 2);
    const minIndexGap = 10;
    for (let i = 0; i < n; i++) {
      const pi = centerline[i];
      for (let j = i + minIndexGap; j < n; j++) {
        if (n - (j - i) < minIndexGap) continue;
        const pj = centerline[j];
        const dx = pi.x - pj.x;
        const dy = pi.y - pj.y;
        if (dx * dx + dy * dy < minNonLocalClearanceSq) {
          return false;
        }
      }
    }

    // 3. Check self-intersections within outerLoop and within innerLoop
    if (this.#loopSelfIntersects(outerLoop) || this.#loopSelfIntersects(innerLoop)) {
      return false;
    }

    // 4. Check intersections between outerLoop and innerLoop
    for (let i = 0; i < n; i++) {
      const o1 = outerLoop[i];
      const o2 = outerLoop[(i + 1) % n];
      for (let j = 0; j < n; j++) {
        const i1 = innerLoop[j];
        const i2 = innerLoop[(j + 1) % n];
        if (getIntersection(o1, o2, i1, i2)) {
          return false;
        }
      }
    }

    return true;
  }

  #loopSelfIntersects(loop) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const a1 = loop[i];
      const a2 = loop[(i + 1) % n];
      for (let j = i + 2; j < n; j++) {
        // Adjacent segments share an endpoint; skip wrap-around neighbor
        if (i === 0 && j === n - 1) continue;
        const b1 = loop[j];
        const b2 = loop[(j + 1) % n];
        if (getIntersection(a1, a2, b1, b2)) {
          return true;
        }
      }
    }
    return false;
  }

  #applyTrackGeometry(geom) {
    this.centerline = geom.centerline;
    this.outerLoop = geom.outerLoop;
    this.innerLoop = geom.innerLoop;
    this.borders = geom.borders;
    this.centerSegments = geom.centerSegments;
    this.vertexTangents = geom.vertexTangents;
    this.totalTrackLength = geom.totalTrackLength;
    this.startArcPos = geom.startArcPos;
    this.startPose = geom.startPose;
  }

  /**
   * Samples a smooth C1-continuous pose { x, y, angle } at wrapped arc-length `arcPos`
   * and lateral offset `lateralOffset` (negative = outer/right, positive = inner/left).
   */
  sampleAtArc(arcPos, lateralOffset = 0) {
    const segs = this.centerSegments;
    const n = segs.length;
    if (n === 0 || this.totalTrackLength <= 0) {
      return { x: 0, y: 0, angle: 0 };
    }

    let s = arcPos % this.totalTrackLength;
    if (s < 0) s += this.totalTrackLength;

    // Binary search for segment containing arc position `s`
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (segs[mid].startArc <= s) {
        lo = mid;
      } else {
        hi = mid - 1;
      }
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

  #appendLoopSegmentsTo(target, loop) {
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

  /**
   * Projects (x, y) onto the closest centerline segment.
   * Returns { dist, arcPos, angle }.
   */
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

  /**
   * Updates unwrapped forward progress along the loop, tracks completed full laps
   * on any track circumference, and returns:
   * { progress, centerOffset, trackAngle, laps, bestLaps, completedNewLap }.
   */
  updateCarMetrics(car) {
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

  updateCarProgress(car) {
    return this.updateCarMetrics(car).progress;
  }

  /**
   * Toggles a rectangular obstacle at world coordinates (wx, wy).
   * Clicking an existing obstacle removes it; clicking open track places one.
   */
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

    const proj = this.projectToTrack(wx, wy);
    if (proj.dist > this.trackWidth * 0.46) {
      return { action: 'outside_track' };
    }

    if (Math.hypot(wx - this.startPose.x, wy - this.startPose.y) < 75) {
      return { action: 'near_spawn' };
    }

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
    for (let i = 0; i < polygon.length; i++) {
      segments.push({
        p1: polygon[i],
        p2: polygon[(i + 1) % polygon.length]
      });
    }

    return {
      x,
      y,
      width,
      height,
      angle,
      polygon,
      segments,
      bounds: getPolyBounds(polygon)
    };
  }

  /**
   * Renders the visible coordinate grid, closed-loop track, start line, and obstacles.
   */
  draw(ctx, camera, { isNight = false } = {}) {
    this.#drawGrid(ctx, camera, isNight);
    this.#drawTrack(ctx, isNight);
    this.#drawStartLine(ctx, isNight);
    this.#drawObstacles(ctx, isNight);
  }

  #drawGrid(ctx, camera, isNight) {
    const { x: camX, y: camY, zoom, viewportWidth, viewportHeight } = camera;
    const halfW = viewportWidth / (2 * zoom);
    const halfH = viewportHeight / (2 * zoom);

    const step = this.gridSpacing;
    const startX = Math.floor((camX - halfW) / step) * step;
    const endX = Math.ceil((camX + halfW) / step) * step;
    const startY = Math.floor((camY - halfH) / step) * step;
    const endY = Math.ceil((camY + halfH) / step) * step;

    ctx.save();
    ctx.beginPath();
    ctx.lineWidth = 1 / zoom;
    ctx.strokeStyle = isNight
      ? 'rgba(56, 189, 248, 0.048)'
      : 'rgba(148, 163, 184, 0.07)';

    for (let x = startX; x <= endX; x += step) {
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
    }
    for (let y = startY; y <= endY; y += step) {
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    ctx.beginPath();
    ctx.strokeStyle = isNight
      ? 'rgba(56, 189, 248, 0.1)'
      : 'rgba(148, 163, 184, 0.13)';
    if (startX <= 0 && endX >= 0) {
      ctx.moveTo(0, startY);
      ctx.lineTo(0, endY);
    }
    if (startY <= 0 && endY >= 0) {
      ctx.moveTo(startX, 0);
      ctx.lineTo(endX, 0);
    }
    ctx.stroke();
    ctx.restore();
  }

  #drawTrack(ctx, isNight) {
    ctx.save();

    // Asphalt surface
    ctx.beginPath();
    this.#traceLoop(ctx, this.outerLoop);
    this.#traceLoop(ctx, this.innerLoop);
    ctx.fillStyle = isNight ? '#0a0f1a' : '#141b26';
    ctx.fill('evenodd');

    // Dashed centerline
    ctx.beginPath();
    this.#traceLoop(ctx, this.centerline);
    ctx.setLineDash([16, 18]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = isNight
      ? 'rgba(56, 189, 248, 0.2)'
      : 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();
    ctx.setLineDash([]);

    // Subtle multi-pass neon edge glow in Night Mode (no shadowBlur)
    if (isNight) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineJoin = 'round';

      ctx.beginPath();
      this.#traceLoop(ctx, this.outerLoop);
      this.#traceLoop(ctx, this.innerLoop);
      ctx.lineWidth = 9;
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.15)';
      ctx.stroke();

      ctx.lineWidth = 4.5;
      ctx.strokeStyle = 'rgba(125, 211, 252, 0.26)';
      ctx.stroke();
      ctx.restore();
    }

    // Crisp core border lines
    ctx.beginPath();
    this.#traceLoop(ctx, this.outerLoop);
    this.#traceLoop(ctx, this.innerLoop);
    ctx.lineWidth = isNight ? 2.4 : 3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isNight ? '#e0f2fe' : '#cbd5e1';
    ctx.stroke();

    ctx.restore();
  }

  #traceLoop(ctx, points) {
    if (points.length === 0) return;
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i].x, points[i].y);
    }
    ctx.closePath();
  }

  #drawStartLine(ctx, isNight) {
    const { x, y, angle } = this.startPose;
    const usableW = this.trackWidth - 8;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-angle);

    const cols = 10;
    const rows = 2;
    const cellW = usableW / cols;
    const cellH = 7;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle =
          (r + c) % 2 === 0
            ? isNight
              ? 'rgba(224, 242, 254, 0.82)'
              : 'rgba(248, 250, 252, 0.78)'
            : 'rgba(15, 23, 42, 0.88)';
        ctx.fillRect(
          -usableW / 2 + c * cellW,
          -cellH + r * cellH,
          cellW,
          cellH
        );
      }
    }

    ctx.beginPath();
    ctx.moveTo(-10, -24);
    ctx.lineTo(0, -34);
    ctx.lineTo(10, -24);
    ctx.lineWidth = 2;
    ctx.strokeStyle = isNight
      ? 'rgba(56, 189, 248, 0.65)'
      : 'rgba(56, 189, 248, 0.45)';
    ctx.stroke();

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
        ? 'rgba(244, 63, 94, 0.36)'
        : 'rgba(244, 63, 94, 0.24)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fb7185';
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * Renders a compact Minimap of the active closed-loop track, NPC traffic, and leader car.
   */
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
    if (this.outerLoop.length === 0) return;

    if (isNight) {
      ctx.fillStyle = '#060a13';
      ctx.beginPath();
      ctx.roundRect(2, 2, width - 4, height - 4, 6);
      ctx.fill();
    }

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < this.outerLoop.length; i++) {
      const p = this.outerLoop[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const pad = 12;
    const spanX = Math.max(1, maxX - minX);
    const spanY = Math.max(1, maxY - minY);
    const scale = Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY);
    const midX = (minX + maxX) * 0.5;
    const midY = (minY + maxY) * 0.5;
    const toMiniX = (wx) => width * 0.5 + (wx - midX) * scale;
    const toMiniY = (wy) => height * 0.5 + (wy - midY) * scale;

    ctx.beginPath();
    ctx.moveTo(toMiniX(this.centerline[0].x), toMiniY(this.centerline[0].y));
    for (let i = 1; i < this.centerline.length; i++) {
      ctx.lineTo(toMiniX(this.centerline[i].x), toMiniY(this.centerline[i].y));
    }
    ctx.closePath();
    ctx.lineWidth = Math.max(3.5, this.trackWidth * scale);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isNight ? '#111a2b' : '#243044';
    ctx.stroke();

    ctx.lineWidth = isNight ? 1.5 : 1.2;
    ctx.strokeStyle = isNight
      ? 'rgba(56, 189, 248, 0.62)'
      : 'rgba(56, 189, 248, 0.4)';
    ctx.stroke();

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
          ? 'rgba(52, 211, 153, 0.3)'
          : 'rgba(56, 189, 248, 0.34)';
      ctx.fill();

      ctx.beginPath();
      ctx.arc(lx, ly, 2.9, 0, Math.PI * 2);
      ctx.fillStyle = dotColor;
      ctx.fill();
    }
  }
}
