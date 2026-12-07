import { HistoricalReplayParams, HistoricalReplayResult, StrategyKPIs, KPI } from './simulator';

interface DatasetInfo {
  id: string;
  label: string;
  description: string;
  symbol: string;
  n_ticks: number;
}

export const DATASETS: DatasetInfo[] = [
  {
    id: 'btc_crash_replay',
    label: 'BTC-USDT Volatility Cascade',
    description: 'Bitcoin crash replay with extreme volatility and toxic order flow',
    symbol: 'BTCUSDT',
    n_ticks: 2500
  },
  {
    id: 'eth_flash_liquidity',
    label: 'ETH-USDT Flash Liquidity Shock',
    description: 'Ethereum asymmetric liquidity shock with rapid spread widening',
    symbol: 'ETHUSDT',
    n_ticks: 2500
  }
];

function createMulberry32(seed: number) {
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
    if (hasSpare) { hasSpare = false; return spare; }
    hasSpare = true;
    const u1 = Math.max(nextFloat(), 1e-12);
    const u2 = nextFloat();
    const mag = Math.sqrt(-2.0 * Math.log(u1));
    spare = mag * Math.cos(2.0 * Math.PI * u2);
    return mag * Math.sin(2.0 * Math.PI * u2);
  };
  return { nextFloat, nextGaussian };
}

function generateBTCCrashReplay(): HistoricalReplayParams {
  const timestamps: number[] = [];
  const midPrices: number[] = [];
  const signedOrderFlow: number[] = [];

  const prng = createMulberry32(42);
  let currentPrice = 50000;
  let currentTime = 1667952000000;
  let hawkesLambda = 0.1;

  for (let i = 0; i < 2500; i++) {
    const dt = 1.0 + prng.nextGaussian() * 0.1;
    currentTime += Math.floor(dt * 100);

    hawkesLambda = Math.max(0.01, hawkesLambda * Math.exp(-0.3 * dt) + 0.5 * Math.abs(signedOrderFlow[i - 1] || 0));

    const jump = prng.nextFloat() < 0.15 ? prng.nextGaussian() * 0.05 : 0;
    const diffusion = prng.nextGaussian() * 0.02;
    currentPrice *= Math.exp(diffusion + jump - 0.5 * 0.02 * 0.02 * dt);
    currentPrice = Math.max(currentPrice, 25000);

    let ofi = prng.nextGaussian() * hawkesLambda * 100;
    if (prng.nextFloat() < 0.3) ofi *= 3.0;

    timestamps.push(currentTime);
    midPrices.push(currentPrice);
    signedOrderFlow.push(ofi);
  }

  return {
    timestamps,
    midPrices,
    signedOrderFlow,
    riskAversion: 1.0,
    baseSpread: 0.0001,
    initialInventory: 0,
    cancelLatencyTicks: 1,
    maxInventory: 100,
    makerFeeBps: -0.5,
    takerFeeBps: 5.0,
  };
}

function generateETHFlashLiquidity(): HistoricalReplayParams {
  const timestamps: number[] = [];
  const midPrices: number[] = [];
  const signedOrderFlow: number[] = [];

  const prng = createMulberry32(43);
  let currentPrice = 3000;
  let currentTime = 1668038400000;
  let liquidityRegime = 0;
  let regimeTimer = 0;

  for (let i = 0; i < 2500; i++) {
    const dt = 1.0 + prng.nextGaussian() * 0.1;
    currentTime += Math.floor(dt * 100);

    regimeTimer--;
    if (regimeTimer <= 0 && prng.nextFloat() < 0.005) {
      liquidityRegime = 1 - liquidityRegime;
      regimeTimer = Math.floor(200 + prng.nextFloat() * 300);
    }

    const jump = prng.nextFloat() < 0.1 ? prng.nextGaussian() * 0.03 : 0;
    const diffusion = prng.nextGaussian() * 0.015;
    currentPrice *= Math.exp(diffusion + jump - 0.5 * 0.015 * 0.015 * dt);
    currentPrice = Math.max(currentPrice, 1800);

    let ofi: number;
    if (liquidityRegime === 1) {
      ofi = prng.nextGaussian() * 500;
      if (prng.nextFloat() < 0.7) ofi = -Math.abs(ofi) * 2.0;
    } else {
      ofi = prng.nextGaussian() * 50;
    }

    timestamps.push(currentTime);
    midPrices.push(currentPrice);
    signedOrderFlow.push(ofi);
  }

  return {
    timestamps,
    midPrices,
    signedOrderFlow,
    riskAversion: 1.0,
    baseSpread: 0.0001,
    initialInventory: 0,
    cancelLatencyTicks: 1,
    maxInventory: 100,
    makerFeeBps: -0.5,
    takerFeeBps: 5.0,
  };
}

const EMBEDDED_DATASETS: Record<string, HistoricalReplayParams> = {
  btc_crash_replay: generateBTCCrashReplay(),
  eth_flash_liquidity: generateETHFlashLiquidity()
};

export async function loadDataset(datasetId: string): Promise<HistoricalReplayParams | null> {
  if (EMBEDDED_DATASETS[datasetId]) {
    return EMBEDDED_DATASETS[datasetId];
  }
  return null;
}

