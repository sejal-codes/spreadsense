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
  cancelLatencyTicks: number;
  maxInventory: number;
  makerFeeBps: number;
  takerFeeBps: number;
}

export interface KPI {
  meanPnL: number;
  sharpe: number;
  maxDrawdown: number;
  adverseSelectionLossPct: number;
  ruinProb: number;
  fillRatePct: number;
  markout5Tick: number;
  parityVerified: boolean;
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
  parityDiff: number;
}

export interface HistoricalReplayParams {
  timestamps: number[];
  midPrices: number[];
  signedOrderFlow: number[];
  riskAversion: number;
  baseSpread: number;
  initialInventory: number;
  cancelLatencyTicks: number;
  maxInventory: number;
  makerFeeBps: number;
  takerFeeBps: number;
}

export interface HistoricalReplayResult {
  kpis: StrategyKPIs;
  pnlPaths: Float64Array;
  inventoryPaths: Float64Array;
  toxicFillIncidence: Float64Array;
  timestamps: Float64Array;
  executionTimeMs: number;
  parityDiff: number;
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
    z = Math.imul(z ^ (z >>> 15), 0x2127599B);
    z = Math.imul(z ^ (z >>> 15), 0xCAF100F5);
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

  get(index: number): number {
    if (index < 0 || index >= this.count) return 0.0;
    const idx = (this.head - 1 - index + this.size) % this.size;
    return this.buffer[idx];
  }
}

class CancelLatencyBuffer {
  private readonly buffer: Float64Array;
  private readonly size: number;
  private head = 0;
  private count = 0;

  constructor(size: number) {
    this.size = size;
    this.buffer = new Float64Array(size);
  }

  push(value: number): void {
    this.buffer[this.head] = value;
    this.head = (this.head + 1) % this.size;
    if (this.count < this.size) this.count++;
  }

  getDelayed(delay: number): number {
    if (delay <= 0 || this.count === 0) return this.buffer[(this.head - 1 + this.size) % this.size];
    const idx = (this.head - 1 - delay + this.size) % this.size;
    if (delay >= this.count) return this.buffer[(this.head - this.count + this.size) % this.size];
    return this.buffer[idx];
  }
}

const DEFAULT_PARAMS: SimParams = {
  episodes: 500,
  steps: 1000,
  informedProb: 0.1,
  jumpVol: 0.02,
  riskAversion: 1.0,
  baseSpread: 0.01,
  initialPrice: 100,
  initialInventory: 0,
  seed: 42,
  cancelLatencyTicks: 1,
  maxInventory: 100,
  makerFeeBps: -0.5,
  takerFeeBps: 5.0,
};

const PRESETS = [
  { name: 'Baseline', params: { informedProb: 0.1, jumpVol: 0.01, riskAversion: 1.0, baseSpread: 0.01, episodes: 500, steps: 1000 } },
  { name: 'Earnings Leak', params: { informedProb: 0.45, jumpVol: 0.05, riskAversion: 1.5, baseSpread: 0.015, episodes: 500, steps: 1000 } },
  { name: 'Flash Crash', params: { informedProb: 0.2, jumpVol: 0.1, riskAversion: 2.0, baseSpread: 0.02, episodes: 500, steps: 1000 } },
  { name: 'Low Toxicity', params: { informedProb: 0.02, jumpVol: 0.005, riskAversion: 0.5, baseSpread: 0.005, episodes: 500, steps: 1000 } },
  { name: 'High Freq', params: { informedProb: 0.15, jumpVol: 0.02, riskAversion: 1.0, baseSpread: 0.008, episodes: 1000, steps: 2000 } },
  { name: 'Calm Sideways', params: { informedProb: 0.01, jumpVol: 0.002, riskAversion: 0.3, baseSpread: 0.003, episodes: 500, steps: 1000 } },
];

