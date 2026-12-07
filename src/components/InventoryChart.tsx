'use client';

import { AreaChart, Area, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer } from 'recharts';
import { SimResult, HistoricalReplayResult } from '@/lib/simulator';

type Result = SimResult | HistoricalReplayResult | null;

interface InventoryChartProps {
  result: Result;
  steps: number;
  mode: 'montecarlo' | 'historical';
}

function downsample<T>(arr: T[], maxPoints: number): T[] {
  if (arr.length <= maxPoints) return arr;
  const step = arr.length / maxPoints;
  return Array.from({ length: maxPoints }, (_, i) => arr[Math.floor(i * step)]);
}

export function InventoryChart({ result, steps, mode }: InventoryChartProps) {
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

  let fullData: Array<{ tick: number; naiveInv: number; avellanedaInv: number; ofiInv: number; toxicFills: number }> = [];
  let xAxisLabel = 'Tick';

  if (mode === 'historical') {
    const histResult = result as HistoricalReplayResult;
    const inventoryPaths = histResult.inventoryPaths;
    const toxicFillIncidence = histResult.toxicFillIncidence;
    const nTicks = inventoryPaths ? inventoryPaths.length / 3 : 0;
    if (nTicks > 0) {
      fullData = Array.from({ length: nTicks }, (_, i) => ({
        tick: i,
        naiveInv: inventoryPaths[i] ?? 0,
        avellanedaInv: inventoryPaths[nTicks + i] ?? 0,
        ofiInv: inventoryPaths[2 * nTicks + i] ?? 0,
        toxicFills: toxicFillIncidence?.[i] ?? 0,
      }));
    }
    xAxisLabel = 'Time';
  } else {
    const mcResult = result as SimResult;
    const meanInventoryPaths = mcResult.meanInventoryPaths;
    const toxicFillIncidence = mcResult.toxicFillIncidence;
    const nSteps = meanInventoryPaths ? meanInventoryPaths.length / 3 : 0;
    if (nSteps > 0) {
      fullData = Array.from({ length: Math.min(steps, nSteps) }, (_, i) => ({
        tick: i,
        naiveInv: meanInventoryPaths[i] ?? 0,
        avellanedaInv: meanInventoryPaths[steps + i] ?? 0,
        ofiInv: meanInventoryPaths[2 * steps + i] ?? 0,
        toxicFills: toxicFillIncidence?.[i] ?? 0,
      }));
    }
    xAxisLabel = 'Step';
  }

  const data = downsample(fullData, maxPoints);

  return (
    <div className="h-[250px] bg-gray-900 rounded-lg p-4">
      <h3 className="text-gray-300 mb-2 text-sm font-mono flex items-center justify-between">
        Inventory Exposure & Toxic Fill Incidence
        <div className="flex items-center gap-4 text-xs ml-4">
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-red-500"></span>
            Naive Inventory
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-blue-500"></span>
            Avellaneda Inventory
          </span>
          <span className="flex items-center gap-1">
            <span className="w-2 h-2 rounded bg-green-500"></span>
            OFI Inventory
          </span>
          <span className="flex items-center gap-1">
            <span className="w-4 h-0.5 bg-red-500 rounded" style={{ borderRadius: '2px' }}></span>
            Toxic Fill Rate
          </span>
        </div>
      </h3>
      <ResponsiveContainer width="100%" height={210} minWidth={0}>
        <AreaChart data={data} margin={{ top: 5, right: 30, left: 20, bottom: 5 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="#333" />
          <XAxis
            dataKey="tick"
            stroke="#666"
            fontSize={10}
            interval={Math.max(1, Math.floor(effectiveSteps / 10))}
            name={xAxisLabel}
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