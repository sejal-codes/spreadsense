'use client';

import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { SimResult } from '@/lib/simulator';

interface PnLChartProps {
  result: SimResult | null;
  steps: number;
}

function downsample<T>(arr: T[], maxPoints: number): T[] {
  if (arr.length <= maxPoints) return arr;
  const step = arr.length / maxPoints;
  return Array.from({ length: maxPoints }, (_, i) => arr[Math.floor(i * step)]);
}

export function PnLChart({ result, steps }: PnLChartProps) {
  const maxPoints = 200;
  const effectiveSteps = Math.min(steps, maxPoints);

  if (!result) {
    return (
      <div className="h-[250px] bg-gray-900 rounded-lg p-4 flex items-center justify-center">
        <div className="text-center text-gray-500 font-mono">
          <div className="text-lg animate-pulse">⟳</div>
          <div className="text-xs mt-1">Running Monte Carlo simulation...</div>
        </div>
      </div>
    );
  }

  const fullData = Array.from({ length: steps }, (_, i) => ({
    tick: i,
    naive: result.meanPnLPaths[i],
    avellanedaStoikov: result.meanPnLPaths[steps + i],
    ofiAdaptive: result.meanPnLPaths[2 * steps + i],
  }));

  const data = downsample(fullData, maxPoints);

  return (
    <div className="h-[250px] bg-gray-900 rounded-lg p-4">
      <h3 className="text-gray-300 mb-3 text-sm font-mono">Mean Cumulative P&L Trajectory</h3>
      <ResponsiveContainer width="100%" height={250} minWidth={0}>
        <LineChart data={data} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
          <XAxis
            dataKey="tick"
            stroke="#666"
            fontSize={10}
            tickFormatter={(v) => v.toString()}
            interval={Math.max(1, Math.floor(effectiveSteps / 10))}
          />
          <YAxis stroke="#666" fontSize={10} tickFormatter={(v) => v.toFixed(1)} />
          <Tooltip
            contentStyle={{
              backgroundColor: '#1e1e1e',
              border: '1px solid #333',
              borderRadius: '4px',
            }}
            labelStyle={{ color: '#aaa' }}
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            formatter={(value: any) => [typeof value === 'number' ? value.toFixed(2) : String(value ?? ''), '']}
          />
          <Legend wrapperStyle={{ paddingTop: '20px' }} />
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