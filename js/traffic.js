import {
  lerp,
  mulberry32,
  createHeadlightBeamSprite,
  createRadialGlowSprite
} from './utils.js';

const SAFE_AHEAD_PX = 300;
const SAFE_BEHIND_PX = 180;
const MIN_SAME_LANE_GAP_PX = 125;

const TRACK_LANE_FACTORS = [-0.45, 0.45, 0];
const CITY_LANE_FACTORS = [-0.28, 0.28];

// Pre-baked Night Mode sprites shared across all NPC traffic cars (zero shadowBlur)
const NPC_BEAM_SPRITE = createHeadlightBeamSprite({
  width: 78,
  length: 96,
  beamSpacing: 14,
  nearColor: 'rgba(254, 243, 199, 0.32)',
  midColor: 'rgba(254, 240, 138, 0.11)',
  farColor: 'rgba(254, 240, 138, 0)'
});

const NPC_TAIL_GLOW_SPRITE = createRadialGlowSprite(36, [
  [0, 'rgba(255, 42, 85, 0.56)'],
  [0.45, 'rgba(244, 63, 94, 0.2)'],
  [1, 'rgba(244, 63, 94, 0)']
]);

/**
 * Autonomous NPC traffic vehicle following a closed-loop spline.
 * Pre-allocates polygon, edge segments, and AABB bounds in-place for zero GC at 5x speed.
 */
