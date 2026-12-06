'use client';

import { useState, useCallback, useEffect, useRef } from 'react';
import { ParameterControls } from '@/components/ParameterControls';
import { PnLChart } from '@/components/PnLChart';
import { InventoryChart } from '@/components/InventoryChart';
import { KpiTable } from '@/components/KpiTable';
import { SimParams, SimResult, StrategyKPIs } from '@/lib/simulator';
import { runSimulation } from '@/lib/simulator';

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
};

function runSim(params: SimParams): { result: SimResult; elapsed: number } {
  const startTime = performance.now();
  const simResult = runSimulation(params);
  const elapsed = performance.now() - startTime;
  simResult.executionTimeMs = elapsed;
  return { result: simResult, elapsed };
}

export default function SpreadSenseTerminal() {
  const [params, setParams] = useState<SimParams>(DEFAULT_PARAMS);
  const [result, setResult] = useState<SimResult | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [executionTimeMs, setExecutionTimeMs] = useState(0);
  const [tokenUsage, setTokenUsage] = useState<{ prompt: number; completion: number; total: number } | null>(null);
  const [reasoning, setReasoning] = useState<string>('');
  const [auditStatus, setAuditStatus] = useState<'idle' | 'translating' | 'auditing' | 'error'>('idle');
  const [simError, setSimError] = useState<string | null>(null);
  const isMountedRef = useRef(false);

  const executeSimulation = useCallback((currentParams: SimParams) => {
    try {
      setSimError(null);
      const { result: simResult, elapsed } = runSim(currentParams);
      if (isMountedRef.current) {
        setResult(simResult);
        setExecutionTimeMs(elapsed);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      console.error('Simulation error:', err);
      if (isMountedRef.current) {
        setSimError(message);
        setResult(null);
        setExecutionTimeMs(0);
      }
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    executeSimulation(params);
    return () => { isMountedRef.current = false; };
  }, [params, executeSimulation]);

  const handleParamsChange = useCallback((newParams: SimParams) => {
    setParams(newParams);
  }, []);

  const handleRun = useCallback(() => {
    setIsRunning(true);
    setTokenUsage(null);
    setReasoning('');
    executeSimulation(params);
    setIsRunning(false);
  }, [params, executeSimulation]);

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
        <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-gradient-to-br from-green-500 to-blue-500 rounded flex items-center justify-center">
              <span className="text-xs font-bold text-black">Σ</span>
            </div>
            <h1 className="text-lg font-bold tracking-tight">SpreadSense</h1>
            <span className="text-xs text-gray-500 px-2 py-0.5 bg-gray-800 rounded border border-gray-700">
              Monte Carlo Market-Making &amp; Adverse Selection Simulator
            </span>
          </div>
          <div className="flex items-center gap-4 text-xs text-gray-400">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-green-500"></span>
              NVIDIA Nemotron 3 Ultra
            </span>
            {auditStatus !== 'idle' && (
              <span className="flex items-center gap-1 text-yellow-400 animate-pulse">
                <span className="w-2 h-2 rounded-full bg-yellow-400"></span>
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
            isRunning={isRunning}
            executionTimeMs={executionTimeMs}
            tokenUsage={tokenUsage}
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
                onClick={() => executeSimulation(params)}
                className="mt-3 px-3 py-1 text-xs font-mono bg-red-600 hover:bg-red-500 text-white rounded transition-colors"
              >
                Retry Simulation
              </button>
            </div>
          ) : (
            <>
              <PnLChart result={result} steps={params.steps} />
              <InventoryChart result={result} steps={params.steps} />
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