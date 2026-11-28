import { lerp, getIntersection, boundsOverlap } from '../core/utils.js';

/**
 * Wide-angle 9-ray distance sensor (165 deg spread, 280px range).
 * Detects track/curb borders, static obstacles, moving NPC traffic cars,
 * and directional red/late-yellow intersection stop-lines.
 */
export class Sensor {
  constructor(
    car,
    rayCount = 9,
    rayLength = 280,
    raySpread = (Math.PI * 165) / 180
  ) {
    this.car = car;
    this.rayCount = rayCount;
    this.rayLength = rayLength;
    this.raySpread = raySpread;

    this.rays = [];
    this.readings = [];
    this.values = new Array(rayCount).fill(0);
  }

  update(trackBorders, obstacles, trafficCars = [], stopLines = []) {
    this.#castRays();
    this.readings.length = this.rayCount;

    // Precompute car forward vector once for directional stop-line filtering
    const carFx = -Math.sin(this.car.angle);
    const carFy = -Math.cos(this.car.angle);
    const carX = this.car.x;
    const carY = this.car.y;

    for (let i = 0; i < this.rayCount; i++) {
      const reading = this.#getReading(
        this.rays[i],
        trackBorders,
        obstacles,
        trafficCars,
        stopLines,
        carX,
        carY,
        carFx,
        carFy
      );
      this.readings[i] = reading;
      this.values[i] = reading ? 1 - reading.offset : 0;
    }
  }

  #castRays() {
    this.rays.length = this.rayCount;
    const { x, y, angle } = this.car;

    for (let i = 0; i < this.rayCount; i++) {
      const t = this.rayCount === 1 ? 0.5 : i / (this.rayCount - 1);
      const rayAngle = lerp(this.raySpread / 2, -this.raySpread / 2, t) + angle;

      const start = { x, y };
      const end = {
        x: x - Math.sin(rayAngle) * this.rayLength,
        y: y - Math.cos(rayAngle) * this.rayLength
      };

      const bounds = {
        minX: Math.min(start.x, end.x),
        maxX: Math.max(start.x, end.x),
        minY: Math.min(start.y, end.y),
        maxY: Math.max(start.y, end.y)
      };

      this.rays[i] = { start, end, bounds };
    }
  }

  #getReading(
    ray,
    trackBorders,
    obstacles,
    trafficCars,
    stopLines,
    carX,
    carY,
    carFx,
    carFy
  ) {
    let minHit = null;
    const { start, end, bounds } = ray;

    // 1. Track/City curb border segments (AABB pre-filtered)
    for (let i = 0; i < trackBorders.length; i++) {
      const seg = trackBorders[i];
      if (!boundsOverlap(bounds, seg.bounds)) continue;

      const hit = getIntersection(start, end, seg.p1, seg.p2);
      if (hit && (!minHit || hit.offset < minHit.offset)) {
        minHit = hit;
      }
    }

    // 2. Static rectangular obstacles
    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (!boundsOverlap(bounds, obs.bounds)) continue;

      const segs = obs.segments;
      for (let j = 0; j < segs.length; j++) {
        const hit = getIntersection(start, end, segs[j].p1, segs[j].p2);
        if (hit && (!minHit || hit.offset < minHit.offset)) {
          minHit = hit;
        }
      }
    }

    // 3. Moving NPC traffic car polygons
    for (let i = 0; i < trafficCars.length; i++) {
      const npc = trafficCars[i];
      if (!boundsOverlap(bounds, npc.bounds)) continue;

      const segs = npc.segments;
      for (let j = 0; j < segs.length; j++) {
        const hit = getIntersection(start, end, segs[j].p1, segs[j].p2);
        if (hit && (!minHit || hit.offset < minHit.offset)) {
          minHit = hit;
        }
      }
    }

    // 4. Directional active red / late-yellow stop-lines:
    // Active ONLY when car heading aligns with approach (dot > 0.35) AND car is still upstream (> 0)
    for (let i = 0; i < stopLines.length; i++) {
      const sl = stopLines[i];
      if (!boundsOverlap(bounds, sl.bounds)) continue;
      if (carFx * sl.nx + carFy * sl.ny <= 0.35) continue;

      const signedDist = sl.lineCoord - (carX * sl.nx + carY * sl.ny);
      if (signedDist <= 0) continue;

      const hit = getIntersection(start, end, sl.p1, sl.p2);
      if (hit && (!minHit || hit.offset < minHit.offset)) {
        hit.isStopLine = true;
        hit.stopLineState = sl.state;
        minHit = hit;
      }
    }

    return minHit;
  }

  draw(ctx) {
    if (this.rays.length === 0) return;

    ctx.save();
    ctx.lineCap = 'round';

    for (let i = 0; i < this.rayCount; i++) {
      const ray = this.rays[i];
      const hit = this.readings[i];
      const endPoint = hit || ray.end;

      ctx.beginPath();
      ctx.lineWidth = 1.5;
      if (hit && hit.isStopLine) {
        ctx.strokeStyle =
          hit.stopLineState === 'YELLOW'
            ? 'rgba(251, 191, 36, 0.9)'
            : 'rgba(255, 42, 85, 0.9)';
      } else {
        ctx.strokeStyle = hit
          ? 'rgba(56, 189, 248, 0.85)'
          : 'rgba(56, 189, 248, 0.32)';
      }
      ctx.moveTo(ray.start.x, ray.start.y);
      ctx.lineTo(endPoint.x, endPoint.y);
      ctx.stroke();

      if (hit) {
        ctx.beginPath();
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.32)';
        ctx.moveTo(ray.end.x, ray.end.y);
        ctx.lineTo(endPoint.x, endPoint.y);
        ctx.stroke();

        // Bright red hit-dot on active Red stop-lines (amber on late Yellow, rose on walls/NPCs)
        ctx.beginPath();
        if (hit.isStopLine) {
          ctx.fillStyle = hit.stopLineState === 'YELLOW' ? '#fbbf24' : '#ff2a55';
          ctx.arc(endPoint.x, endPoint.y, 3.6, 0, Math.PI * 2);
        } else {
          ctx.fillStyle = '#fb7185';
          ctx.arc(endPoint.x, endPoint.y, 2.8, 0, Math.PI * 2);
        }
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
