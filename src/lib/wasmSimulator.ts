import { SimParams, SimResult, StrategyKPIs, HistoricalReplayParams, HistoricalReplayResult } from './simulator';

interface WasmModule {
  _run_simulation: (
    episodes: number, steps: number, informed_prob: number, jump_vol: number,
    risk_aversion: number, base_spread: number, initial_price: number,
    initial_inventory: number, seed: number, cancel_latency_ticks: number,
    max_inventory: number, maker_fee_bps: number, taker_fee_bps: number,
    mean_pnl_paths: number, mean_inventory_paths: number,
    toxic_fill_incidence: number,
    kpi_mean_pnl: number, kpi_sharpe: number, kpi_max_dd: number,
    kpi_adverse_loss_pct: number, kpi_ruin_prob: number,
    kpi_fill_rate_pct: number, kpi_markout_5_tick: number,
    kpi_parity_verified: number,
    execution_time_ms: number
  ) => void;
  _run_historical_replay: (
    n_ticks: number,
    prices: number, signed_flows: number,
    risk_aversion: number, base_spread: number, initial_inventory: number,
    cancel_latency_ticks: number, max_inventory: number,
    maker_fee_bps: number, taker_fee_bps: number,
    pnl_paths: number, inventory_paths: number, toxic_fill_incidence: number,
    kpi_mean_pnl: number, kpi_sharpe: number, kpi_max_dd: number,
    kpi_adverse_loss_pct: number, kpi_ruin_prob: number,
    kpi_fill_rate_pct: number, kpi_markout_5_tick: number,
    kpi_parity_verified: number,
    execution_time_ms: number
  ) => void;
  _malloc: (size: number) => number;
  _free: (ptr: number) => void;
  HEAPF64: Float64Array;
}

let wasmModuleCache: WasmModule | null = null;
let wasmLoadPromise: Promise<WasmModule> | null = null;
let wasmLoadFailed = false;

function timeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`${label} timeout after ${ms}ms`)), ms)
    ),
  ]);
}

