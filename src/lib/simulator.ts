export interface SimParams {
  episodes: number;
  steps: number;
  informedProb: number;
  jumpVol: number;
  riskAversion: number;
  baseSpread: number;
  initialPrice: number;
  initialInventory: number;
  seed: number;
}

export interface KPI {
  meanPnL: number;
  sharpe: number;
  maxDrawdown: number;
  adverseSelectionLossPct: number;
  ruinProb: number;
}

export interface StrategyKPIs {
  naive: KPI;
  avellanedaStoikov: KPI;
  ofiAdaptive: KPI;
}

export interface SimResult {
  kpis: StrategyKPIs;
  meanPnLPaths: Float64Array;
  meanInventoryPaths: Float64Array;
  toxicFillIncidence: Float64Array;
  executionTimeMs: number;
}

interface PRNG {
  next(): number;
  nextGaussian(): number;
}

function createMulberry32(seed: number): PRNG {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6D2B79F5) >>> 0;
    let z = state;
    z = Math.imul(z ^ (z >>> 15), 0x2127599BF4325C37 >>> 0);
    z = Math.imul(z ^ (z >>> 15), 0xCAF100F53A80F2A1 >>> 0);
    return (z ^ (z >>> 16)) >>> 0;
  };
  const nextFloat = (): number => next() / 0x100000000;
  let hasSpare = false;
  let spare = 0;
  const nextGaussian = (): number => {
    if (hasSpare) {
      hasSpare = false;
      return spare;
    }
    hasSpare = true;
    const u1 = Math.max(nextFloat(), 1e-12);
    const u2 = nextFloat();
    const mag = Math.sqrt(-2.0 * Math.log(u1));
    spare = mag * Math.cos(2.0 * Math.PI * u2);
    return mag * Math.sin(2.0 * Math.PI * u2);
  };
  return { next: nextFloat, nextGaussian };
}

class RingBuffer {
  private readonly buffer: Float64Array;
  private readonly size: number;
  private head = 0;
  private count = 0;
  private sum = 0.0;

  constructor(size: number) {
    this.size = size;
    this.buffer = new Float64Array(size);
  }

  push(value: number): void {
    if (this.count === this.size) {
      this.sum -= this.buffer[this.head];
    } else {
      this.count++;
    }
    this.buffer[this.head] = value;
    this.sum += value;
    this.head = (this.head + 1) % this.size;
  }

  mean(): number {
    return this.count === 0 ? 0.0 : this.sum / this.count;
  }
}

