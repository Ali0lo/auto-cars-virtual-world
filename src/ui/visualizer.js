import { lerp, clamp } from '../core/utils.js';

const INPUT_LABELS = ['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7', 'R8', 'R9', 'SPD'];
const OUTPUT_LABELS = ['THR', 'STR'];

// Positive = cyan/emerald, Negative = coral/red
const POS_RGB = '45, 212, 191';
const NEG_RGB = '251, 113, 133';
const INPUT_RGB = '56, 189, 248';

/**
 * Real-time HiDPI Canvas Visualizer for the [10, 8, 2] feedforward neural network.
 * Renders layer connections (weights), neuron live activations, bias rings, and I/O telemetry.
 */
export class Visualizer {
  constructor(canvas, cssWidth = 320, cssHeight = 216) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.width = cssWidth;
    this.height = cssHeight;
    this._dpr = 0;
    this.syncSize(cssWidth, cssHeight);
  }

  /**
   * Ensures the backing canvas store matches devicePixelRatio cleanly without per-frame reallocation.
   */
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

  render(network) {
    this.syncSize();
    Visualizer.draw(this.ctx, network, this.width, this.height);
  }

  /**
   * Draws a left-to-right 3-layer topology ([10, 8, 2]) onto `ctx`.
   */
  static draw(ctx, network, width = 320, height = 216) {
    ctx.clearRect(0, 0, width, height);
    if (!network || !Array.isArray(network.levels) || network.levels.length === 0) {
      return;
    }

    const levels = network.levels;
    const layerCount = levels.length + 1;

    // Horizontal column anchors leaving room for input labels (left) & live readouts (right)
    const leftX = 40;
    const rightX = width - 82;

    const getLayerX = (layerIdx) =>
      layerCount === 1
        ? (leftX + rightX) / 2
        : lerp(leftX, rightX, layerIdx / (layerCount - 1));

    const getNodeY = (count, index, layerIdx) => {
      if (count === 1) return height / 2;
      // Give smaller layers (hidden/output) balanced vertical centering
      const padY =
        layerIdx === 0 ? 15 : count <= 2 ? height * 0.33 : 26;
      return lerp(padY, height - padY, index / (count - 1));
    };

    // 1. Draw Weighted Connections (Edges)
    ctx.save();
    ctx.lineCap = 'round';

    for (let l = 0; l < levels.length; l++) {
      const level = levels[l];
      const inCount = level.inputs.length;
      const outCount = level.outputs.length;
      const x1 = getLayerX(l);
      const x2 = getLayerX(l + 1);

      for (let i = 0; i < inCount; i++) {
        const y1 = getNodeY(inCount, i, l);
        const inSignal = Math.abs(level.inputs[i] || 0);

        for (let j = 0; j < outCount; j++) {
          const weight = level.weights[i][j];
          const absW = Math.abs(weight);

          // Skip near-zero weights to eliminate visual clutter
          if (absW < 0.05) continue;

          const normW = clamp((absW - 0.05) / 0.95, 0, 1);
          const alpha = clamp(
            0.09 + normW * 0.54 + normW * inSignal * 0.24,
            0.08,
            0.88
          );

          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, getNodeY(outCount, j, l + 1));
          ctx.lineWidth = 0.55 + normW * 1.65;
          ctx.strokeStyle =
            weight >= 0
              ? `rgba(${POS_RGB}, ${alpha.toFixed(3)})`
              : `rgba(${NEG_RGB}, ${alpha.toFixed(3)})`;
          ctx.stroke();
        }
      }
    }
    ctx.restore();

    // 2. Draw Input Layer Nodes & Labels (R1-R9, SPD)
    const firstLevel = levels[0];
    const inCount = firstLevel.inputs.length;
    const inX = getLayerX(0);
    const inRadius = 5.2;

    ctx.save();
    ctx.font =
      "500 9.5px 'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';

    for (let i = 0; i < inCount; i++) {
      const y = getNodeY(inCount, i, 0);
      const rawVal = clamp(firstLevel.inputs[i] || 0, -1, 1);
      const mag = Math.abs(rawVal);

      // Occlude incoming/outgoing edge ends cleanly behind the node
      ctx.beginPath();
      ctx.arc(inX, y, inRadius + 1.2, 0, Math.PI * 2);
      ctx.fillStyle = '#0b0f17';
      ctx.fill();

      // Inner activation fill
      ctx.beginPath();
      ctx.arc(inX, y, inRadius, 0, Math.PI * 2);
      ctx.fillStyle = '#131c2e';
      ctx.fill();

      if (mag > 0.01) {
        ctx.beginPath();
        ctx.arc(inX, y, inRadius, 0, Math.PI * 2);
        const rgb = rawVal >= 0 ? INPUT_RGB : NEG_RGB;
        ctx.fillStyle = `rgba(${rgb}, ${(0.15 + mag * 0.85).toFixed(3)})`;
        ctx.fill();
      }

      // Neutral input outer ring
      ctx.beginPath();
      ctx.arc(inX, y, inRadius, 0, Math.PI * 2);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle =
        mag > 0.2
          ? `rgba(${INPUT_RGB}, ${(0.45 + mag * 0.5).toFixed(3)})`
          : 'rgba(148, 163, 184, 0.36)';
      ctx.stroke();

      // Input label (R1-R9, SPD)
      const label = INPUT_LABELS[i] || `I${i + 1}`;
      ctx.fillStyle = mag > 0.25 ? '#e2e8f0' : '#64748b';
      ctx.fillText(label, inX - 9, y + 0.5);
    }
    ctx.restore();

    // 3. Draw Hidden & Output Layer Nodes, Bias Rings, and Output Readouts
    ctx.save();
    for (let l = 0; l < levels.length; l++) {
      const level = levels[l];
      const outCount = level.outputs.length;
      const isOutputLayer = l === levels.length - 1;
      const x = getLayerX(l + 1);
      const radius = isOutputLayer ? 7.6 : 6.2;

      for (let j = 0; j < outCount; j++) {
        const y = getNodeY(outCount, j, l + 1);
        const val = clamp(level.outputs[j] || 0, -1, 1);
        const mag = Math.abs(val);
        const bias = clamp(level.biases[j] || 0, -1, 1);
        const absBias = Math.abs(bias);

        // Dark backing halo
        ctx.beginPath();
        ctx.arc(x, y, radius + 1.4, 0, Math.PI * 2);
        ctx.fillStyle = '#0b0f17';
        ctx.fill();

        // Base resting disc
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = '#131c2e';
        ctx.fill();

        // Live tanh activation fill (cyan/emerald positive, coral/red negative)
        if (mag > 0.01) {
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          const actRgb = val >= 0 ? POS_RGB : NEG_RGB;
          ctx.fillStyle = `rgba(${actRgb}, ${(0.12 + mag * 0.86).toFixed(3)})`;
          ctx.fill();
        }

        // Outer stroke ring encoding neuron bias sign & magnitude
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.lineWidth = 1.3 + absBias * 1.1;
        const biasRgb = bias >= 0 ? POS_RGB : NEG_RGB;
        ctx.strokeStyle = `rgba(${biasRgb}, ${(0.34 + absBias * 0.64).toFixed(3)})`;
        ctx.stroke();

        // Output labels (THR, STR) and live signed tanh values (+0.84, -0.32)
        if (isOutputLayer) {
          const outLabel = OUTPUT_LABELS[j] || `O${j + 1}`;
          const sign = val >= 0 ? '+' : '';
          const formatted = `${sign}${val.toFixed(2)}`;

          ctx.textBaseline = 'middle';
          ctx.font =
            "600 9.5px -apple-system, BlinkMacSystemFont, 'Inter', sans-serif";
          ctx.textAlign = 'left';
          ctx.fillStyle = '#94a3b8';
          ctx.fillText(outLabel, x + 12, y + 0.5);

          ctx.font =
            "600 10.5px 'SF Mono', ui-monospace, SFMono-Regular, Menlo, Consolas, monospace";
          ctx.textAlign = 'right';
          if (mag < 0.04) {
            ctx.fillStyle = '#94a3b8';
          } else {
            ctx.fillStyle = val >= 0 ? '#2dd4bf' : '#fb7185';
          }
          ctx.fillText(formatted, width - 8, y + 0.5);
        }
      }
    }
    ctx.restore();
  }
}
