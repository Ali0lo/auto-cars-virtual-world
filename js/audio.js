import { lerp, clamp } from './utils.js';

/**
 * Zero-dependency procedural Web Audio synthesizer for AutoSim 2D.
 *
 * Synthesizes:
 * - Continuous dual-oscillator low-pass engine hum tracking vehicle speed (auto-ducked at 5x speed)
 * - Continuous resonant band-pass white-noise tire screech on high-speed hard cornering
 * - Crisp tonal race countdown beeps (3 - 2 - 1 - GO!)
 * - Ascending major arpeggio chimes on lap completion and race victory
 * - Low-pass impact thuds on collisions and dual-pulse warning buzzes on red-light violations
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.muted = true; // Respect autoplay etiquette by starting muted until toggled on
    this.unlocked = false;

    this.masterGain = null;
    this.engineGain = null;
    this.engineFilter = null;
    this.engineOscPrimary = null;
    this.engineOscSub = null;

    this.noiseBuffer = null;
    this.screechGain = null;
    this.screechFilter = null;
    this.screechSource = null;

    this._lastCrashAt = -Infinity;
    this._lastBuzzAt = -Infinity;
    this._lastChimeAt = -Infinity;
  }

  /**
   * Returns true if the current environment exposes the Web Audio API.
   */
  static isSupported() {
    return (
      typeof globalThis !== 'undefined' &&
      Boolean(globalThis.AudioContext || globalThis.webkitAudioContext)
    );
  }

  /**
   * Lazily initializes or resumes the AudioContext inside a user gesture (click / keydown).
   */
  unlock() {
    if (!AudioEngine.isSupported()) return false;

    if (!this.ctx) {
      const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
      this.ctx = new AudioCtx();
      this.#buildPersistentGraph();
    }

    if (this.ctx.state === 'suspended' && !this.muted) {
      this.ctx.resume().catch(() => {});
    }

    this.unlocked = true;
    return true;
  }

  /**
   * Toggles mute state, lazily unlocking/resuming Web Audio when unmuted.
   * Returns the new `muted` boolean.
   */
  toggleMute() {
    return this.setMuted(!this.muted);
  }

  /**
   * Explicitly sets `muted` (`true` = silent, `false` = sound active).
   */
  setMuted(mute) {
    this.muted = Boolean(mute);

    if (!this.muted) {
      this.unlock();
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.85, now, 0.025);

      if (this.muted) {
        this.#silenceContinuousLoops(now);
      } else {
        // Subtle tactile confirmation blip when enabling sound
        this.#playTone({
          freq: 660,
          endFreq: 880,
          type: 'sine',
          duration: 0.07,
          gain: 0.06
        });
      }
    }

    return this.muted;
  }

  /**
   * Updates continuous speed-tracked engine hum and cornering tire screech once per frame.
   * Automatically ducks continuous vehicle loops when `simSpeed >= 5` so fast training stays pleasant.
   */
  updateFrame(car, { simSpeed = 1, isActiveDriving = true } = {}) {
    if (this.muted || !this.ctx || !this.engineGain || !this.screechGain) {
      return;
    }

    const now = this.ctx.currentTime;
    const shouldDuck =
      !car || car.damaged || !isActiveDriving || simSpeed >= 5;

    if (shouldDuck) {
      this.#silenceContinuousLoops(now);
      return;
    }

    const maxSpd = car.maxSpeed || 4.4;
    const absSpeed = Math.abs(car.speed || 0);
    const speedRatio = clamp(absSpeed / maxSpd, 0, 1);
    const simAttenuation = simSpeed > 1 ? 0.72 : 1.0;

    // 1. Engine Hum: smooth pitch, filter cutoff, and gain tracking active car speed
    const baseFreq = lerp(54, 168, speedRatio);
    const filterCutoff = lerp(175, 780, speedRatio);
    const idleFloor = car.useBrain ? 0.01 : 0.016;
    const targetEngineGain =
      lerp(idleFloor, 0.064, speedRatio) * simAttenuation;

    this.engineOscPrimary.frequency.setTargetAtTime(baseFreq, now, 0.045);
    this.engineOscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, 0.045);
    this.engineFilter.frequency.setTargetAtTime(filterCutoff, now, 0.05);
    this.engineGain.gain.setTargetAtTime(targetEngineGain, now, 0.045);

    // 2. Tire Screech: triggered when turning sharply (|steer| > 0.65) above 65% max speed
    const absSteer = Math.abs(car.steer || 0);
    if (absSteer > 0.65 && speedRatio > 0.65) {
      const steerFactor = clamp((absSteer - 0.65) / 0.35, 0, 1);
      const speedFactor = clamp((speedRatio - 0.65) / 0.35, 0, 1);
      const intensity = steerFactor * speedFactor;

      this.screechFilter.frequency.setTargetAtTime(
        1440 + intensity * 380,
        now,
        0.04
      );
      this.screechGain.gain.setTargetAtTime(
        (0.012 + intensity * 0.034) * simAttenuation,
        now,
        0.035
      );
    } else {
      this.screechGain.gain.setTargetAtTime(0, now, 0.04);
    }
  }

  /**
   * Plays crisp race countdown beeps for `3`, `2`, `1`, and a bright octave chime on `'GO'`.
   */
  playCountdownBeep(stage) {
    if (this.muted || !this.#ensureReady()) return;

    if (stage === 'GO') {
      this.#playTone({
        freq: 783.99, // G5
        type: 'triangle',
        duration: 0.22,
        gain: 0.11
      });
      this.#playTone({
        freq: 1046.5, // C6
        type: 'sine',
        duration: 0.26,
        gain: 0.09,
        delay: 0.015
      });
    } else {
      this.#playTone({
        freq: 523.25, // C5
        type: 'triangle',
        duration: 0.095,
        gain: 0.095
      });
    }
  }

  /**
   * Plays a clean ascending arpeggio on lap completion or race victory.
   */
  playLapChime({ isWin = false } = {}) {
    if (this.muted || !this.#ensureReady()) return;

    const nowMs = performance.now();
    if (!isWin && nowMs - this._lastChimeAt < 250) return;
    this._lastChimeAt = nowMs;

    const notes = isWin
      ? [523.25, 659.25, 783.99, 1046.5] // C5 - E5 - G5 - C6
      : [523.25, 659.25, 783.99]; // C5 - E5 - G5

    const stepSec = isWin ? 0.075 : 0.062;
    for (let i = 0; i < notes.length; i++) {
      const isLast = i === notes.length - 1;
      this.#playTone({
        freq: notes[i],
        type: 'triangle',
        duration: isLast ? 0.26 : 0.13,
        gain: isWin ? 0.1 : 0.08,
        delay: i * stepSec
      });
    }
  }

  /**
   * Plays a brief low-pass impact thud on wall, obstacle, or NPC collision.
   */
  playCrash() {
    if (this.muted || !this.#ensureReady()) return;

    const nowMs = performance.now();
    if (nowMs - this._lastCrashAt < 140) return;
    this._lastCrashAt = nowMs;

    // Sub-bass downward pitch thud
    this.#playTone({
      freq: 138,
      endFreq: 34,
      type: 'triangle',
      duration: 0.16,
      gain: 0.16
    });

    // Brief low-passed impact noise transient
    if (this.noiseBuffer) {
      const now = this.ctx.currentTime;
      const src = this.ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(340, now);
      filter.frequency.exponentialRampToValueAtTime(90, now + 0.11);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.12, now);
      env.gain.exponentialRampToValueAtTime(0.0008, now + 0.11);

      src.connect(filter);
      filter.connect(env);
      env.connect(this.masterGain);

      src.start(now);
      src.stop(now + 0.12);
    }
  }

  /**
   * Plays a subtle dual-pulse low-passed warning buzz on a red-light violation.
   */
  playRedLightBuzz() {
    if (this.muted || !this.#ensureReady()) return;

    const nowMs = performance.now();
    if (nowMs - this._lastBuzzAt < 220) return;
    this._lastBuzzAt = nowMs;

    const pulses = [
      { freq: 220, delay: 0 },
      { freq: 185, delay: 0.09 }
    ];

    for (let i = 0; i < pulses.length; i++) {
      this.#playTone({
        freq: pulses[i].freq,
        type: 'sawtooth',
        duration: 0.075,
        gain: 0.075,
        delay: pulses[i].delay,
        lowpassFreq: 680
      });
    }
  }

  #ensureReady() {
    if (!this.ctx) {
      this.unlock();
    }
    if (!this.ctx) return false;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  #silenceContinuousLoops(now) {
    if (this.engineGain) {
      this.engineGain.gain.setTargetAtTime(0, now, 0.03);
    }
    if (this.screechGain) {
      this.screechGain.gain.setTargetAtTime(0, now, 0.03);
    }
  }

  #buildPersistentGraph() {
    const ctx = this.ctx;
    const now = ctx.currentTime;

    this.masterGain = ctx.createGain();
    this.masterGain.gain.setValueAtTime(this.muted ? 0 : 0.85, now);
    this.masterGain.connect(ctx.destination);

    // 1. Continuous Engine Hum Graph: Triangle + Sawtooth Sub -> Lowpass -> Engine Gain
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.setValueAtTime(200, now);
    this.engineFilter.Q.setValueAtTime(1.5, now);

    this.engineGain = ctx.createGain();
    this.engineGain.gain.setValueAtTime(0, now);

    this.engineOscPrimary = ctx.createOscillator();
    this.engineOscPrimary.type = 'triangle';
    this.engineOscPrimary.frequency.setValueAtTime(60, now);

    this.engineOscSub = ctx.createOscillator();
    this.engineOscSub.type = 'sawtooth';
    this.engineOscSub.frequency.setValueAtTime(30, now);

    const subMix = ctx.createGain();
    subMix.gain.setValueAtTime(0.38, now);

    this.engineOscPrimary.connect(this.engineFilter);
    this.engineOscSub.connect(subMix);
    subMix.connect(this.engineFilter);
    this.engineFilter.connect(this.engineGain);
    this.engineGain.connect(this.masterGain);

    this.engineOscPrimary.start(now);
    this.engineOscSub.start(now);

    // 2. Pre-generated 1s White-Noise Buffer & Looping Tire-Screech Bandpass Graph
    const sampleRate = ctx.sampleRate || 44100;
    const length = Math.floor(sampleRate * 1.0);
    this.noiseBuffer = ctx.createBuffer(1, length, sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    this.screechFilter = ctx.createBiquadFilter();
    this.screechFilter.type = 'bandpass';
    this.screechFilter.frequency.setValueAtTime(1550, now);
    this.screechFilter.Q.setValueAtTime(4.2, now);

    this.screechGain = ctx.createGain();
    this.screechGain.gain.setValueAtTime(0, now);

    this.screechSource = ctx.createBufferSource();
    this.screechSource.buffer = this.noiseBuffer;
    this.screechSource.loop = true;

    this.screechSource.connect(this.screechFilter);
    this.screechFilter.connect(this.screechGain);
    this.screechGain.connect(this.masterGain);
    this.screechSource.start(now);
  }

  #playTone({
    freq,
    endFreq = null,
    type = 'triangle',
    duration = 0.1,
    gain = 0.08,
    delay = 0,
    lowpassFreq = null
  }) {
    const ctx = this.ctx;
    const start = ctx.currentTime + delay;
    const stop = start + duration;

    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, start);
    if (endFreq !== null && endFreq > 0) {
      osc.frequency.exponentialRampToValueAtTime(endFreq, stop);
    }

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0008, start);
    env.gain.linearRampToValueAtTime(gain, start + Math.min(0.012, duration * 0.25));
    env.gain.exponentialRampToValueAtTime(0.0008, stop);

    if (lowpassFreq !== null) {
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(lowpassFreq, start);
      osc.connect(filter);
      filter.connect(env);
    } else {
      osc.connect(env);
    }

    env.connect(this.masterGain);
    osc.start(start);
    osc.stop(stop + 0.01);
  }
}
