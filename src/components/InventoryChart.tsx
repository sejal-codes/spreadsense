'use client';

import { AreaChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { SimResult } from '@/lib/simulator';

interface InventoryChartProps {
  result: SimResult | null;
  steps: number;
}

function downsample<T>(arr: T[], maxPoints: number): T[] {
  if (arr.length <= maxPoints) return arr;
  const step = arr.length / maxPoints;
  return Array.from({ length: maxPoints }, (_, i) => arr[Math.floor(i * step)]);
}

export function InventoryChart({ result, steps }: InventoryChartProps) {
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
    naiveInv: result.meanInventoryPaths[i],
    avellanedaInv: result.meanInventoryPaths[steps + i],
    ofiInv: result.meanInventoryPaths[2 * steps + i],
    toxicFills: result.toxicFillIncidence[i],
  }));

  const data = downsample(fullData, maxPoints);

  return (
    <div className="h-[250px] bg-gray-900 rounded-lg p-4">
      <h3 className="text-gray-300 mb-3 text-sm font-mono">Mean Inventory Exposure & Toxic Fill Incidence</h3>
      <ResponsiveContainer width="100%" height={250} minWidth={0}>
        <AreaChart data={data} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
          <XAxis
            dataKey="tick"
            stroke="#666"
            fontSize={10}
            interval={Math.max(1, Math.floor(effectiveSteps / 10))}
          />
          <YAxis
            yAxisId="left"
            stroke="#666"
            fontSize={10}
            tickFormatter={(v) => v.toFixed(1)}
            domain={['dataMin', 'dataMax']}
          />
          <YAxis
            yAxisId="right"
            orientation="right"
            stroke="#ef4444"
            fontSize={10}
            tickFormatter={(v) => v.toFixed(2)}
            domain={[0, 'dataMax']}
          />
          <Tooltip
            contentStyle={{
              backgroundColor: '#1e1e1e',
              border: '1px solid #333',
              borderRadius: '4px',
            }}
            labelStyle={{ color: '#aaa' }}
          />
          <Legend wrapperStyle={{ paddingTop: '20px' }} />
          <Area
            yAxisId="left"
            type="monotone"
            dataKey="naiveInv"
            stroke="#ef4444"
            fill="#ef4444"
            fillOpacity={0.1}
            strokeWidth={1}
            name="Naive Inventory"
          />
          <Area
            yAxisId="left"
            type="monotone"
            dataKey="avellanedaInv"
            stroke="#3b82f6"
            fill="#3b82f6"
            fillOpacity={0.1}
            strokeWidth={1}
            name="Avellaneda Inventory"
          />
          <Area
            yAxisId="left"
            type="monotone"
            dataKey="ofiInv"
            stroke="#22c55e"
            fill="#22c55e"
            fillOpacity={0.1}
            strokeWidth={1}
            name="OFI Inventory"
          />
          <Line
            yAxisId="right"
            type="monotone"
            dataKey="toxicFills"
            stroke="#ef4444"
            strokeWidth={1.5}
            strokeDasharray="5 5"
            dot={false}
            name="Toxic Fill Rate"
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}