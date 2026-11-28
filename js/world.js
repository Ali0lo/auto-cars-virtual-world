import { getPolyBounds, pointInPolygon } from './utils.js';

/**
 * Plain 2D world featuring an infinite subtle coordinate grid,
 * a smooth closed-loop Catmull-Rom track with inner/outer borders,
 * centerline arc-length & lateral offset scoring, and interactive rectangular obstacles.
 */
export class World {
  constructor() {
    this.trackWidth = 156;
    this.gridSpacing = 80;

    this.centerline = [];
    this.outerLoop = [];
    this.innerLoop = [];
    this.borders = [];
    this.obstacles = [];

    this.centerSegments = [];
    this.totalTrackLength = 0;
    this.startPose = { x: 0, y: 0, angle: 0 };

    this.#buildDefaultTrack();
  }

  #buildDefaultTrack() {
    // Closed circuit waypoints featuring straights, sweeping turns, and an S-bend
    // so evolving cars must master both left and right steering.
    const waypoints = [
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

    const samplesPerSegment = 10;
    const n = waypoints.length;
    this.centerline = [];

    for (let i = 0; i < n; i++) {
      const p0 = waypoints[(i - 1 + n) % n];
      const p1 = waypoints[i];
      const p2 = waypoints[(i + 1) % n];
      const p3 = waypoints[(i + 2) % n];

      for (let s = 0; s < samplesPerSegment; s++) {
        const t = s / samplesPerSegment;
        this.centerline.push(this.#catmullRom(p0, p1, p2, p3, t));
      }
    }

    const totalPts = this.centerline.length;
    const halfWidth = this.trackWidth / 2;
    this.outerLoop = [];
    this.innerLoop = [];

    for (let i = 0; i < totalPts; i++) {
      const prev = this.centerline[(i - 1 + totalPts) % totalPts];
      const next = this.centerline[(i + 1) % totalPts];
      const curr = this.centerline[i];

      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const tx = dx / len;
      const ty = dy / len;

      // Left-hand unit normal relative to forward tangent
      const nx = ty;
      const ny = -tx;

      this.outerLoop.push({
        x: curr.x - nx * halfWidth,
        y: curr.y - ny * halfWidth
      });
      this.innerLoop.push({
        x: curr.x + nx * halfWidth,
        y: curr.y + ny * halfWidth
      });
    }

    // Precompute border line segments with AABBs for fast raycast & collision rejection
    this.borders = [];
    this.#appendLoopSegments(this.outerLoop);
    this.#appendLoopSegments(this.innerLoop);

    // Precompute centerline segments and cumulative arc-length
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

    // Position the start line along the main straight (midway between waypoint 0 and 1)
    const startIdx = Math.floor(samplesPerSegment * 0.45);
    const sp = this.centerline[startIdx];
    const spNext = this.centerline[(startIdx + 1) % totalPts];
    const tdx = spNext.x - sp.x;
    const tdy = spNext.y - sp.y;
    const tLen = Math.hypot(tdx, tdy) || 1;
    const utx = tdx / tLen;
    const uty = tdy / tLen;

    this.startPose = {
      x: sp.x,
      y: sp.y,
      angle: Math.atan2(-utx, -uty),
      tx: utx,
      ty: uty,
      nx: uty,
      ny: -utx
    };
  }

  #catmullRom(p0, p1, p2, p3, t) {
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

  #appendLoopSegments(loop) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const p1 = loop[i];
      const p2 = loop[(i + 1) % n];
      this.borders.push({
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
   * Updates unwrapped forward progress along the loop and returns track metrics:
   * { progress, centerOffset, trackAngle }.
   */
  updateCarMetrics(car) {
    const { dist, arcPos, angle } = this.projectToTrack(car.x, car.y);
    if (car._lastArcPos === null || car._lastArcPos === undefined) {
      car._lastArcPos = arcPos;
      car._unwrappedProgress = 0;
      return { progress: 0, centerOffset: dist, trackAngle: angle };
    }

    let delta = arcPos - car._lastArcPos;
    const halfTrack = this.totalTrackLength * 0.5;
    if (delta > halfTrack) delta -= this.totalTrackLength;
    else if (delta < -halfTrack) delta += this.totalTrackLength;

    car._lastArcPos = arcPos;
    car._unwrappedProgress = (car._unwrappedProgress || 0) + delta;

    return {
      progress: Math.max(0, car._unwrappedProgress),
      centerOffset: dist,
      trackAngle: angle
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

    // Remove existing obstacle if clicked inside (or very close to center)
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

    // Check if the point lies within the drivable track surface
    const proj = this.projectToTrack(wx, wy);
    if (proj.dist > this.trackWidth * 0.46) {
      return { action: 'outside_track' };
    }

    // Keep immediate spawn zone clear so newly spawned generations don't collide at t=0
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
  draw(ctx, camera) {
    this.#drawGrid(ctx, camera);
    this.#drawTrack(ctx);
    this.#drawStartLine(ctx);
    this.#drawObstacles(ctx);
  }

  #drawGrid(ctx, camera) {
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
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';

    for (let x = startX; x <= endX; x += step) {
      ctx.moveTo(x, startY);
      ctx.lineTo(x, endY);
    }
    for (let y = startY; y <= endY; y += step) {
      ctx.moveTo(startX, y);
      ctx.lineTo(endX, y);
    }
    ctx.stroke();

    // Subtle origin crosshair axes
    ctx.beginPath();
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.13)';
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

  #drawTrack(ctx) {
    ctx.save();

    // Asphalt road surface using even-odd fill between outer and inner loops
    ctx.beginPath();
    this.#traceLoop(ctx, this.outerLoop);
    this.#traceLoop(ctx, this.innerLoop);
    ctx.fillStyle = '#141b26';
    ctx.fill('evenodd');

    // Subtle dashed centerline
    ctx.beginPath();
    this.#traceLoop(ctx, this.centerline);
    ctx.setLineDash([16, 18]);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.stroke();
    ctx.setLineDash([]);

    // Crisp outer & inner track boundaries
    ctx.beginPath();
    this.#traceLoop(ctx, this.outerLoop);
    this.#traceLoop(ctx, this.innerLoop);
    ctx.lineWidth = 3;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#cbd5e1';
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

  #drawStartLine(ctx) {
    const { x, y, angle } = this.startPose;
    const usableW = this.trackWidth - 8;

    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-angle);

    // Subtle checkered start/finish bar
    const cols = 10;
    const rows = 2;
    const cellW = usableW / cols;
    const cellH = 7;

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        ctx.fillStyle =
          (r + c) % 2 === 0
            ? 'rgba(248, 250, 252, 0.78)'
            : 'rgba(30, 41, 59, 0.85)';
        ctx.fillRect(
          -usableW / 2 + c * cellW,
          -cellH + r * cellH,
          cellW,
          cellH
        );
      }
    }

    // Minimal direction chevron ahead of start line
    ctx.beginPath();
    ctx.moveTo(-10, -24);
    ctx.lineTo(0, -34);
    ctx.lineTo(10, -24);
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.45)';
    ctx.stroke();

    ctx.restore();
  }

  #drawObstacles(ctx) {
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

      ctx.fillStyle = 'rgba(244, 63, 94, 0.24)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fb7185';
      ctx.stroke();
    }
    ctx.restore();
  }
}
