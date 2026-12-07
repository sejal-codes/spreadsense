'use client';

import { StrategyKPIs, KPI } from '@/lib/simulator';

interface KpiTableProps {
  kpis: StrategyKPIs | null;
  reasoning?: string;
}

const formatValue = (key: keyof KPI, value: number | boolean): string => {
  switch (key) {
    case 'meanPnL':
      return (value as number).toFixed(2);
    case 'sharpe':
      return (value as number).toFixed(3);
    case 'maxDrawdown':
      return (value as number).toFixed(2);
    case 'adverseSelectionLossPct':
      return (value as number).toFixed(1) + '%';
    case 'ruinProb':
      return ((value as number) * 100).toFixed(1) + '%';
    case 'fillRatePct':
      return (value as number).toFixed(1) + '%';
    case 'markout5Tick':
      return (value as number).toFixed(4);
    case 'parityVerified':
      return (value as boolean) ? 'Verified (< 1e-6)' : 'Not Verified';
    default:
      return (value as number).toString();
  }
};

const getColorClass = (key: keyof KPI, value: number): string => {
  if (key === 'meanPnL' || key === 'sharpe') {
    return value >= 0 ? 'text-green-400' : 'text-red-400';
  }
  if (key === 'maxDrawdown' || key === 'adverseSelectionLossPct' || key === 'ruinProb') {
    return value > 0 ? 'text-red-400' : 'text-green-400';
  }
  if (key === 'parityVerified') {
    return value > 0 ? 'text-green-400' : 'text-yellow-400';
  }
  return 'text-gray-300';
};

export function KpiTable({ kpis, reasoning }: KpiTableProps) {
  if (!kpis) return null;

  const strategies = ['naive', 'avellanedaStoikov', 'ofiAdaptive'] as const;
  const metrics: (keyof KPI)[] = ['meanPnL', 'sharpe', 'maxDrawdown', 'adverseSelectionLossPct', 'ruinProb', 'fillRatePct', 'markout5Tick', 'parityVerified'];
  const metricLabels = ['Mean P&L', 'Sharpe Ratio', 'Max Drawdown', 'Adv. Selection Loss %', 'Ruin Probability', 'Fill Rate %', '5-Tick Markout', 'Parity Check'];

  return (
    <div className="bg-gray-900 rounded-lg p-4 overflow-x-auto">
      <h3 className="text-gray-300 mb-3 text-sm font-mono">Strategy Performance & Microstructure KPIs</h3>
      <table className="w-full text-sm font-mono border-collapse">
        <thead>
          <tr className="border-b border-gray-700">
            <th className="text-left py-2 px-3 text-gray-500">Metric</th>
            {strategies.map((s) => (
              <th key={s} className="text-right py-2 px-3 text-gray-500 capitalize">
                {s === 'avellanedaStoikov' ? 'Avellaneda-Stoikov' : s === 'ofiAdaptive' ? 'OFI Adaptive' : 'Naive'}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric, i) => (
            <tr key={metric} className="border-b border-gray-800 hover:bg-gray-800/50">
              <td className="py-2 px-3 text-gray-400">{metricLabels[i]}</td>
              {strategies.map((s) => {
                const rawValue = kpis[s][metric];
                const value = metric === 'parityVerified' ? (rawValue ? 1 : 0) : rawValue;
                return (
                  <td key={s} className="py-2 px-3 text-right font-medium {getColorClass(metric, value)}">
                    {formatValue(metric, value)}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>

      {reasoning && (
        <details className="mt-4">
          <summary className="cursor-pointer text-gray-400 text-sm font-mono hover:text-gray-200">
            Nemotron Reasoning Trace (click to expand)
          </summary>
          <pre className="mt-2 p-3 bg-gray-950 rounded text-xs text-gray-300 overflow-x-auto whitespace-pre-wrap font-mono">
            {reasoning}
          </pre>
        </details>
      )}
    </div>
  );
}