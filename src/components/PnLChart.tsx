'use client';

import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { SimResult, HistoricalReplayResult } from '@/lib/simulator';

type Result = SimResult | HistoricalReplayResult | null;

interface PnLChartProps {
  result: Result;
  steps: number;
  mode: 'montecarlo' | 'historical';
}

function downsample<T>(arr: T[], maxPoints: number): T[] {
  if (arr.length <= maxPoints) return arr;
  const step = arr.length / maxPoints;
  return Array.from({ length: maxPoints }, (_, i) => arr[Math.floor(i * step)]);
}

export function PnLChart({ result, steps, mode }: PnLChartProps) {
  const maxPoints = 200;
  const effectiveSteps = Math.min(steps, maxPoints);

  if (!result) {
    return (
      <div className="h-[250px] bg-gray-900 rounded-lg p-4 flex items-center justify-center">
        <div className="text-center text-gray-500 font-mono">
          <div className="text-lg animate-pulse">⟳</div>
          <div className="text-xs mt-1">
            {mode === 'historical' ? 'Loading historical replay...' : 'Running Monte Carlo simulation...'}
          </div>
        </div>
      </div>
    );
  }

  let fullData: Array<{ tick: number; naive: number; avellanedaStoikov: number; ofiAdaptive: number }> = [];
  let xAxisLabel = 'Tick';

  if (mode === 'historical') {
    const histResult = result as HistoricalReplayResult;
    const pnlPaths = histResult.pnlPaths;
    const nTicks = pnlPaths ? pnlPaths.length / 3 : 0;
    if (nTicks > 0) {
      fullData = Array.from({ length: nTicks }, (_, i) => ({
        tick: i,
        naive: pnlPaths[i] ?? 0,
        avellanedaStoikov: pnlPaths[nTicks + i] ?? 0,
        ofiAdaptive: pnlPaths[2 * nTicks + i] ?? 0,
      }));
    }
    xAxisLabel = 'Time';
  } else {
    const mcResult = result as SimResult;
    const meanPnLPaths = mcResult.meanPnLPaths;
    const nSteps = meanPnLPaths ? meanPnLPaths.length / 3 : 0;
    if (nSteps > 0) {
      fullData = Array.from({ length: Math.min(steps, nSteps) }, (_, i) => ({
        tick: i,
        naive: meanPnLPaths[i] ?? 0,
        avellanedaStoikov: meanPnLPaths[steps + i] ?? 0,
        ofiAdaptive: meanPnLPaths[2 * steps + i] ?? 0,
      }));
    }
    xAxisLabel = 'Step';
  }

  const data = downsample(fullData, maxPoints);

  return (
    <div className="h-[250px] bg-gray-900 rounded-lg p-4">
      <h3 className="text-gray-300 mb-2 text-sm font-mono flex items-center justify-between">
        Cumulative P&L Trajectory
        <div className="flex items-center gap-4 text-xs ml-4">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-red-500"></span>
            Naive Fixed-Spread
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-blue-500"></span>
            Avellaneda-Stoikov
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-green-500"></span>
            OFI Toxicity-Adaptive
          </span>
        </div>
      </h3>
      <ResponsiveContainer width="100%" height={210} minWidth={0}>
        <LineChart data={data} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
          <XAxis
            dataKey="tick"
            stroke="#666"
            fontSize={10}
            tickFormatter={(v) => v.toString()}
            interval={Math.max(1, Math.floor(effectiveSteps / 10))}
            name={xAxisLabel}
          />
          <YAxis stroke="#666" fontSize={10} tickFormatter={(v) => v.toFixed(1)} />
          <Tooltip
            contentStyle={{
              backgroundColor: '#1e1e1e',
              border: '1px solid #333',
              borderRadius: '4px',
            }}
            labelStyle={{ color: '#aaa' }}
            formatter={(value: any) => [typeof value === 'number' ? value.toFixed(2) : String(value ?? ''), '']}
          />
          <Line
            type="monotone"
            dataKey="naive"
            stroke="#ef4444"
            strokeWidth={1.5}
            dot={false}
            name="Naive Fixed-Spread"
          />
          <Line
            type="monotone"
            dataKey="avellanedaStoikov"
            stroke="#3b82f6"
            strokeWidth={1.5}
            dot={false}
            name="Avellaneda-Stoikov"
          />
          <Line
            type="monotone"
            dataKey="ofiAdaptive"
            stroke="#22c55e"
            strokeWidth={1.5}
            dot={false}
            name="OFI Toxicity-Adaptive"
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}