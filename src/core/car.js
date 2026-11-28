import { Sensor } from '../ai/sensor.js';
import { NeuralNetwork } from '../ai/network.js';
import {
  lerp,
  clamp,
  normalizeAngle,
  getPolyBounds,
  boundsOverlap,
  polySegmentIntersect,
  polysIntersect,
  createHeadlightBeamSprite,
  createRadialGlowSprite
} from './utils.js';

// Pre-baked Night Mode glow sprites shared across Leading/Manual cars (zero shadowBlur)
const LEADER_BEAM_SPRITE = createHeadlightBeamSprite({
  width: 96,
  length: 132,
  beamSpacing: 15,
  nearColor: 'rgba(240, 249, 255, 0.44)',
  midColor: 'rgba(186, 230, 253, 0.16)',
  farColor: 'rgba(56, 189, 248, 0)'
});

const TAIL_GLOW_SPRITE = createRadialGlowSprite(40, [
  [0, 'rgba(255, 42, 85, 0.58)'],
  [0.45, 'rgba(244, 63, 94, 0.22)'],
  [1, 'rgba(244, 63, 94, 0)']
]);

// Stagnation parameters at 60Hz (1m = 10px):
// Require >= 2.0m (20px) progress increase over 2.5s (150 ticks), and non-zero speed
const STAGNATION_WINDOW_TICKS = 150;
const MIN_WINDOW_PROGRESS_PX = 20;
const LOW_SPEED_THRESHOLD = 0.3;
const MAX_LOW_SPEED_TICKS = 45;

// Clean overtake detection & fitness bonus (+32m = 320px equivalent per clean pass)
const OVERTAKE_CLEARANCE_PX = 52;
const OVERTAKE_FITNESS_BONUS = 320;
const RED_LIGHT_VIOLATION_PENALTY = 180;

export const BRAIN_TOPOLOGY = [10, 8, 2]; // 9 sensor rays + 1 speed -> 8 hidden -> [throttle, steer]

/**
 * Keyboard input handler for Manual Drive Mode (WASD / Arrow keys).
 */
class Controls {
  constructor(mode) {
    this.forward = false;
    this.left = false;
    this.right = false;
    this.reverse = false;

    if (mode === 'MANUAL') {
      this.#bindKeys();
    }
  }

  #bindKeys() {
    this._onKeyDown = (e) => {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) {
        return;
      }
      switch (e.code) {
        case 'ArrowUp':
        case 'KeyW':
          this.forward = true;
          e.preventDefault();
          break;
        case 'ArrowLeft':
        case 'KeyA':
          this.left = true;
          e.preventDefault();
          break;
        case 'ArrowRight':
        case 'KeyD':
          this.right = true;
          e.preventDefault();
          break;
        case 'ArrowDown':
        case 'KeyS':
          this.reverse = true;
          e.preventDefault();
          break;
      }
    };

    this._onKeyUp = (e) => {
      switch (e.code) {
        case 'ArrowUp':
        case 'KeyW':
          this.forward = false;
          break;
        case 'ArrowLeft':
        case 'KeyA':
          this.left = false;
          break;
        case 'ArrowRight':
        case 'KeyD':
          this.right = false;
          break;
        case 'ArrowDown':
        case 'KeyS':
          this.reverse = false;
          break;
      }
    };

    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
  }

  dispose() {
    if (this._onKeyDown) {
      window.removeEventListener('keydown', this._onKeyDown);
      window.removeEventListener('keyup', this._onKeyUp);
    }
  }
}

/**
 * 2D Vehicle with continuous speed/steering physics, polygon hitbox collision
 * (borders, obstacles & NPC traffic), 9-ray wide-angle sensors, overtake tracking, and shaped fitness.
 */