export function runSimulation(params: SimParams): SimResult {
  const { episodes, steps, informedProb, jumpVol, riskAversion, baseSpread, initialPrice, initialInventory, seed, cancelLatencyTicks, maxInventory, makerFeeBps, takerFeeBps } = params;

  const prng = createMulberry32(seed);

  const sumPnL = new Float64Array(3);
  const sumSqPnL = new Float64Array(3);
  const minPnL = new Float64Array(3);
  const maxPnL = new Float64Array(3);
  minPnL.fill(Infinity);
  maxPnL.fill(-Infinity);

  const totalFills = new Float64Array(3);
  const totalMarkout5 = new Float64Array(3);
  const totalMarkout5Sq = new Float64Array(3);

  const meanPnLPaths = new Float64Array(3 * steps);
  const sumSqPnLPaths = new Float64Array(3 * steps);
  const meanInventoryPaths = new Float64Array(3 * steps);
  const toxicFillIncidence = new Float64Array(steps);

  const windowSize = 20;
  const ofiBuffers = [new RingBuffer(windowSize), new RingBuffer(windowSize), new RingBuffer(windowSize)];
  const cancelLatencyBuffers = [
    new CancelLatencyBuffer(Math.max(cancelLatencyTicks, 1) + 1),
    new CancelLatencyBuffer(Math.max(cancelLatencyTicks, 1) + 1),
    new CancelLatencyBuffer(Math.max(cancelLatencyTicks, 1) + 1),
  ];

  const dt = 1.0 / steps;
  const sqrtDt = Math.sqrt(dt);
  const vol = 0.01;
  const ewmaAlpha = 0.06;
  let ewmaSigma = vol;

  for (let e = 0; e < episodes; e++) {
    let fairValue = initialPrice;
    let staleMid = initialPrice;
    let prevFairValue = initialPrice;
    const inventories = new Float64Array([initialInventory, initialInventory, initialInventory]);
    const pnls = new Float64Array([0.0, 0.0, 0.0]);
    const peakPnLs = new Float64Array([0.0, 0.0, 0.0]);
    const fillPrices = [new Array<number>(), new Array<number>(), new Array<number>()];
    const fillSides = [new Array<number>(), new Array<number>(), new Array<number>()];
    const fillTimes = [new Array<number>(), new Array<number>(), new Array<number>()];
    const midPrices = new Float64Array(steps);

    for (let t = 0; t < steps; t++) {
      const tau = t / steps;

      const jump = prng.next() < informedProb ? prng.nextGaussian() * jumpVol : 0.0;
      const diffusion = prng.nextGaussian() * vol * sqrtDt;
      fairValue *= Math.exp(diffusion + jump);

      const ret = Math.log(fairValue / prevFairValue);
      ewmaSigma = Math.sqrt(ewmaAlpha * ret * ret + (1 - ewmaAlpha) * ewmaSigma * ewmaSigma);
      prevFairValue = fairValue;

      midPrices[t] = fairValue;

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
          const sigmaUsed = ewmaSigma;
          const skew = inventories[s] * riskAversion * sigmaUsed * sigmaUsed * (1 - tau + 0.1);
          bid = quoteMid - baseSpread / 2 - skew;
          ask = quoteMid + baseSpread / 2 - skew;
        } else {
          quoteMid = fairValue;
          const ofi = cancelLatencyBuffers[s].getDelayed(cancelLatencyTicks);
          const toxicity = Math.abs(ofi) * informedProb * 5;
          const adjSpread = baseSpread * (1 + toxicity * 4);
          const sigmaUsed = ewmaSigma;
          const skew = -inventories[s] * riskAversion * sigmaUsed * sigmaUsed * (1 - tau + 0.1) * (1 + toxicity * 0.5);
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

          const makerFee = makerFeeBps * 1e-4;
          pnls[s] += makerFee * fillPrice;

          inventories[s] += fill;

          fillPrices[s].push(fillPrice);
          fillSides[s].push(fill);
          fillTimes[s].push(t);
        }

        if (Math.abs(inventories[s]) > maxInventory && fill === 0) {
          const unwindFill = -Math.sign(inventories[s]);
          const unwindPrice = unwindFill === 1 ? bid : ask;
          const takerFee = takerFeeBps * 1e-4;
          if (unwindFill === 1) {
            pnls[s] += quoteMid - unwindPrice - takerFee * unwindPrice;
          } else {
            pnls[s] += unwindPrice - quoteMid - takerFee * unwindPrice;
          }
          inventories[s] += unwindFill;
        }

        if (s === 2 && fill !== 0) {
          ofiBuffers[s].push(fill * (isInformed ? 1 : 0));
          cancelLatencyBuffers[s].push(fill * (isInformed ? 1 : 0));
        } else if (s === 2) {
          ofiBuffers[s].push(0);
          cancelLatencyBuffers[s].push(0);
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

        const nFills = fillTimes[s].length;
        if (nFills > 0) {
          totalFills[s] += nFills;
          let markoutSum = 0;
          for (let i = 0; i < nFills; i++) {
            const ft = fillTimes[s][i];
            const markoutIdx = Math.min(ft + 5, steps - 1);
            const side = fillSides[s][i];
            const fp = fillPrices[s][i];
            const futureMid = midPrices[markoutIdx];
            markoutSum += side * (futureMid - fp);
          }
          totalMarkout5[s] += markoutSum;
        }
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
    const fillRatePct = totalFills[s] > 0 ? (totalFills[s] / (episodes * steps)) * 100 : 0;
    const markout5Tick = totalFills[s] > 0 ? totalMarkout5[s] / totalFills[s] : 0;

    kpis[strategyNames[s]] = {
      meanPnL: mean,
      sharpe,
      maxDrawdown: maxDD,
      adverseSelectionLossPct: adverseLossPct,
      ruinProb,
      fillRatePct,
      markout5Tick,
      parityVerified: false,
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
    parityDiff: 0,
  };
}

export function runHistoricalReplay(params: HistoricalReplayParams): HistoricalReplayResult {
  const { timestamps, midPrices, signedOrderFlow, riskAversion, baseSpread, initialInventory, cancelLatencyTicks, maxInventory, makerFeeBps, takerFeeBps } = params;
  const n_ticks = midPrices.length;

  const pnls = [0.0, 0.0, 0.0];
  const inventories = [initialInventory, initialInventory, initialInventory];
  const peak_pnls = [0.0, 0.0, 0.0];
  const min_pnls = [Infinity, Infinity, Infinity];
  const max_pnls = [-Infinity, -Infinity, -Infinity];
  const sum_sq_pnls = [0.0, 0.0, 0.0];

  const sumFills = [0, 0, 0];
  const sumMarkout5 = [0.0, 0.0, 0.0];
  const sumMarkout5Sq = [0.0, 0.0, 0.0];
  const fillPrices = [new Array<number>(), new Array<number>(), new Array<number>()];
  const fillSides = [new Array<number>(), new Array<number>(), new Array<number>()];
  const fillTimes = [new Array<number>(), new Array<number>(), new Array<number>()];

  const windowSize = 20;
  const ofiBuffers = [
    new RingBuffer(windowSize),
    new RingBuffer(windowSize),
    new RingBuffer(windowSize)
  ];
  const cancelLatencyBuffers = [
    new CancelLatencyBuffer(Math.max(cancelLatencyTicks, 1) + 1),
    new CancelLatencyBuffer(Math.max(cancelLatencyTicks, 1) + 1),
    new CancelLatencyBuffer(Math.max(cancelLatencyTicks, 1) + 1),
  ];

  const ewmaAlpha = 0.06;
  let ewmaSigma = 0.01;

  const pnlPaths = new Float64Array(3 * n_ticks);
  const inventoryPaths = new Float64Array(3 * n_ticks);
  const toxicFillIncidence = new Float64Array(n_ticks);

  for (let t = 0; t < n_ticks; t++) {
    const fair_value = midPrices[t];
    const ofi_tick = signedOrderFlow[t];

    if (t > 0) {
      const ret = Math.log(fair_value / midPrices[t - 1]);
      ewmaSigma = Math.sqrt(ewmaAlpha * ret * ret + (1 - ewmaAlpha) * ewmaSigma * ewmaSigma);
    }

    for (let s = 0; s < 3; s++) {
      let bid: number;
      let ask: number;
      let quote_mid: number;

      if (s === 0) {
        quote_mid = fair_value;
        bid = quote_mid - baseSpread / 2;
        ask = quote_mid + baseSpread / 2;
      } else if (s === 1) {
        quote_mid = fair_value;
        const sigmaUsed = ewmaSigma;
        const tau = t / n_ticks;
        const skew = inventories[s] * riskAversion * sigmaUsed * sigmaUsed * (1 - tau + 0.1);
        bid = quote_mid - baseSpread / 2 - skew;
        ask = quote_mid + baseSpread / 2 - skew;
      } else {
        quote_mid = fair_value;
        const ofi = cancelLatencyBuffers[s].getDelayed(cancelLatencyTicks);
        const toxicity = Math.abs(ofi) * 5;
        const adjSpread = baseSpread * (1 + toxicity * 4);
        const sigmaUsed = ewmaSigma;
        const tau = t / n_ticks;
        const skew = -inventories[s] * riskAversion * sigmaUsed * sigmaUsed * (1 - tau + 0.1) * (1 + toxicity * 0.5);
        bid = quote_mid - adjSpread / 2 + skew;
        ask = quote_mid + adjSpread / 2 + skew;
      }

      let fill = 0;
      let fill_price = 0;
      let adverse_loss = 0;

      if (ofi_tick > 0) {
        if (fair_value > ask + 1e-10) {
          fill = -1;
          fill_price = ask;
          adverse_loss = fair_value - ask;
        }
      } else if (ofi_tick < 0) {
        if (fair_value < bid - 1e-10) {
          fill = 1;
          fill_price = bid;
          adverse_loss = bid - fair_value;
        }
      } else {
        const trade_dir = t % 2 === 0 ? 1 : -1;
        if (trade_dir === 1) {
          fill = 1;
          fill_price = bid;
        } else {
          fill = -1;
          fill_price = ask;
        }
      }

      if (fill !== 0) {
        if (fill === 1) {
          pnls[s] += quote_mid - fill_price;
        } else {
          pnls[s] += fill_price - quote_mid;
        }
        pnls[s] -= adverse_loss;

        const makerFee = makerFeeBps * 1e-4;
        pnls[s] += makerFee * fill_price;

        inventories[s] += fill;

        fillPrices[s].push(fill_price);
        fillSides[s].push(fill);
        fillTimes[s].push(t);
      }

      if (Math.abs(inventories[s]) > maxInventory && fill === 0) {
        const unwindFill = -Math.sign(inventories[s]);
        const unwindPrice = unwindFill === 1 ? bid : ask;
        const takerFee = takerFeeBps * 1e-4;
        if (unwindFill === 1) {
          pnls[s] += quote_mid - unwindPrice - takerFee * unwindPrice;
        } else {
          pnls[s] += unwindPrice - quote_mid - takerFee * unwindPrice;
        }
        inventories[s] += unwindFill;
      }

      if (s === 2 && fill !== 0) {
        ofiBuffers[s].push(fill * (ofi_tick !== 0 ? 1 : 0));
        cancelLatencyBuffers[s].push(fill * (ofi_tick !== 0 ? 1 : 0));
      } else if (s === 2) {
        ofiBuffers[s].push(0);
        cancelLatencyBuffers[s].push(0);
      }

      const idx = s * n_ticks + t;
      pnlPaths[idx] = pnls[s];
      inventoryPaths[idx] = inventories[s];
      if (fill !== 0 && ofi_tick !== 0) {
        toxicFillIncidence[t] += 1;
      }

      if (pnls[s] > peak_pnls[s]) peak_pnls[s] = pnls[s];
      if (pnls[s] < min_pnls[s]) min_pnls[s] = pnls[s];
      if (pnls[s] > max_pnls[s]) max_pnls[s] = pnls[s];
    }
  }

  const kpis: StrategyKPIs = { naive: {} as KPI, avellanedaStoikov: {} as KPI, ofiAdaptive: {} as KPI };
  const strategyNames = ['naive', 'avellanedaStoikov', 'ofiAdaptive'] as const;

  for (let s = 0; s < 3; s++) {
    const mean = pnls[s];
    const max_dd = max_pnls[s] - min_pnls[s];
    const adverse_loss_pct = max_pnls[s] !== 0 ? ((max_pnls[s] - mean) / Math.abs(max_pnls[s])) * 100 : 0;
    const ruin_prob = min_pnls[s] < -1000 ? 1.0 : 0.0;
    const sharpe = 0;

    const nFills = fillTimes[s].length;
    let fillRatePct = 0;
    let markout5Tick = 0;
    if (nFills > 0) {
      fillRatePct = (nFills / n_ticks) * 100;
      let markoutSum = 0;
      for (let i = 0; i < nFills; i++) {
        const ft = fillTimes[s][i];
        const markoutIdx = Math.min(ft + 5, n_ticks - 1);
        const side = fillSides[s][i];
        const fp = fillPrices[s][i];
        const futureMid = midPrices[markoutIdx];
        markoutSum += side * (futureMid - fp);
      }
      markout5Tick = markoutSum / nFills;
    }

    kpis[strategyNames[s]] = {
      meanPnL: mean,
      sharpe,
      maxDrawdown: max_dd,
      adverseSelectionLossPct: adverse_loss_pct,
      ruinProb: ruin_prob,
      fillRatePct,
      markout5Tick,
      parityVerified: false,
    };
  }

  return {
    kpis,
    pnlPaths,
    inventoryPaths,
    toxicFillIncidence,
    timestamps: new Float64Array(timestamps),
    executionTimeMs: 0,
    parityDiff: 0,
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
    cancelLatencyTicks: 1,
    maxInventory: 100,
    makerFeeBps: -0.5,
    takerFeeBps: 5.0,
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
