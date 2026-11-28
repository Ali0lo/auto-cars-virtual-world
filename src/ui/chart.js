import { clamp } from '../core/utils.js';

const MAX_DEFAULT_HISTORY = 60;

/**
 * Compact HiDPI sparkline chart plotting neuroevolution progress across the last 60 generations:
 * - All-Time Best (dashed teal/emerald line)
 * - Generation Best (solid bright cyan line + subtle gradient fill)
 * - Generation Average (muted slate-blue line)
 * - Vertical dashed track-rotation markers when Auto-Rotate switches circuits
 */
export class EvolutionChart {
  constructor(canvas, cssWidth = 304, cssHeight = 136, maxPoints = MAX_DEFAULT_HISTORY) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = cssWidth;
    this.height = cssHeight;
    this.maxPoints = maxPoints;
    this._dpr = 0;

    /** @type {Array<{gen:number, allTimeBestM:number, genBestM:number, genAvgM:number, rotatedTrack:boolean}>} */
    this.history = [];
    this._pendingRotationMarker = false;

    this.syncSize(cssWidth, cssHeight);
  }

  syncSize(cssWidth = this.width, cssHeight = this.height) {
    const dpr = window.devicePixelRatio || 1;
    if (
      this._dpr === dpr &&
      this.width === cssWidth &&
      this.height === cssHeight
    ) {
      return;
    }
    this._dpr = dpr;
    this.width = cssWidth;
    this.height = cssHeight;
    this.canvas.width = Math.round(cssWidth * dpr);
    this.canvas.height = Math.round(cssHeight * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Flags the next generation point with a vertical dashed track-switch marker.
   */
  markTrackSwitch() {
    this._pendingRotationMarker = true;
  }

  /**
   * Commits a finished generation's distance telemetry (in meters) into the rolling 60-gen buffer.
   */
  recordGeneration({
    gen,
    allTimeBestM,
    genBestM,
    genAvgM,
    rotatedTrack = false
  }) {
    const isRotated = Boolean(rotatedTrack || this._pendingRotationMarker);
    this._pendingRotationMarker = false;

    this.history.push({
      gen,
      allTimeBestM: Math.max(0, allTimeBestM || 0),
      genBestM: Math.max(0, genBestM || 0),
      genAvgM: Math.max(0, genAvgM || 0),
      rotatedTrack: isRotated
    });

    if (this.history.length > this.maxPoints) {
      this.history.splice(0, this.history.length - this.maxPoints);
    }

    if (rotatedTrack) {
      // Mark the start of the newly rotated track on the upcoming generation
      this._pendingRotationMarker = true;
    }
  }

  clear() {
    this.history.length = 0;
    this._pendingRotationMarker = false;
  }

  /**
   * Renders stored generations plus optional in-progress `livePoint` onto the HiDPI canvas.
   */
  render(livePoint = null) {
    this.syncSize();
    const ctx = this.ctx;
    const width = this.width;
    const height = this.height;
    ctx.clearRect(0, 0, width, height);

    const points =
      livePoint && Number.isFinite(livePoint.genBestM)
        ? [
            ...this.history.slice(-(this.maxPoints - 1)),
            {
              gen: livePoint.gen,
              allTimeBestM: Math.max(0, livePoint.allTimeBestM || 0),
              genBestM: Math.max(0, livePoint.genBestM || 0),
              genAvgM: Math.max(0, livePoint.genAvgM || 0),
              rotatedTrack: this._pendingRotationMarker
            }
          ]
        : this.history;

    const padLeft = 38;
    const padRight = 10;
    const padTop = 10;
    const padBottom = 18;
    const plotW = width - padLeft - padRight;
    const plotH = height - padTop - padBottom;

    let rawMax = 20;
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (p.allTimeBestM > rawMax) rawMax = p.allTimeBestM;
      if (p.genBestM > rawMax) rawMax = p.genBestM;
      if (p.genAvgM > rawMax) rawMax = p.genAvgM;
    }
    const stepRound = rawMax >= 200 ? 25 : 10;
    const maxVal = Math.max(20, Math.ceil((rawMax * 1.08) / stepRound) * stepRound);

    const xAt = (idx) => {
      if (points.length <= 1) return padLeft + plotW * 0.5;
      return padLeft + (idx / (points.length - 1)) * plotW;
    };
    const yAt = (val) => {
      const norm = clamp(val / maxVal, 0, 1);
      return padTop + plotH - norm * plotH;
    };

    // 1. Horizontal Gridlines & Compact Y-Axis Labels
    ctx.save();
    ctx.font =
      "500 8.8px 'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    const ticks = [0, maxVal * 0.5, maxVal];
    for (let t = 0; t < ticks.length; t++) {
      const val = ticks[t];
      const y = Math.round(yAt(val)) + 0.5;

      ctx.beginPath();
      ctx.moveTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.lineWidth = 1;
      ctx.strokeStyle =
        t === 0 ? 'rgba(148, 163, 184, 0.22)' : 'rgba(148, 163, 184, 0.09)';
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      ctx.fillText(`${Math.round(val)}m`, padLeft - 5, y);
    }
    ctx.restore();

    if (points.length === 0) {
      ctx.save();
      ctx.font = "500 10px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif";
      ctx.fillStyle = '#64748b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Awaiting AI generation telemetry…', padLeft + plotW * 0.5, padTop + plotH * 0.5);
      ctx.restore();
      return;
    }

    // 2. Vertical Dashed Track-Rotation Markers (Auto-Rotate curriculum switches)
    ctx.save();
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1.1;
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.48)';
    ctx.fillStyle = 'rgba(251, 191, 36, 0.8)';

    for (let i = 0; i < points.length; i++) {
      if (!points[i].rotatedTrack || i === 0) continue;
      const rx = Math.round(xAt(i)) + 0.5;
      ctx.beginPath();
      ctx.moveTo(rx, padTop);
      ctx.lineTo(rx, padTop + plotH);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(rx, padTop + 2.5, 2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Helper for drawing single-point vs multi-point series
    const traceSeries = (getter) => {
      ctx.beginPath();
      if (points.length === 1) {
        const y = yAt(getter(points[0]));
        ctx.moveTo(padLeft, y);
        ctx.lineTo(padLeft + plotW, y);
      } else {
        for (let i = 0; i < points.length; i++) {
          const x = xAt(i);
          const y = yAt(getter(points[i]));
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
      }
    };

    // 3. Soft Area Fill Under Gen Best
    ctx.save();
    const areaGrad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
    areaGrad.addColorStop(0, 'rgba(56, 189, 248, 0.2)');
    areaGrad.addColorStop(1, 'rgba(56, 189, 248, 0.0)');
    ctx.fillStyle = areaGrad;

    ctx.beginPath();
    if (points.length === 1) {
      const y = yAt(points[0].genBestM);
      ctx.moveTo(padLeft, padTop + plotH);
      ctx.lineTo(padLeft, y);
      ctx.lineTo(padLeft + plotW, y);
      ctx.lineTo(padLeft + plotW, padTop + plotH);
    } else {
      ctx.moveTo(xAt(0), padTop + plotH);
      for (let i = 0; i < points.length; i++) {
        ctx.lineTo(xAt(i), yAt(points[i].genBestM));
      }
      ctx.lineTo(xAt(points.length - 1), padTop + plotH);
    }
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    // 4. Series 1: Generation Average (muted slate-blue solid line)
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.72)';
    traceSeries((p) => p.genAvgM);
    ctx.stroke();
    ctx.restore();

    // 5. Series 2: All-Time Best (subtle dashed emerald/teal line)
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.4;
    ctx.strokeStyle = 'rgba(45, 212, 191, 0.85)';
    traceSeries((p) => p.allTimeBestM);
    ctx.stroke();
    ctx.restore();

    // 6. Series 3: Generation Best (solid bright cyan line + live tip dot)
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.9;
    ctx.strokeStyle = '#38bdf8';
    traceSeries((p) => p.genBestM);
    ctx.stroke();

    const lastIdx = points.length - 1;
    const tipX = points.length === 1 ? padLeft + plotW : xAt(lastIdx);
    const tipY = yAt(points[lastIdx].genBestM);

    ctx.beginPath();
    ctx.arc(tipX, tipY, 4.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(tipX, tipY, 2.4, 0, Math.PI * 2);
    ctx.fillStyle = '#7dd3fc';
    ctx.fill();
    ctx.restore();

    // 7. X-Axis Generation Span Labels
    ctx.save();
    ctx.font =
      "500 8.5px 'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.fillStyle = '#64748b';
    ctx.textBaseline = 'bottom';

    const firstGen = points[0].gen;
    const lastGen = points[lastIdx].gen;
    ctx.textAlign = 'left';
    ctx.fillText(`G${firstGen}`, padLeft, height - 2);
    if (lastGen !== firstGen) {
      ctx.textAlign = 'right';
      ctx.fillText(`G${lastGen}`, padLeft + plotW, height - 2);
    }
    ctx.restore();
  }
}