export class Car {
  constructor(x, y, width = 26, height = 46, controlType = 'AI', angle = 0) {
    this.x = x;
    this.y = y;
    this.width = width;
    this.height = height;
    this.angle = angle;

    // Physics parameters
    this.speed = 0;
    this.acceleration = 0.24;
    this.brakePower = 0.34;
    this.maxSpeed = 4.4;
    this.maxReverseSpeed = -1.8;
    this.friction = 0.055;
    this.maxSteerRate = 0.056;

    // Continuous resolved control signals
    this.throttle = controlType === 'AI' ? 0.45 : 0;
    this.steer = 0;
    this.isBraking = false;
    this.isElite = false;
    this.isRival = false;
    this.isPlayerRacer = false;
    this.respawnTicks = 0;
    this.ghostTicks = 0;

    this.damaged = false;
    this.ranRedLight = false;
    this.manualRedLightAlert = false;
    this.controlType = controlType;
    this.useBrain = controlType === 'AI';

    // Track progression, lap counter, overtakes & fitness shaping accumulators
    this.distance = 0;
    this.bestDistance = 0;
    this.laps = 0;
    this.bestLaps = 0;
    this.completedNewLap = false;
    this.overtakes = 0;
    this._npcPasses = new Int16Array(16);
    this.fitness = 0;
    this._lastArcPos = null;

    this.ticksAlive = 0;
    this.forwardSpeedSum = 0;
    this.centerQualitySum = 0;
    this.wallHugTicks = 0;
    this.bestHeadingAlignment = 1;

    // Sliding window ring buffer for 2.5s stagnation detection
    this._progressRing = new Float32Array(STAGNATION_WINDOW_TICKS);
    this._lowSpeedTicks = 0;

    // 9 rays, 280px range, 165 deg spread
    this.sensor = new Sensor(this, 9, 280, (Math.PI * 165) / 180);
    this._nnInputs = new Array(this.sensor.rayCount + 1).fill(0);

    if (this.useBrain) {
      this.brain = new NeuralNetwork(BRAIN_TOPOLOGY);
    }

    this.controls = new Controls(controlType);
    this.polygon = this.#createPolygon();
    this.bounds = getPolyBounds(this.polygon);
  }

  update(world, trafficCars = []) {
    if (this.damaged) return;
    if (this.ghostTicks > 0) this.ghostTicks -= 1;
    this.manualRedLightAlert = false;

    const prevX = this.x;
    const prevY = this.y;

    // Resolve manual keyboard controls into [-1, 1] throttle (with full reverse) & steer
    if (!this.useBrain) {
      this.throttle = (this.controls.forward ? 1 : 0) - (this.controls.reverse ? 1 : 0);
      this.steer = (this.controls.right ? 1 : 0) - (this.controls.left ? 1 : 0);
    }

    this.#move();
    this.polygon = this.#createPolygon();
    this.bounds = getPolyBounds(this.polygon);
    const collidableTraffic = this.ghostTicks > 0 ? [] : trafficCars;
    this.damaged = this.#assessDamage(world.borders, world.obstacles, collidableTraffic);

    // Check active red-light stop-line crossing
    if (!this.damaged && world.checkRedLightViolation(prevX, prevY, this.x, this.y, this.angle)) {
      if (this.useBrain) {
        this.damaged = true;
        this.ranRedLight = true;
      } else {
        this.manualRedLightAlert = true;
      }
    }

    // Update progression, lap counter & lateral centering along the track centerline
    const { progress, centerOffset, trackAngle, completedNewLap } =
      world.updateCarMetrics(this);
    this.distance = progress;
    this.completedNewLap = completedNewLap;

    const halfWidth = world.trackWidth * 0.5;
    const normOffset = clamp(centerOffset / halfWidth, 0, 1);

    if (progress > this.bestDistance) {
      this.bestDistance = progress;
      const headingDiff = normalizeAngle(this.angle - trackAngle);
      this.bestHeadingAlignment = Math.cos(headingDiff);
    }

    if (!this.damaged) {
      // Track clean overtakes against active NPC traffic (once per relative lap)
      if (trafficCars.length > 0 && world.totalTrackLength > 0) {
        this.#updateOvertakes(trafficCars, world.totalTrackLength);
      }

      // Pause 2.5s stagnation & low-speed auto-kill while lawfully waiting at a red light
      const waitingAtRed = this.useBrain && world.isWaitingAtRedLight(this);

      if (waitingAtRed) {
        this._lowSpeedTicks = 0;
      } else {
        const ringIdx = this.ticksAlive % STAGNATION_WINDOW_TICKS;
        const prevWindowBest = this._progressRing[ringIdx];
        this._progressRing[ringIdx] = this.bestDistance;
        this.ticksAlive += 1;

        this.forwardSpeedSum += Math.max(0, this.speed);
        this.centerQualitySum += 1 - normOffset * normOffset;
        if (normOffset > 0.72) {
          this.wallHugTicks += 1;
        }

        if (this.useBrain && !this.isRival) {
          if (this.speed < LOW_SPEED_THRESHOLD) {
            this._lowSpeedTicks += 1;
            if (this._lowSpeedTicks >= MAX_LOW_SPEED_TICKS) {
              this.damaged = true;
            }
          } else {
            this._lowSpeedTicks = 0;
          }

          if (
            !this.damaged &&
            this.ticksAlive >= STAGNATION_WINDOW_TICKS &&
            this.bestDistance - prevWindowBest < MIN_WINDOW_PROGRESS_PX
          ) {
            this.damaged = true;
          }
        }
      }
    }

    this.fitness = this.#computeFitness();

    // Update sensors (including directional red stop-lines) & feed into neural network
    if (this.sensor && !this.damaged) {
      const stopLines = world.getActiveStopLines();
      this.sensor.update(world.borders, world.obstacles, trafficCars, stopLines);

      if (this.useBrain) {
        for (let i = 0; i < this.sensor.rayCount; i++) {
          this._nnInputs[i] = this.sensor.values[i];
        }
        this._nnInputs[this.sensor.rayCount] = clamp(
          this.speed / this.maxSpeed,
          0,
          1
        );

        const outputs = NeuralNetwork.feedForward(this._nnInputs, this.brain);
        // Store raw tanh throttle [-1, 1]: values < -0.2 brake cleanly to 0 speed (no reverse),
        // values >= -0.2 regulate continuous forward target speed up to 100% maxSpeed.
        this.throttle = clamp(outputs[0], -1, 1);
        this.steer = clamp(outputs[1], -1, 1);
      }
    }
  }