export class TrafficCar {
  constructor({
    id,
    initialOffset,
    laneOffset,
    baseSpeed,
    customLoop = null,
    isAmbientLoop = false,
    width = 25,
    height = 44
  }) {
    this.id = id;
    this.width = width;
    this.height = height;

    this.initialOffset = initialOffset;
    this.unwrappedProgress = initialOffset;
    this.laneOffset = laneOffset;
    this.baseSpeed = baseSpeed;
    this.speed = baseSpeed;
    this.isBraking = false;

    this.customLoop = customLoop;
    this.isAmbientLoop = isAmbientLoop;

    this.x = 0;
    this.y = 0;
    this.angle = 0;

    this.polygon = [
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      { x: 0, y: 0 }
    ];
    this.segments = [
      { p1: this.polygon[0], p2: this.polygon[1] },
      { p1: this.polygon[1], p2: this.polygon[2] },
      { p1: this.polygon[2], p2: this.polygon[3] },
      { p1: this.polygon[3], p2: this.polygon[0] }
    ];
    this.bounds = { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }

  syncToWorld(world) {
    const pose = this.customLoop
      ? this.customLoop.sample(this.unwrappedProgress)
      : world.sampleAtArc(world.startArcPos + this.unwrappedProgress, this.laneOffset);
    this.x = pose.x;
    this.y = pose.y;
    this.angle = pose.angle;
    this.#updateHitboxInPlace();
  }

  #updateHitboxInPlace() {
    const rad = Math.hypot(this.width, this.height) / 2;
    const alpha = Math.atan2(this.width, this.height);

    const a0 = this.angle - alpha;
    const a1 = this.angle + alpha;
    const a2 = Math.PI + this.angle - alpha;
    const a3 = this.angle + alpha + Math.PI;

    const p0 = this.polygon[0];
    const p1 = this.polygon[1];
    const p2 = this.polygon[2];
    const p3 = this.polygon[3];

    p0.x = this.x - Math.sin(a0) * rad;
    p0.y = this.y - Math.cos(a0) * rad;
    p1.x = this.x - Math.sin(a1) * rad;
    p1.y = this.y - Math.cos(a1) * rad;
    p2.x = this.x - Math.sin(a2) * rad;
    p2.y = this.y - Math.cos(a2) * rad;
    p3.x = this.x - Math.sin(a3) * rad;
    p3.y = this.y - Math.cos(a3) * rad;

    let minX = p0.x;
    let maxX = p0.x;
    let minY = p0.y;
    let maxY = p0.y;

    for (let i = 1; i < 4; i++) {
      const p = this.polygon[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    this.bounds.minX = minX;
    this.bounds.maxX = maxX;
    this.bounds.minY = minY;
    this.bounds.maxY = maxY;
  }

  draw(ctx, { isNight = false } = {}) {
    ctx.save();
    ctx.globalAlpha = 0.96;
    ctx.translate(this.x, this.y);
    ctx.rotate(-this.angle);

    const w = this.width;
    const h = this.height;
    const hw = w / 2;
    const hh = h / 2;

    // 1. Forward headlight cones (additive warm halogen sprite in Night Mode)
    if (isNight) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      if (NPC_BEAM_SPRITE) {
        ctx.drawImage(NPC_BEAM_SPRITE, -39, -hh - 94, 78, 96);
      } else {
        ctx.fillStyle = 'rgba(254, 243, 199, 0.18)';
        ctx.beginPath();
        ctx.moveTo(-hw + 2, -hh);
        ctx.lineTo(-hw - 16, -hh - 86);
        ctx.lineTo(hw + 16, -hh - 86);
        ctx.lineTo(hw - 2, -hh);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    } else {
      ctx.fillStyle = 'rgba(248, 250, 252, 0.06)';
      ctx.beginPath();
      ctx.moveTo(-hw + 2, -hh);
      ctx.lineTo(-hw - 7, -hh - 36);
      ctx.lineTo(hw + 7, -hh - 36);
      ctx.lineTo(hw - 2, -hh);
      ctx.closePath();
      ctx.fill();
    }

    // 2. Ground drop shadow
    ctx.fillStyle = isNight ? 'rgba(2, 4, 10, 0.62)' : 'rgba(3, 7, 15, 0.45)';
    ctx.beginPath();
    ctx.roundRect(-hw + 2.5, -hh + 3.5, w, h, 4.5);
    ctx.fill();

    // 3. Wheel ticks
    ctx.fillStyle = '#090d16';
    ctx.fillRect(-hw - 1.1, -hh + 6, 2.6, 8);
    ctx.fillRect(hw - 1.5, -hh + 6, 2.6, 8);
    ctx.fillRect(-hw - 1.1, hh - 14, 2.6, 8);
    ctx.fillRect(hw - 1.5, hh - 14, 2.6, 8);

    // 4. Muted steel-slate chassis
    ctx.beginPath();
    ctx.roundRect(-hw, -hh, w, h, 4.5);
    ctx.fillStyle = isNight ? '#283548' : '#334155';
    ctx.fill();
    ctx.lineWidth = 1.3;
    ctx.strokeStyle = isNight ? '#64748b' : '#64748b';
    ctx.stroke();

    // 5. Tinted windshield & rear cabin
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(-hw + 3.5, -hh + 7.5, w - 7, 12, 2.5);
    ctx.fill();
    ctx.beginPath();
    ctx.roundRect(-hw + 4.2, hh - 11.5, w - 8.4, 5.5, 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(226, 232, 240, 0.14)';
    ctx.fillRect(-hw + 5, -hh + 9, w - 10, 2);

    // 6. Headlights
    ctx.fillStyle = isNight ? '#fef9c3' : '#f8fafc';
    ctx.fillRect(-hw + 2.8, -hh + 0.8, 4.8, 2.1);
    ctx.fillRect(hw - 7.6, -hh + 0.8, 4.8, 2.1);

    // 7. Taillights & Night/Brake crimson glow
    ctx.fillStyle = this.isBraking || isNight ? '#ff2a55' : '#e11d48';
    ctx.fillRect(-hw + 2.6, hh - 2.8, 5.4, 2.2);
    ctx.fillRect(hw - 8.0, hh - 2.8, 5.4, 2.2);

    if ((this.isBraking || isNight) && NPC_TAIL_GLOW_SPRITE) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = this.isBraking ? 0.92 : 0.55;
      const r = this.isBraking ? 13 : 9.5;
      ctx.drawImage(NPC_TAIL_GLOW_SPRITE, -hw + 5.2 - r, hh - r, r * 2, r * 2);
      ctx.drawImage(NPC_TAIL_GLOW_SPRITE, hw - 5.2 - r, hh - r, r * 2, r * 2);
      ctx.restore();
    } else if (this.isBraking) {
      ctx.fillStyle = 'rgba(255, 42, 85, 0.28)';
      ctx.beginPath();
      ctx.arc(-hw + 5.2, hh + 1, 5, 0, Math.PI * 2);
      ctx.arc(hw - 5.2, hh + 1, 5, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}

/**
 * Spawns, updates, and renders moving NPC traffic cars along the active track or city spline.
 */
export class TrafficManager {
  constructor(aiMaxSpeed = 4.4) {
    this.aiMaxSpeed = aiMaxSpeed;
    this.enabled = true;
    this.count = 6;
    this.cars = [];
  }

  get activeCars() {
    return this.enabled ? this.cars : [];
  }

  reset(world) {
    this.cars = [];
    if (!this.enabled || this.count <= 0 || world.totalTrackLength <= 0) {
      return;
    }

    const totalLen = world.totalTrackLength;
    const usableSpan = Math.max(400, totalLen - SAFE_AHEAD_PX - SAFE_BEHIND_PX);
    const halfWidth = world.trackWidth * 0.5;
    const laneFactors = world.isCity ? CITY_LANE_FACTORS : TRACK_LANE_FACTORS;

    const seedBase = (world.trackSeed || 1337) + this.count * 131;
    const rng = mulberry32(seedBase);
    const lanePhase = Math.floor(rng() * laneFactors.length);

    for (let i = 0; i < this.count; i++) {
      const slotFrac = world.isCity ? i / this.count : (i + 0.5) / this.count;
      const baseSlot = slotFrac * usableSpan;
      const maxJitter = Math.min(45, (usableSpan / this.count) * 0.14);
      const jitter = (rng() * 2 - 1) * maxJitter;
      const initialOffset = Math.max(SAFE_AHEAD_PX, SAFE_AHEAD_PX + baseSlot + jitter);

      const laneIdx = (i + lanePhase) % laneFactors.length;
      const laneOffset = laneFactors[laneIdx] * halfWidth;

      const minFrac = world.isCity ? 0.3 : 0.35;
      const maxFrac = world.isCity ? 0.45 : 0.54;
      const speedFraction = lerp(minFrac, maxFrac, rng());
      const baseSpeed = this.aiMaxSpeed * speedFraction;

      const npc = new TrafficCar({
        id: i,
        initialOffset,
        laneOffset,
        baseSpeed
      });
      npc.syncToWorld(world);
      this.cars.push(npc);
    }
  }

  update(world) {
    if (!this.enabled || this.cars.length === 0) return;

    const n = this.cars.length;
    const trackLen = world.totalTrackLength;
    const safeQueueGap = 64; // 44px chassis + 20px safe bumper clearance when queued

    for (let i = 0; i < n; i++) {
      const npc = this.cars[i];
      let desiredSpeed = npc.baseSpeed;
      let stoppedForSignalOrQueue = false;

      // 1. Obey Red & Yellow intersection signals before the crosswalk stop-line
      const distToSignal = world.getUpcomingStopDistance(npc.x, npc.y, npc.angle, 155);
      if (distToSignal !== null) {
        const stopBuffer = 28; // Front bumper (22px) halts cleanly 6px upstream of stop-line
        const rem = Math.max(0, distToSignal - stopBuffer);
        if (rem <= 1.2) {
          desiredSpeed = 0;
          stoppedForSignalOrQueue = true;
        } else {
          const approachSpd = Math.min(npc.baseSpeed, rem * 0.05);
          if (approachSpd < desiredSpeed) {
            desiredSpeed = approachSpd;
            stoppedForSignalOrQueue = true;
          }
        }
      }

      // 2. Maintain safe following distance & queue cleanly behind stopped/slower NPCs ahead
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const other = this.cars[j];
        let gap = (other.unwrappedProgress - npc.unwrappedProgress) % trackLen;
        if (gap < 0) gap += trackLen;

        if (gap > 0 && gap < 150) {
          const sameLane = Math.abs(npc.laneOffset - other.laneOffset) < 14;
          if (sameLane) {
            const clearGap = Math.max(0, gap - safeQueueGap);
            const queueSpd =
              clearGap <= 1.5 ? 0 : other.speed + clearGap * 0.045;
            if (queueSpd < desiredSpeed) {
              desiredSpeed = queueSpd;
              if (other.speed < npc.baseSpeed * 0.85 || clearGap < 25) {
                stoppedForSignalOrQueue = true;
              }
            }
          } else if (gap < 80 && other.speed > 0.4 && desiredSpeed > other.speed) {
            // Only pace adjacent-lane cruising traffic (never block overtaking a stopped lane)
            desiredSpeed = other.speed;
          }
        }
      }

      // Smooth longitudinal acceleration & deceleration
      let nextSpeed = npc.speed;
      if (nextSpeed > desiredSpeed) {
        nextSpeed = Math.max(desiredSpeed, nextSpeed - 0.16);
      } else if (nextSpeed < desiredSpeed) {
        nextSpeed = Math.min(desiredSpeed, nextSpeed + 0.1);
      }

      npc.isBraking =
        nextSpeed < npc.speed - 0.015 ||
        (stoppedForSignalOrQueue && nextSpeed < 0.12);
      npc.speed = nextSpeed;
      npc.unwrappedProgress += nextSpeed;
      npc.syncToWorld(world);
    }
  }

  draw(ctx, { isNight = false } = {}) {
    if (!this.enabled || this.cars.length === 0) return;
    for (let i = 0; i < this.cars.length; i++) {
      this.cars[i].draw(ctx, { isNight });
    }
  }
}
