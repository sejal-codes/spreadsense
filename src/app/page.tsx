'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { ParameterControls } from '@/components/ParameterControls';
import { PnLChart } from '@/components/PnLChart';
import { InventoryChart } from '@/components/InventoryChart';
import { KpiTable } from '@/components/KpiTable';
import { SimParams, SimResult, StrategyKPIs, HistoricalReplayParams, HistoricalReplayResult } from '@/lib/simulator';
import { runSimulation, runHistoricalReplay } from '@/lib/simulator';
import { runWasmSimulation, runHistoricalReplayWasm, isWasmSupported } from '@/lib/wasmSimulator';
import { DATASETS, loadDataset } from '@/lib/historicalReplay';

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

type EngineType = 'wasm' | 'typescript';
type ModeType = 'montecarlo' | 'historical';

async function runSim(params: SimParams, engine: EngineType): Promise<{ result: SimResult; elapsed: number }> {
  const startTime = performance.now();
  let simResult: SimResult;
  if (engine === 'wasm') {
    simResult = await runWasmSimulation(params);
  } else {
    simResult = runSimulation(params);
  }
  const elapsed = performance.now() - startTime;
  simResult.executionTimeMs = elapsed;
  return { result: simResult, elapsed };
}

async function runHistorical(params: HistoricalReplayParams, engine: EngineType): Promise<{ result: HistoricalReplayResult; elapsed: number }> {
  const startTime = performance.now();
  let result: HistoricalReplayResult;
  if (engine === 'wasm') {
    result = await runHistoricalReplayWasm(params);
  } else {
    result = runHistoricalReplay(params);
  }
  const elapsed = performance.now() - startTime;
  result.executionTimeMs = elapsed;
  return { result, elapsed };
}

async function runParityCheck(params: SimParams): Promise<number> {
  const [wasmResult, tsResult] = await Promise.all([
    runWasmSimulation(params),
    Promise.resolve(runSimulation(params)),
  ]);
  let maxDiff = 0;
  for (let i = 0; i < wasmResult.meanPnLPaths.length; i++) {
    const diff = Math.abs(wasmResult.meanPnLPaths[i] - tsResult.meanPnLPaths[i]);
    if (diff > maxDiff) maxDiff = diff;
  }
  return maxDiff;
}

function getSteps(result: SimResult | HistoricalReplayResult | null, mode: ModeType, defaultSteps: number): number {
  if (!result) return defaultSteps;
  if (mode === 'montecarlo') {
    const paths = (result as SimResult).meanPnLPaths;
    return paths ? paths.length / 3 : defaultSteps;
  }
  const paths = (result as HistoricalReplayResult).pnlPaths;
  return paths ? paths.length / 3 : defaultSteps;
}