export function runHistoricalReplay(params: HistoricalReplayParams): HistoricalReplayResult {
  const { timestamps, midPrices, signedOrderFlow, riskAversion, baseSpread, initialInventory, cancelLatencyTicks, maxInventory, makerFeeBps, takerFeeBps } = params;
  const n_ticks = midPrices.length;

  if (n_ticks === 0) {
    throw new Error('Historical replay requires n_ticks > 0');
  }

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
    { buffer: new Float64Array(windowSize), size: windowSize, head: 0, count: 0, sum: 0.0,
      push(value: number) {
        if (this.count === this.size) this.sum -= this.buffer[this.head];
        else this.count++;
        this.buffer[this.head] = value;
        this.sum += value;
        this.head = (this.head + 1) % this.size;
      },
      mean() { return this.count === 0 ? 0.0 : this.sum / this.count; }
    },
    { buffer: new Float64Array(windowSize), size: windowSize, head: 0, count: 0, sum: 0.0,
      push(value: number) {
        if (this.count === this.size) this.sum -= this.buffer[this.head];
        else this.count++;
        this.buffer[this.head] = value;
        this.sum += value;
        this.head = (this.head + 1) % this.size;
      },
      mean() { return this.count === 0 ? 0.0 : this.sum / this.count; }
    },
    { buffer: new Float64Array(windowSize), size: windowSize, head: 0, count: 0, sum: 0.0,
      push(value: number) {
        if (this.count === this.size) this.sum -= this.buffer[this.head];
        else this.count++;
        this.buffer[this.head] = value;
        this.sum += value;
        this.head = (this.head + 1) % this.size;
      },
      mean() { return this.count === 0 ? 0.0 : this.sum / this.count; }
    }
  ];

  const cancelLatencyBuffers = [
    { buffer: new Float64Array(Math.max(cancelLatencyTicks, 1) + 1), size: Math.max(cancelLatencyTicks, 1) + 1, head: 0, count: 0,
      push(value: number) {
        this.buffer[this.head] = value;
        this.head = (this.head + 1) % this.size;
        if (this.count < this.size) this.count++;
      },
      getDelayed(delay: number) {
        if (delay <= 0 || this.count === 0) return this.buffer[(this.head - 1 + this.size) % this.size];
        const idx = (this.head - 1 - delay + this.size) % this.size;
        if (delay >= this.count) return this.buffer[(this.head - this.count + this.size) % this.size];
        return this.buffer[idx];
      }
    },
    { buffer: new Float64Array(Math.max(cancelLatencyTicks, 1) + 1), size: Math.max(cancelLatencyTicks, 1) + 1, head: 0, count: 0,
      push(value: number) {
        this.buffer[this.head] = value;
        this.head = (this.head + 1) % this.size;
        if (this.count < this.size) this.count++;
      },
      getDelayed(delay: number) {
        if (delay <= 0 || this.count === 0) return this.buffer[(this.head - 1 + this.size) % this.size];
        const idx = (this.head - 1 - delay + this.size) % this.size;
        if (delay >= this.count) return this.buffer[(this.head - this.count + this.size) % this.size];
        return this.buffer[idx];
      }
    },
    { buffer: new Float64Array(Math.max(cancelLatencyTicks, 1) + 1), size: Math.max(cancelLatencyTicks, 1) + 1, head: 0, count: 0,
      push(value: number) {
        this.buffer[this.head] = value;
        this.head = (this.head + 1) % this.size;
        if (this.count < this.size) this.count++;
      },
      getDelayed(delay: number) {
        if (delay <= 0 || this.count === 0) return this.buffer[(this.head - 1 + this.size) % this.size];
        const idx = (this.head - 1 - delay + this.size) % this.size;
        if (delay >= this.count) return this.buffer[(this.head - this.count + this.size) % this.size];
        return this.buffer[idx];
      }
    }
  ];

  const ewmaAlpha = 0.06;
  let ewmaSigma = 0.01;

  const makerFee = makerFeeBps * 1e-4;
  const takerFee = takerFeeBps * 1e-4;

  const pnlPaths = new Float64Array(3 * n_ticks);
  const inventoryPaths = new Float64Array(3 * n_ticks);
  const toxicFillIncidence = new Float64Array(n_ticks);

  for (let t = 0; t < n_ticks; t++) {
    const fair_value = midPrices[t];
    const ofi_tick = signedOrderFlow[t];
    const prev_price = t > 0 ? midPrices[t - 1] : fair_value;

    if (t > 0) {
      const ret = Math.log(fair_value / midPrices[t - 1]);
      ewmaSigma = Math.sqrt(ewmaAlpha * ret * ret + (1 - ewmaAlpha) * ewmaSigma * ewmaSigma);
    }

    for (let s = 0; s < 3; s++) {
      let bid: number;
      let ask: number;
      let quote_mid: number;

      if (s === 0) {
        quote_mid = prev_price;
        const halfSpread = quote_mid * baseSpread / 2;
        bid = quote_mid - halfSpread;
        ask = quote_mid + halfSpread;
      } else if (s === 1) {
        quote_mid = prev_price;
        const sigmaUsed = ewmaSigma;
        const tau = t / n_ticks;
        const skew = inventories[s] * riskAversion * sigmaUsed * sigmaUsed * (1 - tau + 0.1);
        const halfSpread = quote_mid * baseSpread / 2;
        bid = quote_mid - halfSpread - skew;
        ask = quote_mid + halfSpread - skew;
      } else {
        quote_mid = prev_price;
        const ofi = cancelLatencyBuffers[s].getDelayed(cancelLatencyTicks);
        const toxicity = Math.abs(ofi) * 5;
        const adjSpread = quote_mid * baseSpread * (1 + toxicity * 4);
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
        pnls[s] += makerFee * fill_price;

        inventories[s] += fill;

        fillPrices[s].push(fill_price);
        fillSides[s].push(fill);
        fillTimes[s].push(t);
      }

      if (Math.abs(inventories[s]) > maxInventory && fill === 0) {
        const unwindFill = -Math.sign(inventories[s]);
        const unwindPrice = unwindFill === 1 ? bid : ask;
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