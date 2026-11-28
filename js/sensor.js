import { lerp, getIntersection, boundsOverlap } from './utils.js';

/**
 * Wide-angle 9-ray distance sensor (165 deg spread, 280px range).
 * Detects upcoming corners early, plus lateral clearance to track borders and obstacles.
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

  update(trackBorders, obstacles) {
    this.#castRays();
    this.readings.length = this.rayCount;

    for (let i = 0; i < this.rayCount; i++) {
      const reading = this.#getReading(this.rays[i], trackBorders, obstacles);
      this.readings[i] = reading;
      // Normalized [0, 1]: 0 = clear to max range, approaching 1 as wall/obstacle nears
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

  #getReading(ray, trackBorders, obstacles) {
    let minHit = null;
    const { start, end, bounds } = ray;

    // Check track border segments (with AABB fast-reject)
    for (let i = 0; i < trackBorders.length; i++) {
      const seg = trackBorders[i];
      if (!boundsOverlap(bounds, seg.bounds)) continue;

      const hit = getIntersection(start, end, seg.p1, seg.p2);
      if (hit && (!minHit || hit.offset < minHit.offset)) {
        minHit = hit;
      }
    }

    // Check static rectangular obstacles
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

      // Active visible ray segment
      ctx.beginPath();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = hit ? 'rgba(56, 189, 248, 0.85)' : 'rgba(56, 189, 248, 0.32)';
      ctx.moveTo(ray.start.x, ray.start.y);
      ctx.lineTo(endPoint.x, endPoint.y);
      ctx.stroke();

      // Occluded ray tail beyond intersection
      if (hit) {
        ctx.beginPath();
        ctx.lineWidth = 1.1;
        ctx.strokeStyle = 'rgba(244, 63, 94, 0.32)';
        ctx.moveTo(ray.end.x, ray.end.y);
        ctx.lineTo(endPoint.x, endPoint.y);
        ctx.stroke();

        // Contact indicator dot
        ctx.beginPath();
        ctx.fillStyle = '#fb7185';
        ctx.arc(endPoint.x, endPoint.y, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  }
}