  /**
   * Compares unwrapped arc-length progress against each NPC's unwrapped progress.
   * Counts a clean overtake once the car clears an NPC by `OVERTAKE_CLEARANCE_PX` (1+ car length)
   * without colliding, supporting multi-lap re-overtaking without double-counting.
   */
  #updateOvertakes(trafficCars, trackLength) {
    if (trafficCars.length > this._npcPasses.length) {
      const next = new Int16Array(trafficCars.length + 8);
      next.set(this._npcPasses);
      this._npcPasses = next;
    }

    let totalPasses = 0;
    for (let i = 0; i < trafficCars.length; i++) {
      const npc = trafficCars[i];
      const relLead = this.distance - npc.unwrappedProgress;

      if (relLead >= OVERTAKE_CLEARANCE_PX) {
        const lapPasses =
          Math.floor((relLead - OVERTAKE_CLEARANCE_PX) / trackLength) + 1;
        if (lapPasses > this._npcPasses[i]) {
          this._npcPasses[i] = lapPasses;
        }
      }
      totalPasses += this._npcPasses[i];
    }

    this.overtakes = totalPasses;
  }

  #computeFitness() {
    if (this.bestDistance <= 5) {
      return this.bestDistance;
    }

    const gate = clamp(this.bestDistance / 140, 0, 1);
    const avgSpeedRatio =
      this.ticksAlive > 0 ? this.forwardSpeedSum / (this.ticksAlive * this.maxSpeed) : 0;
    const avgCenterQuality =
      this.ticksAlive > 0 ? this.centerQualitySum / this.ticksAlive : 0;
    const wallHugRatio =
      this.ticksAlive > 0 ? this.wallHugTicks / this.ticksAlive : 0;

    const speedBonus = avgSpeedRatio * 14 * gate;
    const centerBonus = (avgCenterQuality * 22 - wallHugRatio * 28) * gate;
    const alignmentBonus = this.bestHeadingAlignment * 12 * gate;
    const overtakeBonus = this.overtakes * OVERTAKE_FITNESS_BONUS;
    const redLightPenalty = this.ranRedLight ? RED_LIGHT_VIOLATION_PENALTY : 0;

    return Math.max(
      0,
      this.bestDistance +
        overtakeBonus +
        speedBonus +
        centerBonus +
        alignmentBonus -
        redLightPenalty
    );
  }

  #move() {
    this.isBraking = false;

    if (this.useBrain) {
      if (this.throttle < -0.2) {
        // Active full-stop braking down to 0 speed (no reverse gear in AI mode)
        const brakeIntensity = clamp((-this.throttle - 0.2) / 0.8, 0.3, 1.0);
        this.isBraking = this.speed > 0.02 || this.throttle < -0.35;
        this.speed = Math.max(0, this.speed - this.brakePower * brakeIntensity);
      } else {
        // Continuous forward speed control from [-0.2, 1.0] -> [0.18, 1.0] * maxSpeed
        const tNorm = clamp((this.throttle + 0.2) / 1.2, 0, 1);
        const targetSpeed = lerp(0.18, 1.0, tNorm) * this.maxSpeed;

        if (this.speed < targetSpeed) {
          this.speed = Math.min(
            targetSpeed,
            this.speed + this.acceleration * Math.max(0.42, tNorm)
          );
        } else if (this.speed > targetSpeed) {
          this.isBraking = this.speed - targetSpeed > 0.08;
          this.speed = Math.max(targetSpeed, this.speed - this.brakePower * 0.85);
        }
      }
    } else {
      if (this.throttle > 0.02) {
        if (this.speed < 0) {
          this.isBraking = true;
          this.speed += this.brakePower * this.throttle;
        } else {
          this.speed += this.acceleration * this.throttle;
        }
      } else if (this.throttle < -0.02) {
        const revIntensity = -this.throttle;
        if (this.speed > 0.05) {
          this.isBraking = true;
          this.speed -= this.brakePower * revIntensity;
        } else {
          this.speed -= this.acceleration * 0.75 * revIntensity;
        }
      }

      this.speed = clamp(this.speed, this.maxReverseSpeed, this.maxSpeed);

      if (Math.abs(this.speed) < this.friction) {
        this.speed = 0;
      } else if (this.speed > 0) {
        this.speed -= this.friction;
      } else if (this.speed < 0) {
        this.speed += this.friction;
      }
    }

    if (this.speed !== 0 && Math.abs(this.steer) > 1e-3) {
      const flip = this.speed > 0 ? 1 : -1;
      const absSpeed = Math.abs(this.speed);
      const lowSpeedFactor = Math.min(1, absSpeed / 1.1);
      const highSpeedDamping = 1 - 0.15 * (absSpeed / this.maxSpeed);
      const steerRate = this.maxSteerRate * lowSpeedFactor * highSpeedDamping * flip;

      this.angle -= this.steer * steerRate;
    }

    this.x -= Math.sin(this.angle) * this.speed;
    this.y -= Math.cos(this.angle) * this.speed;
  }

  #createPolygon() {
    const rad = Math.hypot(this.width, this.height) / 2;
    const alpha = Math.atan2(this.width, this.height);

    const a1 = this.angle - alpha;
    const a2 = this.angle + alpha;
    const a3 = Math.PI + this.angle - alpha;
    const a4 = Math.PI + this.angle + alpha;

    return [
      { x: this.x - Math.sin(a1) * rad, y: this.y - Math.cos(a1) * rad },
      { x: this.x - Math.sin(a2) * rad, y: this.y - Math.cos(a2) * rad },
      { x: this.x - Math.sin(a3) * rad, y: this.y - Math.cos(a3) * rad },
      { x: this.x - Math.sin(a4) * rad, y: this.y - Math.cos(a4) * rad }
    ];
  }

  #assessDamage(trackBorders, obstacles, trafficCars) {
    for (let i = 0; i < trackBorders.length; i++) {
      const seg = trackBorders[i];
      if (!boundsOverlap(this.bounds, seg.bounds)) continue;
      if (polySegmentIntersect(this.polygon, seg.p1, seg.p2)) {
        return true;
      }
    }

    for (let i = 0; i < obstacles.length; i++) {
      const obs = obstacles[i];
      if (!boundsOverlap(this.bounds, obs.bounds)) continue;
      if (polysIntersect(this.polygon, obs.polygon)) {
        return true;
      }
    }

    for (let i = 0; i < trafficCars.length; i++) {
      const npc = trafficCars[i];
      if (!boundsOverlap(this.bounds, npc.bounds)) continue;
      if (polysIntersect(this.polygon, npc.polygon)) {
        return true;
      }
    }

    return false;
  }

  /**
   * Repositions a crashed racer cleanly onto `pose` after a respawn penalty while
   * preserving accumulated unwrapped progress and completed lap count.
   */
  respawnAtPose(pose, world, trafficCars = []) {
    this.x = pose.x;
    this.y = pose.y;
    this.angle = pose.angle;
    this.speed = 0;
    this.throttle = this.useBrain ? 0.45 : 0;
    this.steer = 0;
    this.isBraking = false;
    this.damaged = false;
    this.ranRedLight = false;
    this.respawnTicks = 0;
    this.ghostTicks = 65; // 1.1s traffic ghost shield on respawn
    this._lowSpeedTicks = 0;
    this.ticksAlive = 0;
    this._progressRing.fill(this.bestDistance);

    const proj = world.projectToTrack(this.x, this.y);
    this._lastArcPos = proj.arcPos;
    this.distance = Math.max(0, this._unwrappedProgress || 0);

    this.polygon = this.#createPolygon();
    this.bounds = getPolyBounds(this.polygon);
    if (this.sensor) {
      this.sensor.update(
        world.borders,
        world.obstacles,
        trafficCars,
        world.getActiveStopLines()
      );
    }
  }

  draw(ctx, { isLeader = false, isHero = false, showSensors = false, isNight = false } = {}) {
    const fullDetail = isLeader || isHero || this.isRival;
    if (fullDetail && showSensors && this.sensor && !this.damaged) {
      this.sensor.draw(ctx);
    }

    // Blinking visual indicator while awaiting 1.5s race respawn
    if (this.respawnTicks > 0 && Math.floor(this.respawnTicks / 5) % 2 === 1) {
      return;
    }

    ctx.save();
    if (fullDetail) {
      ctx.globalAlpha = this.damaged ? 0.45 : this.ghostTicks > 0 ? 0.68 : 1.0;
    } else {
      ctx.globalAlpha = this.damaged ? 0.13 : this.isElite ? 0.36 : 0.22;
    }

    ctx.translate(this.x, this.y);
    ctx.rotate(-this.angle);

    const w = this.width;
    const h = this.height;
    const hw = w / 2;
    const hh = h / 2;

    if (fullDetail && !this.damaged) {
      // Forward headlight cones: high-contrast additive beams at night, subtle cone by day
      if (isNight) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        if (LEADER_BEAM_SPRITE) {
          ctx.drawImage(LEADER_BEAM_SPRITE, -48, -hh - 130, 96, 132);
        } else {
          ctx.fillStyle = 'rgba(224, 242, 254, 0.24)';
          ctx.beginPath();
          ctx.moveTo(-hw + 2, -hh);
          ctx.lineTo(-hw - 22, -hh - 120);
          ctx.lineTo(hw + 22, -hh - 120);
          ctx.lineTo(hw - 2, -hh);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      } else {
        ctx.fillStyle = 'rgba(254, 249, 195, 0.08)';
        ctx.beginPath();
        ctx.moveTo(-hw + 2, -hh);
        ctx.lineTo(-hw - 10, -hh - 54);
        ctx.lineTo(hw + 10, -hh - 54);
        ctx.lineTo(hw - 2, -hh);
        ctx.closePath();
        ctx.fill();
      }

      // Subtle ground drop shadow
      ctx.fillStyle = isNight ? 'rgba(2, 4, 10, 0.65)' : 'rgba(2, 6, 15, 0.48)';
      ctx.beginPath();
      ctx.roundRect(-hw + 3, -hh + 4, w, h, 5);
      ctx.fill();
    }

    if (fullDetail) {
      ctx.fillStyle = '#090d16';
      const wheelW = 3.2;
      const wheelH = 9;
      ctx.fillRect(-hw - 1.4, -hh + 6, wheelW, wheelH);
      ctx.fillRect(hw - 1.8, -hh + 6, wheelW, wheelH);
      ctx.fillRect(-hw - 1.4, hh - 15, wheelW, wheelH);
      ctx.fillRect(hw - 1.8, hh - 15, wheelW, wheelH);
    }

    ctx.beginPath();
    ctx.roundRect(-hw, -hh, w, h, 5);
    if (this.damaged) {
      ctx.fillStyle = fullDetail ? '#64748b' : '#475569';
    } else if (this.isRival) {
      ctx.fillStyle = '#f59e0b';
    } else if (this.isPlayerRacer) {
      ctx.fillStyle = '#22d3ee';
    } else if (this.controlType === 'MANUAL') {
      ctx.fillStyle = '#34d399';
    } else if (isLeader) {
      ctx.fillStyle = '#38bdf8';
    } else if (this.isElite) {
      ctx.fillStyle = '#fbbf24';
    } else {
      ctx.fillStyle = '#94a3b8';
    }
    ctx.fill();

    if (fullDetail && !this.damaged) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = this.isRival ? '#fef3c7' : '#e0f2fe';
      ctx.stroke();
    }

    // Tinted windshield & cabin glass
    ctx.fillStyle = this.damaged ? 'rgba(15, 23, 42, 0.45)' : 'rgba(15, 23, 42, 0.78)';
    ctx.beginPath();
    ctx.roundRect(-hw + 3.5, -hh + 8, w - 7, 13, 2.5);
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(-hw + 4.5, hh - 12, w - 9, 6, 2);
    ctx.fill();

    if (fullDetail && !this.damaged) {
      ctx.fillStyle = 'rgba(224, 242, 254, 0.2)';
      ctx.fillRect(-hw + 5, -hh + 9.5, w - 10, 2.2);

      // Headlights
      ctx.fillStyle = isNight ? '#ffffff' : '#fef08a';
      ctx.fillRect(-hw + 3, -hh + 0.8, 5, 2.2);
      ctx.fillRect(hw - 8, -hh + 0.8, 5, 2.2);

      // Taillights & Night/Brake crimson glow
      ctx.fillStyle =
        this.isBraking || isNight ? '#ff2a55' : 'rgba(244, 63, 94, 0.65)';
      ctx.fillRect(-hw + 2.8, hh - 2.6, 5.4, 2.1);
      ctx.fillRect(hw - 8.2, hh - 2.6, 5.4, 2.1);

      if ((this.isBraking || isNight) && TAIL_GLOW_SPRITE) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.globalAlpha = this.isBraking ? 0.92 : 0.46;
        const r = this.isBraking ? 14 : 10;
        ctx.drawImage(TAIL_GLOW_SPRITE, -hw + 5.5 - r, hh - r, r * 2, r * 2);
        ctx.drawImage(TAIL_GLOW_SPRITE, hw - 5.5 - r, hh - r, r * 2, r * 2);
        ctx.restore();
      } else if (this.isBraking) {
        ctx.fillStyle = 'rgba(255, 42, 85, 0.34)';
        ctx.beginPath();
        ctx.arc(-hw + 5.5, hh + 1, 5.5, 0, Math.PI * 2);
        ctx.arc(hw - 5.5, hh + 1, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
    } else if (isNight && !this.damaged) {
      // Non-leading semi-transparent AI cars: subtle pinpoint lights ONLY (zero cones, zero washout)
      ctx.fillStyle = '#e0f2fe';
      ctx.fillRect(-hw + 3.2, -hh + 0.8, 3.6, 1.8);
      ctx.fillRect(hw - 6.8, -hh + 0.8, 3.6, 1.8);

      ctx.fillStyle = '#fb7185';
      ctx.fillRect(-hw + 3.2, hh - 2.4, 3.8, 1.8);
      ctx.fillRect(hw - 7.0, hh - 2.4, 3.8, 1.8);
    }

    ctx.restore();
  }

  dispose() {
    this.controls.dispose();
  }
}