export default function SpreadSenseTerminal() {
  const [params, setParams] = useState<SimParams>(DEFAULT_PARAMS);
  const [result, setResult] = useState<SimResult | HistoricalReplayResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [executionTimeMs, setExecutionTimeMs] = useState(0);
  const [engine, setEngine] = useState<EngineType>('wasm');
  const [speedup, setSpeedup] = useState<number | null>(null);
  const [tsBaseline, setTsBaseline] = useState<number | null>(null);
  const [wasmError, setWasmError] = useState<string | null>(null);
  const [mode, setMode] = useState<ModeType>('montecarlo');
  const [selectedDataset, setSelectedDataset] = useState<string>('btc_crash_replay');
  const [datasetLoading, setDatasetLoading] = useState(false);
  const [parityDiff, setParityDiff] = useState<number | null>(null);
  const [tokenUsage, setTokenUsage] = useState<{ prompt: number; completion: number; total: number } | null>(null);
  const [reasoning, setReasoning] = useState<string>('');
  const [auditStatus, setAuditStatus] = useState<'idle' | 'translating' | 'auditing' | 'error'>('idle');
  const [simError, setSimError] = useState<string | null>(null);
  const isMountedRef = useRef(false);
  const tsBaselineRef = useRef<number | null>(null);

  const executeSimulation = useCallback(async (currentParams: SimParams, currentEngine: EngineType) => {
    try {
      setSimError(null);
      setWasmError(null);
      let { result: simResult, elapsed } = await runSim(currentParams, currentEngine);
      
      if (currentEngine === 'wasm') {
        if (tsBaselineRef.current !== null) {
          const speedupVal = tsBaselineRef.current / elapsed;
          setSpeedup(speedupVal);
        } else {
          const { elapsed: tsElapsed } = await runSim(currentParams, 'typescript');
          tsBaselineRef.current = tsElapsed;
          setTsBaseline(tsElapsed);
          const speedupVal = tsElapsed / elapsed;
          setSpeedup(speedupVal);
        }
        
        const parity = await runParityCheck(currentParams);
        setParityDiff(parity);
      } else {
        tsBaselineRef.current = elapsed;
        setTsBaseline(elapsed);
        setSpeedup(null);
        setParityDiff(null);
      }
      
      if (isMountedRef.current) {
        setResult(simResult);
        setExecutionTimeMs(elapsed);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Simulation error:', err);
      if (currentEngine === 'wasm') {
        setWasmError(`WASM failed: ${message}. Falling back to TypeScript.`);
        try {
          const { result: simResult, elapsed } = await runSim(currentParams, 'typescript');
          tsBaselineRef.current = elapsed;
          setTsBaseline(elapsed);
          const parity = await runParityCheck(currentParams);
          setParityDiff(parity);
          if (isMountedRef.current) {
            setResult(simResult);
            setExecutionTimeMs(elapsed);
            setEngine('typescript');
            setSpeedup(null);
          }
        } catch (fallbackErr) {
          const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
          if (isMountedRef.current) {
            setSimError(`${message}; TypeScript fallback also failed: ${fallbackMsg}`);
            setResult(null);
            setExecutionTimeMs(0);
          }
        }
      } else {
        if (isMountedRef.current) {
          setSimError(message);
          setResult(null);
          setExecutionTimeMs(0);
        }
      }
    }
  }, []);

  const executeHistoricalReplay = useCallback(async (datasetId: string, currentEngine: EngineType) => {
    try {
      setSimError(null);
      setWasmError(null);
      setDatasetLoading(true);
      
      const datasetParams = await loadDataset(datasetId);
      if (!datasetParams) {
        throw new Error(`Failed to load dataset ${datasetId}`);
      }
      
      let { result: replayResult, elapsed } = await runHistorical(datasetParams, currentEngine);
      
      if (currentEngine === 'wasm') {
        if (tsBaselineRef.current !== null) {
          const speedupVal = tsBaselineRef.current / elapsed;
          setSpeedup(speedupVal);
        } else {
          const { elapsed: tsElapsed } = await runHistorical(datasetParams, 'typescript');
          tsBaselineRef.current = tsElapsed;
          setTsBaseline(tsElapsed);
          const speedupVal = tsElapsed / elapsed;
          setSpeedup(speedupVal);
        }
      } else {
        tsBaselineRef.current = elapsed;
        setTsBaseline(elapsed);
        setSpeedup(null);
      }
      
      if (isMountedRef.current) {
        setResult(replayResult);
        setExecutionTimeMs(elapsed);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Historical replay error:', err);
      if (currentEngine === 'wasm') {
        setWasmError(`WASM failed: ${message}. Falling back to TypeScript.`);
        try {
          const datasetParams = await loadDataset(datasetId);
          if (datasetParams) {
            const { result: replayResult, elapsed } = await runHistorical(datasetParams, 'typescript');
            tsBaselineRef.current = elapsed;
            setTsBaseline(elapsed);
            if (isMountedRef.current) {
              setResult(replayResult);
              setExecutionTimeMs(elapsed);
              setEngine('typescript');
              setSpeedup(null);
            }
          }
        } catch (fallbackErr) {
          const fallbackMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
          if (isMountedRef.current) {
            setSimError(`${message}; TypeScript fallback also failed: ${fallbackMsg}`);
            setResult(null);
            setExecutionTimeMs(0);
          }
        }
      } else {
        if (isMountedRef.current) {
          setSimError(message);
          setResult(null);
          setExecutionTimeMs(0);
        }
      }
    } finally {
      if (isMountedRef.current) {
        setDatasetLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    setResult(null);
    if (mode === 'montecarlo') {
      executeSimulation(params, engine);
    } else {
      executeHistoricalReplay(selectedDataset, engine);
    }
    return () => { isMountedRef.current = false; };
  }, [params, engine, mode, selectedDataset, executeSimulation, executeHistoricalReplay]);

  const handleParamsChange = useCallback((newParams: SimParams) => {
    setParams(newParams);
  }, []);

  const handleRun = useCallback(() => {
    setIsRunning(true);
    setTokenUsage(null);
    setReasoning('');
    if (mode === 'montecarlo') {
      executeSimulation(params, engine).finally(() => {
        setIsRunning(false);
      });
    } else {
      executeHistoricalReplay(selectedDataset, engine).finally(() => {
        setIsRunning(false);
      });
    }
  }, [params, engine, mode, selectedDataset, executeSimulation, executeHistoricalReplay]);

  const handleAudit = useCallback(async (action: 'translate' | 'audit', prompt?: string) => {
    if (action === 'translate' && prompt) {
      setAuditStatus('translating');
      try {
        const response = await fetch('/api/audit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'translate', prompt }),
        });
        const data = await response.json();
        if (data.result) {
          try {
            const translatedParams = JSON.parse(data.result);
            setParams((prev) => ({ ...prev, ...translatedParams }));
          } catch {
            console.error('Failed to parse translated params:', data.result);
          }
        }
        if (data.usage) {
          setTokenUsage({
            prompt: data.usage.prompt_tokens,
            completion: data.usage.completion_tokens,
            total: data.usage.total_tokens,
          });
        }
        if (data.reasoning) {
          setReasoning(data.reasoning);
        }
      } catch (error) {
        console.error('Translate error:', error);
      } finally {
        setAuditStatus('idle');
      }
    } else if (action === 'audit' && result) {
      setAuditStatus('auditing');
      try {
        const response = await fetch('/api/audit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'audit', kpis: result.kpis }),
        });
        const data = await response.json();
        if (data.result) {
          setReasoning(data.result);
        }
        if (data.usage) {
          setTokenUsage({
            prompt: data.usage.prompt_tokens,
            completion: data.usage.completion_tokens,
            total: data.usage.total_tokens,
          });
        }
        if (data.reasoning && data.reasoning !== data.result) {
          setReasoning(data.reasoning);
        }
      } catch (error) {
        console.error('Audit error:', error);
        setReasoning('Audit failed. Check console for details.');
      } finally {
        setAuditStatus('idle');
      }
    }
  }, [result]);

  return (
    <div className="min-h-screen bg-gray-950 text-gray-100 font-mono">
       <header className="border-b border-gray-800 bg-gray-900/80 backdrop-blur sticky top-0 z-10">
         <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between gap-4 flex-wrap">
           <div className="flex items-center gap-3 flex-shrink-0">
             <div className="w-8 h-8 bg-gradient-to-br from-green-500 to-blue-500 rounded flex items-center justify-center">
               <span className="text-xs font-bold text-black">Σ</span>
             </div>
             <h1 className="text-lg font-bold tracking-tight">SpreadSense</h1>
             <span className="text-xs text-gray-500 px-2 py-0.5 bg-gray-800 rounded border border-gray-700 whitespace-nowrap">
               {mode === 'montecarlo' ? 'Monte Carlo Market-Making & Adverse Selection Simulator' : 'Historical Crash Replay Engine'}
             </span>
           </div>
            <div className="flex items-center gap-1.5 flex-wrap text-xs text-gray-400">
              <div className="flex items-center gap-1 whitespace-nowrap">
                <span className="text-gray-500">Mode:</span>
                <select
                  value={mode}
                  onChange={(e) => setMode(e.target.value as ModeType)}
                  disabled={isRunning || datasetLoading}
                  className="px-1.5 py-0.5 text-xs font-mono bg-gray-800 border border-gray-700 rounded text-gray-100 focus:outline-none focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <option value="montecarlo">Synthetic Monte Carlo</option>
                  <option value="historical">Historical Crash Replay</option>
                </select>
              </div>
              
              {mode === 'historical' && (
                <div className="flex items-center gap-1 whitespace-nowrap">
                  <span className="text-gray-500">Dataset:</span>
                  <select
                    value={selectedDataset}
                    onChange={(e) => setSelectedDataset(e.target.value)}
                    disabled={isRunning || datasetLoading}
                    className="px-1.5 py-0.5 text-xs font-mono bg-gray-800 border border-gray-700 rounded text-gray-100 focus:outline-none focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {DATASETS.map(d => (
                      <option key={d.id} value={d.id}>{d.label}</option>
                    ))}
                  </select>
                </div>
              )}
  
              <div className="flex items-center gap-1 whitespace-nowrap">
                <span className="text-gray-500">Engine:</span>
                <select
                  value={engine}
                  onChange={(e) => setEngine(e.target.value as EngineType)}
                  disabled={isRunning || datasetLoading || !isWasmSupported()}
                  className="px-1.5 py-0.5 text-xs font-mono bg-gray-800 border border-gray-700 rounded text-gray-100 focus:outline-none focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <option value="wasm">C++20 WASM</option>
                  <option value="typescript">TypeScript</option>
                </select>
                {!isWasmSupported() && <span className="text-red-500">WASM unsupported</span>}
              </div>
              
              {speedup !== null && (
                <span className="flex items-center gap-0.5 text-green-400 bg-green-500/10 px-2 py-0.5 rounded border border-green-500/30 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                  {speedup.toFixed(1)}x faster
                </span>
              )}
              {tsBaseline !== null && engine === 'typescript' && (
                <span className="flex items-center gap-0.5 text-blue-400 bg-blue-500/10 px-2 py-0.5 rounded border border-blue-500/30 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
                  TS: {tsBaseline.toFixed(1)}ms
                </span>
              )}
              {parityDiff !== null && (
                <span className={`flex items-center gap-0.5 px-2 py-0.5 rounded border whitespace-nowrap ${
                  parityDiff < 1e-6 
                    ? 'text-green-400 bg-green-500/10 border-green-500/30' 
                    : 'text-yellow-400 bg-yellow-500/10 border-yellow-500/30'
                }`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${parityDiff < 1e-6 ? 'bg-green-500' : 'bg-yellow-500'}`}></span>
                  Parity: {parityDiff < 1e-6 ? 'Verified (< 1e-6)' : `Diff ${parityDiff.toExponential(1)}`}
                </span>
              )}
              {wasmError && (
                <span className="flex items-center gap-0.5 text-red-400 bg-red-500/10 px-2 py-0.5 rounded border border-red-500/30 whitespace-nowrap">
                  <span className="w-1.5 h-1.5 rounded-full bg-red-500"></span>
                  WASM failed, fell back
                </span>
              )}
              <span className="flex items-center gap-0.5 whitespace-nowrap text-xs px-2 py-0.5 bg-gray-800 border border-gray-700 rounded">
                <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
                NVIDIA Nemotron 3 Ultra
              </span>
              {auditStatus !== 'idle' && (
                <span className="flex items-center gap-0.5 text-yellow-400 bg-yellow-500/10 px-2 py-0.5 rounded border border-yellow-500/30 whitespace-nowrap animate-pulse">
                  <span className="w-1.5 h-1.5 rounded-full bg-yellow-500"></span>
                  {auditStatus}
                </span>
              )}
            </div>
         </div>
       </header>

      <main className="max-w-7xl mx-auto px-4 py-6 grid grid-cols-1 lg:grid-cols-4 gap-4">
        <aside className="lg:col-span-1">
          <ParameterControls
            params={params}
            onChange={handleParamsChange}
            onRun={handleRun}
            onAudit={handleAudit}
            isRunning={isRunning || datasetLoading}
            executionTimeMs={executionTimeMs}
            tokenUsage={tokenUsage}
            mode={mode}
            datasets={DATASETS}
            selectedDataset={selectedDataset}
            onDatasetChange={setSelectedDataset}
            datasetLoading={datasetLoading}
          />
        </aside>

        <section className="lg:col-span-3 space-y-4">
          {simError ? (
            <div className="bg-red-900/30 border border-red-700 rounded-lg p-4">
              <div className="flex items-center gap-2 text-red-400 mb-2">
                <span className="text-lg">⚠</span>
                <strong className="font-mono">Simulation Error</strong>
              </div>
              <pre className="text-sm text-red-300 font-mono whitespace-pre-wrap">{simError}</pre>
              <button
                onClick={() => mode === 'montecarlo' ? executeSimulation(params, engine) : executeHistoricalReplay(selectedDataset, engine)}
                className="mt-3 px-3 py-1 text-xs font-mono bg-red-600 hover:bg-red-500 text-white rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Retry Simulation
              </button>
            </div>
           ) : (
             <>
               <div className="relative">
                 <PnLChart result={result} steps={getSteps(result, mode, params.steps)} mode={mode} />
               </div>
               <div className="relative">
                 <InventoryChart result={result} steps={getSteps(result, mode, params.steps)} mode={mode} />
               </div>
               <KpiTable kpis={result?.kpis ?? null} reasoning={reasoning} />
             </>
           )}
        </section>
      </main>

      <footer className="border-t border-gray-800 bg-gray-900/80 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 py-3 text-xs text-gray-500 flex flex-wrap justify-between gap-2">
          <span>O(E·T) time • O(T) space • Mulberry32 PRNG • Zero per-tick allocations</span>
          <span>Avellaneda-Stoikov r = s - q·γ·σ²·(1-t/T) • OFI ring buffer • Paired strategy comparison</span>
        </div>
      </footer>
    </div>
  );
}