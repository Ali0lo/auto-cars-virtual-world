import { lerp, clamp, gaussianRandom } from './utils.js';

/**
 * Single dense layer in the feedforward neural network using smooth tanh activation.
 */
export class Level {
  constructor(inputCount, outputCount) {
    this.inputs = new Array(inputCount).fill(0);
    this.outputs = new Array(outputCount).fill(0);
    this.biases = new Array(outputCount).fill(0);

    this.weights = new Array(inputCount);
    for (let i = 0; i < inputCount; i++) {
      this.weights[i] = new Array(outputCount).fill(0);
    }

    Level.randomize(this);
  }

  static randomize(level) {
    for (let i = 0; i < level.inputs.length; i++) {
      for (let j = 0; j < level.outputs.length; j++) {
        level.weights[i][j] = Math.random() * 2 - 1;
      }
    }
    for (let i = 0; i < level.biases.length; i++) {
      level.biases[i] = (Math.random() * 2 - 1) * 0.6;
    }
  }

  static feedForward(givenInputs, level) {
    for (let i = 0; i < level.inputs.length; i++) {
      level.inputs[i] = givenInputs[i];
    }

    for (let j = 0; j < level.outputs.length; j++) {
      let sum = 0;
      for (let i = 0; i < level.inputs.length; i++) {
        sum += level.inputs[i] * level.weights[i][j];
      }
      // Smooth continuous [-1, 1] output prevents discrete Left+Right steering lockouts
      level.outputs[j] = Math.tanh(sum - level.biases[j]);
    }

    return level.outputs;
  }
}

/**
 * Lightweight continuous feedforward neural network:
 * Default topology: [10 inputs (9 rays + normalized speed), 8 hidden neurons, 2 outputs (throttle, steer)]
 *
 * Exposes zero-allocation live activation references (`inputs`, `hidden`, `outputs`)
 * updated in-place on every `feedForward()` pass for 60 FPS visualization.
 */
export class NeuralNetwork {
  constructor(neuronCounts = [10, 8, 2]) {
    this.levels = [];
    for (let i = 0; i < neuronCounts.length - 1; i++) {
      this.levels.push(new Level(neuronCounts[i], neuronCounts[i + 1]));
    }

    this.inputs = this.levels[0] ? this.levels[0].inputs : [];
    this.hidden = this.levels.length > 1 ? this.levels[0].outputs : [];
    this.outputs =
      this.levels.length > 0 ? this.levels[this.levels.length - 1].outputs : [];
  }

  static getShape(network) {
    if (!network || !Array.isArray(network.levels) || network.levels.length === 0) {
      return [];
    }
    return [
      network.levels[0].inputs.length,
      ...network.levels.map((lvl) => lvl.outputs.length)
    ];
  }

  static matchesShape(network, expectedCounts) {
    const shape = NeuralNetwork.getShape(network);
    if (shape.length !== expectedCounts.length) return false;
    for (let i = 0; i < shape.length; i++) {
      if (shape[i] !== expectedCounts[i]) return false;
    }
    return true;
  }

  static feedForward(givenInputs, network) {
    let outputs = Level.feedForward(givenInputs, network.levels[0]);
    for (let i = 1; i < network.levels.length; i++) {
      outputs = Level.feedForward(outputs, network.levels[i]);
    }

    // Bind direct zero-allocation references to the in-place level buffers
    network.inputs = network.levels[0].inputs;
    network.hidden = network.levels.length > 1 ? network.levels[0].outputs : outputs;
    network.outputs = outputs;

    return outputs;
  }

  /**
   * Deep-clones a network (supports plain parsed JSON objects from localStorage).
   */
  static clone(network) {
    const neuronCounts = NeuralNetwork.getShape(network);
    const copy = new NeuralNetwork(neuronCounts);

    for (let l = 0; l < network.levels.length; l++) {
      const src = network.levels[l];
      const dst = copy.levels[l];

      if (Array.isArray(src.inputs)) {
        for (let i = 0; i < dst.inputs.length; i++) {
          dst.inputs[i] = src.inputs[i] || 0;
        }
      }
      if (Array.isArray(src.outputs)) {
        for (let j = 0; j < dst.outputs.length; j++) {
          dst.outputs[j] = src.outputs[j] || 0;
        }
      }

      for (let j = 0; j < src.biases.length; j++) {
        dst.biases[j] = src.biases[j];
      }
      for (let i = 0; i < src.weights.length; i++) {
        for (let j = 0; j < src.weights[i].length; j++) {
          dst.weights[i][j] = src.weights[i][j];
        }
      }
    }

    return copy;
  }

  /**
   * Produces a child network by crossing weights and biases from two parent brains.
   * Mixes uniform gene selection with occasional arithmetic blending.
   */
  static crossover(parentA, parentB) {
    const child = NeuralNetwork.clone(parentA);

    for (let l = 0; l < child.levels.length; l++) {
      const lvlChild = child.levels[l];
      const lvlA = parentA.levels[l];
      const lvlB = parentB.levels[l];

      for (let j = 0; j < lvlChild.biases.length; j++) {
        const bA = lvlA.biases[j];
        const bB = lvlB.biases[j];
        if (Math.random() < 0.25) {
          lvlChild.biases[j] = lerp(bA, bB, Math.random());
        } else {
          lvlChild.biases[j] = Math.random() < 0.5 ? bA : bB;
        }
      }

      for (let i = 0; i < lvlChild.weights.length; i++) {
        for (let j = 0; j < lvlChild.weights[i].length; j++) {
          const wA = lvlA.weights[i][j];
          const wB = lvlB.weights[i][j];
          if (Math.random() < 0.25) {
            lvlChild.weights[i][j] = lerp(wA, wB, Math.random());
          } else {
            lvlChild.weights[i][j] = Math.random() < 0.5 ? wA : wB;
          }
        }
      }
    }

    return child;
  }

  /**
   * Mutates biases and weights in-place using additive Gaussian noise clamped to [-1, 1],
   * alongside occasional full weight resets to escape local minima.
   */
  static mutate(network, amount = 0.15) {
    if (amount <= 0) return;

    const resetChance = clamp(amount * 0.06, 0.002, 0.05);
    const perturbChance = 0.85;

    for (let l = 0; l < network.levels.length; l++) {
      const level = network.levels[l];

      for (let i = 0; i < level.biases.length; i++) {
        const r = Math.random();
        if (r < resetChance) {
          level.biases[i] = Math.random() * 2 - 1;
        } else if (r < resetChance + perturbChance) {
          level.biases[i] = clamp(
            level.biases[i] + gaussianRandom() * amount,
            -1,
            1
          );
        }
      }

      for (let i = 0; i < level.weights.length; i++) {
        for (let j = 0; j < level.weights[i].length; j++) {
          const r = Math.random();
          if (r < resetChance) {
            level.weights[i][j] = Math.random() * 2 - 1;
          } else if (r < resetChance + perturbChance) {
            level.weights[i][j] = clamp(
              level.weights[i][j] + gaussianRandom() * amount,
              -1,
              1
            );
          }
        }
      }
    }
  }
}