function loadScript(src: string): Promise<void> {
  return new Promise((resolve, reject) => {
    if (typeof window !== 'undefined' && (window as any).createSimModule) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load ${src}`));
    document.head.appendChild(script);
  });
}

async function loadWasmModule(): Promise<WasmModule> {
  if (wasmModuleCache) return wasmModuleCache;
  if (wasmLoadFailed) throw new Error('WASM previously failed to load');
  if (wasmLoadPromise) return wasmLoadPromise;

  wasmLoadPromise = (async () => {
    try {
      await loadScript('/sim_wasm.js');

      const createSimModule = (window as any).createSimModule;
      if (typeof createSimModule !== 'function') {
        throw new Error('createSimModule not found on window');
      }

      const Module = await timeout(
        createSimModule(),
        3000,
        'WASM init'
      );

      const M = Module as unknown as WasmModule;
      const mod: WasmModule = {
        _run_simulation: M._run_simulation,
        _run_historical_replay: M._run_historical_replay,
        _malloc: M._malloc,
        _free: M._free,
        HEAPF64: M.HEAPF64,
      };

      wasmModuleCache = mod;
      return mod;
    } catch (err) {
      wasmLoadFailed = true;
      wasmLoadPromise = null;
      throw err;
    }
  })();

  return wasmLoadPromise;
}

export async function runWasmSimulation(params: SimParams): Promise<SimResult> {
  const mod = await timeout(loadWasmModule(), 3000, 'WASM load');

  const { episodes, steps, informedProb, jumpVol, riskAversion, baseSpread, initialPrice, initialInventory, seed, cancelLatencyTicks, maxInventory, makerFeeBps, takerFeeBps } = params;

  const meanPnLPathsSize = 3 * steps;
  const meanInventoryPathsSize = 3 * steps;
  const toxicFillIncidenceSize = steps;

  const meanPnLPathsPtr = mod._malloc(meanPnLPathsSize * 8);
  const meanInventoryPathsPtr = mod._malloc(meanInventoryPathsSize * 8);
  const toxicFillIncidencePtr = mod._malloc(toxicFillIncidenceSize * 8);

  const kpiMeanPnLPtr = mod._malloc(3 * 8);
  const kpiSharpePtr = mod._malloc(3 * 8);
  const kpiMaxDDPtr = mod._malloc(3 * 8);
  const kpiAdverseLossPctPtr = mod._malloc(3 * 8);
  const kpiRuinProbPtr = mod._malloc(3 * 8);
  const kpiFillRatePctPtr = mod._malloc(3 * 8);
  const kpiMarkout5TickPtr = mod._malloc(3 * 8);
  const kpiParityVerifiedPtr = mod._malloc(3 * 8);
  const executionTimeMsPtr = mod._malloc(4);

  try {
    await timeout(
      new Promise<void>((resolve, reject) => {
        try {
          mod._run_simulation(
            episodes, steps, informedProb, jumpVol, riskAversion, baseSpread,
            initialPrice, initialInventory, seed, cancelLatencyTicks, maxInventory,
            makerFeeBps, takerFeeBps,
            meanPnLPathsPtr, meanInventoryPathsPtr, toxicFillIncidencePtr,
            kpiMeanPnLPtr, kpiSharpePtr, kpiMaxDDPtr, kpiAdverseLossPctPtr, kpiRuinProbPtr,
            kpiFillRatePctPtr, kpiMarkout5TickPtr, kpiParityVerifiedPtr,
            executionTimeMsPtr
          );
          resolve();
        } catch (err) {
          reject(err);
        }
      }),
      3000,
      'WASM simulation'
    );

    const meanPnLPaths = new Float64Array(mod.HEAPF64.buffer, meanPnLPathsPtr, meanPnLPathsSize);
    const meanInventoryPaths = new Float64Array(mod.HEAPF64.buffer, meanInventoryPathsPtr, meanInventoryPathsSize);
    const toxicFillIncidence = new Float64Array(mod.HEAPF64.buffer, toxicFillIncidencePtr, toxicFillIncidenceSize);

    const kpiMeanPnL = new Float64Array(mod.HEAPF64.buffer, kpiMeanPnLPtr, 3);
    const kpiSharpe = new Float64Array(mod.HEAPF64.buffer, kpiSharpePtr, 3);
    const kpiMaxDD = new Float64Array(mod.HEAPF64.buffer, kpiMaxDDPtr, 3);
    const kpiAdverseLossPct = new Float64Array(mod.HEAPF64.buffer, kpiAdverseLossPctPtr, 3);
    const kpiRuinProb = new Float64Array(mod.HEAPF64.buffer, kpiRuinProbPtr, 3);
    const kpiFillRatePct = new Float64Array(mod.HEAPF64.buffer, kpiFillRatePctPtr, 3);
    const kpiMarkout5Tick = new Float64Array(mod.HEAPF64.buffer, kpiMarkout5TickPtr, 3);
    const kpiParityVerified = new Float64Array(mod.HEAPF64.buffer, kpiParityVerifiedPtr, 3);
    const executionTimeMsView = new Int32Array(mod.HEAPF64.buffer, executionTimeMsPtr, 1);

    const kpis: StrategyKPIs = {
      naive: { meanPnL: kpiMeanPnL[0], sharpe: kpiSharpe[0], maxDrawdown: kpiMaxDD[0], adverseSelectionLossPct: kpiAdverseLossPct[0], ruinProb: kpiRuinProb[0], fillRatePct: kpiFillRatePct[0], markout5Tick: kpiMarkout5Tick[0], parityVerified: kpiParityVerified[0] > 0 },
      avellanedaStoikov: { meanPnL: kpiMeanPnL[1], sharpe: kpiSharpe[1], maxDrawdown: kpiMaxDD[1], adverseSelectionLossPct: kpiAdverseLossPct[1], ruinProb: kpiRuinProb[1], fillRatePct: kpiFillRatePct[1], markout5Tick: kpiMarkout5Tick[1], parityVerified: kpiParityVerified[1] > 0 },
      ofiAdaptive: { meanPnL: kpiMeanPnL[2], sharpe: kpiSharpe[2], maxDrawdown: kpiMaxDD[2], adverseSelectionLossPct: kpiAdverseLossPct[2], ruinProb: kpiRuinProb[2], fillRatePct: kpiFillRatePct[2], markout5Tick: kpiMarkout5Tick[2], parityVerified: kpiParityVerified[2] > 0 }
    };

    return {
      kpis,
      meanPnLPaths: new Float64Array(meanPnLPaths),
      meanInventoryPaths: new Float64Array(meanInventoryPaths),
      toxicFillIncidence: new Float64Array(toxicFillIncidence),
      executionTimeMs: executionTimeMsView[0],
      parityDiff: 0,
    };
  } finally {
    mod._free(meanPnLPathsPtr);
    mod._free(meanInventoryPathsPtr);
    mod._free(toxicFillIncidencePtr);
    mod._free(kpiMeanPnLPtr);
    mod._free(kpiSharpePtr);
    mod._free(kpiMaxDDPtr);
    mod._free(kpiAdverseLossPctPtr);
    mod._free(kpiRuinProbPtr);
    mod._free(kpiFillRatePctPtr);
    mod._free(kpiMarkout5TickPtr);
    mod._free(kpiParityVerifiedPtr);
    mod._free(executionTimeMsPtr);
  }
}

export async function runHistoricalReplayWasm(params: HistoricalReplayParams): Promise<HistoricalReplayResult> {
  const mod = await timeout(loadWasmModule(), 3000, 'WASM load');

  const { timestamps, midPrices, signedOrderFlow, riskAversion, baseSpread, initialInventory, cancelLatencyTicks, maxInventory, makerFeeBps, takerFeeBps } = params;
  const n_ticks = midPrices.length;

  if (n_ticks <= 0) {
    throw new Error('Historical replay requires n_ticks > 0');
  }

  const pricesPtr = mod._malloc(n_ticks * 8);
  const signedFlowsPtr = mod._malloc(n_ticks * 8);
  const pnlPathsPtr = mod._malloc(3 * n_ticks * 8);
  const inventoryPathsPtr = mod._malloc(3 * n_ticks * 8);
  const toxicFillIncidencePtr = mod._malloc(n_ticks * 8);

  const kpiMeanPnLPtr = mod._malloc(3 * 8);
  const kpiSharpePtr = mod._malloc(3 * 8);
  const kpiMaxDDPtr = mod._malloc(3 * 8);
  const kpiAdverseLossPctPtr = mod._malloc(3 * 8);
  const kpiRuinProbPtr = mod._malloc(3 * 8);
  const kpiFillRatePctPtr = mod._malloc(3 * 8);
  const kpiMarkout5TickPtr = mod._malloc(3 * 8);
  const kpiParityVerifiedPtr = mod._malloc(3 * 8);
  const executionTimeMsPtr = mod._malloc(4);

  try {
    const pricesView = new Float64Array(mod.HEAPF64.buffer, pricesPtr, n_ticks);
    const signedFlowsView = new Float64Array(mod.HEAPF64.buffer, signedFlowsPtr, n_ticks);
    pricesView.set(midPrices);
    signedFlowsView.set(signedOrderFlow);

    await timeout(
      new Promise<void>((resolve, reject) => {
        try {
          mod._run_historical_replay(
            n_ticks,
            pricesPtr, signedFlowsPtr,
            riskAversion, baseSpread, initialInventory,
            cancelLatencyTicks, maxInventory, makerFeeBps, takerFeeBps,
            pnlPathsPtr, inventoryPathsPtr, toxicFillIncidencePtr,
            kpiMeanPnLPtr, kpiSharpePtr, kpiMaxDDPtr, kpiAdverseLossPctPtr, kpiRuinProbPtr,
            kpiFillRatePctPtr, kpiMarkout5TickPtr, kpiParityVerifiedPtr,
            executionTimeMsPtr
          );
          resolve();
        } catch (err) {
          reject(err);
        }
      }),
      3000,
      'WASM historical replay'
    );

    const pnlPaths = new Float64Array(mod.HEAPF64.buffer, pnlPathsPtr, 3 * n_ticks);
    const inventoryPaths = new Float64Array(mod.HEAPF64.buffer, inventoryPathsPtr, 3 * n_ticks);
    const toxicFillIncidence = new Float64Array(mod.HEAPF64.buffer, toxicFillIncidencePtr, n_ticks);

    const kpiMeanPnL = new Float64Array(mod.HEAPF64.buffer, kpiMeanPnLPtr, 3);
    const kpiSharpe = new Float64Array(mod.HEAPF64.buffer, kpiSharpePtr, 3);
    const kpiMaxDD = new Float64Array(mod.HEAPF64.buffer, kpiMaxDDPtr, 3);
    const kpiAdverseLossPct = new Float64Array(mod.HEAPF64.buffer, kpiAdverseLossPctPtr, 3);
    const kpiRuinProb = new Float64Array(mod.HEAPF64.buffer, kpiRuinProbPtr, 3);
    const kpiFillRatePct = new Float64Array(mod.HEAPF64.buffer, kpiFillRatePctPtr, 3);
    const kpiMarkout5Tick = new Float64Array(mod.HEAPF64.buffer, kpiMarkout5TickPtr, 3);
    const kpiParityVerified = new Float64Array(mod.HEAPF64.buffer, kpiParityVerifiedPtr, 3);
    const executionTimeMsView = new Int32Array(mod.HEAPF64.buffer, executionTimeMsPtr, 1);

    const kpis: StrategyKPIs = {
      naive: { meanPnL: kpiMeanPnL[0], sharpe: kpiSharpe[0], maxDrawdown: kpiMaxDD[0], adverseSelectionLossPct: kpiAdverseLossPct[0], ruinProb: kpiRuinProb[0], fillRatePct: kpiFillRatePct[0], markout5Tick: kpiMarkout5Tick[0], parityVerified: kpiParityVerified[0] > 0 },
      avellanedaStoikov: { meanPnL: kpiMeanPnL[1], sharpe: kpiSharpe[1], maxDrawdown: kpiMaxDD[1], adverseSelectionLossPct: kpiAdverseLossPct[1], ruinProb: kpiRuinProb[1], fillRatePct: kpiFillRatePct[1], markout5Tick: kpiMarkout5Tick[1], parityVerified: kpiParityVerified[1] > 0 },
      ofiAdaptive: { meanPnL: kpiMeanPnL[2], sharpe: kpiSharpe[2], maxDrawdown: kpiMaxDD[2], adverseSelectionLossPct: kpiAdverseLossPct[2], ruinProb: kpiRuinProb[2], fillRatePct: kpiFillRatePct[2], markout5Tick: kpiMarkout5Tick[2], parityVerified: kpiParityVerified[2] > 0 }
    };

    return {
      kpis,
      pnlPaths: new Float64Array(pnlPaths),
      inventoryPaths: new Float64Array(inventoryPaths),
      toxicFillIncidence: new Float64Array(toxicFillIncidence),
      timestamps: new Float64Array(timestamps),
      executionTimeMs: executionTimeMsView[0],
      parityDiff: 0,
    };
  } finally {
    mod._free(pricesPtr);
    mod._free(signedFlowsPtr);
    mod._free(pnlPathsPtr);
    mod._free(inventoryPathsPtr);
    mod._free(toxicFillIncidencePtr);
    mod._free(kpiMeanPnLPtr);
    mod._free(kpiSharpePtr);
    mod._free(kpiMaxDDPtr);
    mod._free(kpiAdverseLossPctPtr);
    mod._free(kpiRuinProbPtr);
    mod._free(kpiFillRatePctPtr);
    mod._free(kpiMarkout5TickPtr);
    mod._free(kpiParityVerifiedPtr);
    mod._free(executionTimeMsPtr);
  }
}

export function isWasmSupported(): boolean {
  return typeof WebAssembly !== 'undefined' && typeof performance !== 'undefined';
}

export function resetWasmState(): void {
  wasmModuleCache = null;
  wasmLoadPromise = null;
  wasmLoadFailed = false;
}