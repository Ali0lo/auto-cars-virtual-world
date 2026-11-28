import { Sensor } from './sensor.js';
import { NeuralNetwork } from './network.js';
import {
  lerp,
  clamp,
  normalizeAngle,
  getPolyBounds,
  boundsOverlap,
  polySegmentIntersect,
  polysIntersect
} from './utils.js';

// Stagnation parameters at 60Hz (1m = 10px):
// Require >= 2.0m (20px) progress increase over 2.5s (150 ticks), and non-zero speed
const STAGNATION_WINDOW_TICKS = 150;
const MIN_WINDOW_PROGRESS_PX = 20;
const LOW_SPEED_THRESHOLD = 0.3;
const MAX_LOW_SPEED_TICKS = 45;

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
 * 2D Vehicle with continuous speed/steering physics, polygon hitbox collision,
 * 9-ray wide-angle sensors + speed input, stagnation detection, and shaped fitness.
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
    this.maxSteerRate = 0.048;

    // Continuous resolved control signals:
    // AI mode: throttle in [0.15, 1.0] (target speed fraction, no reverse), steer in [-1, 1]
    // Manual mode: throttle in [-1, 1] (with full reverse), steer in [-1, 1]
    this.throttle = controlType === 'AI' ? 0.55 : 0;
    this.steer = 0;
    this.isElite = false;

    this.damaged = false;
    this.controlType = controlType;
    this.useBrain = controlType === 'AI';

    // Track progression, lap counter & fitness shaping accumulators
    this.distance = 0;
    this.bestDistance = 0;
    this.laps = 0;
    this.bestLaps = 0;
    this.completedNewLap = false;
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

  update(world) {
    if (this.damaged) return;

    // Resolve manual keyboard controls into [-1, 1] throttle (with full reverse) & steer
    if (!this.useBrain) {
      this.throttle = (this.controls.forward ? 1 : 0) - (this.controls.reverse ? 1 : 0);
      this.steer = (this.controls.right ? 1 : 0) - (this.controls.left ? 1 : 0);
    }

    this.#move();
    this.polygon = this.#createPolygon();
    this.bounds = getPolyBounds(this.polygon);
    this.damaged = this.#assessDamage(world.borders, world.obstacles);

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
      const ringIdx = this.ticksAlive % STAGNATION_WINDOW_TICKS;
      const prevWindowBest = this._progressRing[ringIdx];
      this._progressRing[ringIdx] = this.bestDistance;
      this.ticksAlive += 1;

      this.forwardSpeedSum += Math.max(0, this.speed);
      this.centerQualitySum += 1 - normOffset * normOffset;
      if (normOffset > 0.72) {
        this.wallHugTicks += 1;
      }

      // Stagnation auto-kill in AI mode:
      // 1) Must gain >= 2.0m (20px) every 2.5s (150 ticks)
      // 2) Speed must not remain near 0
      if (this.useBrain) {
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

    this.fitness = this.#computeFitness();

    // Update sensors & feed [9 sensor rays + normalized speed] into neural network
    if (this.sensor && !this.damaged) {
      this.sensor.update(world.borders, world.obstacles);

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
        // Map tanh output [-1, 1] -> [0.15, 1.0]: continuous forward speed control
        // from slow cornering (15% maxSpeed) to full straightaway throttle (100%), no reverse
        const tNorm = clamp((outputs[0] + 1) * 0.5, 0, 1);
        this.throttle = lerp(0.15, 1.0, tNorm);
        // Continuous steering: -1 = full left, +1 = full right
        this.steer = clamp(outputs[1], -1, 1);
      }
    }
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

    // Keep tie-breakers compact so meaningful forward track progress always dominates
    const speedBonus = avgSpeedRatio * 14 * gate;
    const centerBonus = (avgCenterQuality * 22 - wallHugRatio * 28) * gate;
    const alignmentBonus = this.bestHeadingAlignment * 12 * gate;

    return Math.max(
      0,
      this.bestDistance + speedBonus + centerBonus + alignmentBonus
    );
  }

  #move() {
    if (this.useBrain) {
      // Continuous forward target-speed regulation in [0.15 * maxSpeed, 1.0 * maxSpeed]
      const targetSpeed = clamp(this.throttle, 0.15, 1.0) * this.maxSpeed;
      if (this.speed < targetSpeed) {
        this.speed = Math.min(
          targetSpeed,
          this.speed + this.acceleration * Math.max(0.4, this.throttle)
        );
      } else if (this.speed > targetSpeed) {
        this.speed = Math.max(targetSpeed, this.speed - this.brakePower * 0.85);
      }
    } else {
      // Manual Drive Mode: full throttle, braking, coasting friction, and reverse gear
      if (this.throttle > 0.02) {
        if (this.speed < 0) {
          this.speed += this.brakePower * this.throttle;
        } else {
          this.speed += this.acceleration * this.throttle;
        }
      } else if (this.throttle < -0.02) {
        const revIntensity = -this.throttle;
        if (this.speed > 0.05) {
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

    // Continuous speed-dependent steering
    if (this.speed !== 0 && Math.abs(this.steer) > 1e-3) {
      const flip = this.speed > 0 ? 1 : -1;
      const absSpeed = Math.abs(this.speed);
      const lowSpeedFactor = Math.min(1, absSpeed / 1.1);
      const highSpeedDamping = 1 - 0.15 * (absSpeed / this.maxSpeed);
      const steerRate = this.maxSteerRate * lowSpeedFactor * highSpeedDamping * flip;

      // steer < 0 turns left (+angle), steer > 0 turns right (-angle)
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

  #assessDamage(trackBorders, obstacles) {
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

    return false;
  }

  draw(ctx, { isLeader = false, showSensors = false } = {}) {
    if (isLeader && showSensors && this.sensor && !this.damaged) {
      this.sensor.draw(ctx);
    }

    ctx.save();
    ctx.globalAlpha = isLeader ? 1.0 : this.damaged ? 0.13 : this.isElite ? 0.36 : 0.22;

    ctx.translate(this.x, this.y);
    ctx.rotate(-this.angle);

    const w = this.width;
    const h = this.height;
    const hw = w / 2;
    const hh = h / 2;

    if (isLeader) {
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
      ctx.fillStyle = isLeader ? '#64748b' : '#475569';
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

    if (isLeader && !this.damaged) {
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#e0f2fe';
      ctx.stroke();
    }

    ctx.fillStyle = this.damaged ? 'rgba(15, 23, 42, 0.45)' : 'rgba(15, 23, 42, 0.72)';
    ctx.beginPath();
    ctx.roundRect(-hw + 3.5, -hh + 8, w - 7, 13, 2.5);
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(-hw + 4.5, hh - 12, w - 9, 6, 2);
    ctx.fill();

    if (isLeader && !this.damaged) {
      ctx.fillStyle = '#fef08a';
      ctx.fillRect(-hw + 3, -hh + 0.8, 5, 2.2);
      ctx.fillRect(hw - 8, -hh + 0.8, 5, 2.2);
    }

    ctx.restore();
  }

  dispose() {
    this.controls.dispose();
  }
}