export function runSimulation(params: SimParams): SimResult {
  const { episodes, steps, informedProb, jumpVol, riskAversion, baseSpread, initialPrice, initialInventory, seed } = params;

  const prng = createMulberry32(seed);

  const sumPnL = new Float64Array(3);
  const sumSqPnL = new Float64Array(3);
  const minPnL = new Float64Array(3);
  const maxPnL = new Float64Array(3);
  minPnL.fill(Infinity);
  maxPnL.fill(-Infinity);

  const meanPnLPaths = new Float64Array(3 * steps);
  const sumSqPnLPaths = new Float64Array(3 * steps);
  const meanInventoryPaths = new Float64Array(3 * steps);
  const toxicFillIncidence = new Float64Array(steps);

  const windowSize = 20;
  const ofiBuffers = [new RingBuffer(windowSize), new RingBuffer(windowSize), new RingBuffer(windowSize)];

  const dt = 1.0 / steps;
  const sqrtDt = Math.sqrt(dt);
  const vol = 0.01;

  for (let e = 0; e < episodes; e++) {
    let fairValue = initialPrice;
    let staleMid = initialPrice;
    const inventories = new Float64Array([initialInventory, initialInventory, initialInventory]);
    const pnls = new Float64Array([0.0, 0.0, 0.0]);
    const peakPnLs = new Float64Array([0.0, 0.0, 0.0]);

    for (let t = 0; t < steps; t++) {
      const tau = t / steps;

      const jump = prng.next() < informedProb ? prng.nextGaussian() * jumpVol : 0.0;
      const diffusion = prng.nextGaussian() * vol * sqrtDt;
      fairValue *= Math.exp(diffusion + jump);

      for (let s = 0; s < 3; s++) {
        let bid: number;
        let ask: number;
        let quoteMid: number;

        if (s === 0) {
          quoteMid = staleMid;
          bid = quoteMid - baseSpread / 2;
          ask = quoteMid + baseSpread / 2;
        } else if (s === 1) {
          quoteMid = fairValue;
          const skew = inventories[s] * riskAversion * jumpVol * jumpVol * (1 - tau + 0.1);
          bid = quoteMid - baseSpread / 2 - skew;
          ask = quoteMid + baseSpread / 2 - skew;
        } else {
          quoteMid = fairValue;
          const ofi = ofiBuffers[s].mean();
          const toxicity = Math.abs(ofi) * informedProb * 5;
          const adjSpread = baseSpread * (1 + toxicity * 4);
          const skew = -inventories[s] * riskAversion * jumpVol * jumpVol * (1 - tau + 0.1) * (1 + toxicity * 0.5);
          bid = quoteMid - adjSpread / 2 + skew;
          ask = quoteMid + adjSpread / 2 + skew;
        }

        const isInformed = prng.next() < informedProb;
        let fill = 0;
        let fillPrice = 0;
        let adverseLoss = 0;

        if (isInformed) {
          if (fairValue > ask + 1e-10) {
            fill = -1;
            fillPrice = ask;
            adverseLoss = fairValue - ask;
          } else if (fairValue < bid - 1e-10) {
            fill = 1;
            fillPrice = bid;
            adverseLoss = bid - fairValue;
          }
        } else {
          const tradeDir = prng.next() < 0.5 ? 1 : -1;
          if (tradeDir === 1 && prng.next() < 0.25) {
            fill = 1;
            fillPrice = bid;
          } else if (tradeDir === -1 && prng.next() < 0.25) {
            fill = -1;
            fillPrice = ask;
          }
        }

        if (fill !== 0) {
          if (fill === 1) {
            pnls[s] += quoteMid - fillPrice;
          } else {
            pnls[s] += fillPrice - quoteMid;
          }
          pnls[s] -= adverseLoss;
          inventories[s] += fill;
        }

        if (s === 2 && fill !== 0) {
          ofiBuffers[s].push(fill * (isInformed ? 1 : 0));
        } else if (s === 2) {
          ofiBuffers[s].push(0);
        }

        const idx = s * steps + t;
        meanPnLPaths[idx] += pnls[s];
        sumSqPnLPaths[idx] += pnls[s] * pnls[s];
        meanInventoryPaths[idx] += inventories[s];
        if (fill !== 0 && isInformed) {
          toxicFillIncidence[t] += 1;
        }

        if (pnls[s] > peakPnLs[s]) peakPnLs[s] = pnls[s];
      }

      staleMid = fairValue;
    }

    for (let s = 0; s < 3; s++) {
      sumPnL[s] += pnls[s];
      sumSqPnL[s] += pnls[s] * pnls[s];
      if (pnls[s] < minPnL[s]) minPnL[s] = pnls[s];
      if (pnls[s] > maxPnL[s]) maxPnL[s] = pnls[s];
    }
  }

  const invEpisodes = 1.0 / episodes;
  const kpis: StrategyKPIs = { naive: {} as KPI, avellanedaStoikov: {} as KPI, ofiAdaptive: {} as KPI };
  const strategyNames = ['naive', 'avellanedaStoikov', 'ofiAdaptive'] as const;

  for (let s = 0; s < 3; s++) {
    const mean = sumPnL[s] * invEpisodes;
    const variance = sumSqPnL[s] * invEpisodes - mean * mean;
    const std = Math.max(0, variance);
    const sharpe = std > 0 ? mean / Math.sqrt(std) : 0;
    const maxDD = maxPnL[s] - minPnL[s];
    const adverseLossPct = maxPnL[s] !== 0 ? ((maxPnL[s] - mean) / Math.abs(maxPnL[s])) * 100 : 0;
    const ruinProb = minPnL[s] < -1000 ? 1.0 : 0.0;

    kpis[strategyNames[s]] = {
      meanPnL: mean,
      sharpe,
      maxDrawdown: maxDD,
      adverseSelectionLossPct: adverseLossPct,
      ruinProb,
    };
  }

  for (let i = 0; i < meanPnLPaths.length; i++) {
    meanPnLPaths[i] *= invEpisodes;
    sumSqPnLPaths[i] *= invEpisodes;
    meanInventoryPaths[i] *= invEpisodes;
    toxicFillIncidence[i] *= invEpisodes;
  }

  return {
    kpis,
    meanPnLPaths,
    meanInventoryPaths,
    toxicFillIncidence,
    executionTimeMs: 0,
  };
}

export function runSelfTest(): boolean {
  const params: SimParams = {
    episodes: 100,
    steps: 50,
    informedProb: 0.1,
    jumpVol: 0.02,
    riskAversion: 1.0,
    baseSpread: 0.01,
    initialPrice: 100,
    initialInventory: 0,
    seed: 42,
  };

  const result1 = runSimulation(params);
  const result2 = runSimulation(params);

  let deterministic = true;
  for (let i = 0; i < result1.meanPnLPaths.length; i++) {
    if (result1.meanPnLPaths[i] !== result2.meanPnLPaths[i]) {
      deterministic = false;
      break;
    }
  }

  let noNaN = true;
  for (const arr of [result1.meanPnLPaths, result1.meanInventoryPaths, result1.toxicFillIncidence]) {
    for (let i = 0; i < arr.length; i++) {
      if (!isFinite(arr[i])) {
        noNaN = false;
        break;
      }
    }
  }

  const ringBuffer = new RingBuffer(5);
  ringBuffer.push(1);
  ringBuffer.push(2);
  ringBuffer.push(3);
  const mean1 = ringBuffer.mean();
  ringBuffer.push(4);
  ringBuffer.push(5);
  const mean2 = ringBuffer.mean();
  ringBuffer.push(6);
  const mean3 = ringBuffer.mean();
  const ringBufferCorrect = Math.abs(mean1 - 2) < 1e-10 && Math.abs(mean2 - 3) < 1e-10 && Math.abs(mean3 - 4) < 1e-10;

  console.log('Self-test results:');
  console.log('  Deterministic:', deterministic);
  console.log('  No NaN/Infinity:', noNaN);
  console.log('  Ring buffer O(1) accuracy:', ringBufferCorrect);

  return deterministic && noNaN && ringBufferCorrect;
}