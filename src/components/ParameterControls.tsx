'use client';

import { useState } from 'react';
import { SimParams } from '@/lib/simulator';
import { DATASETS } from '@/lib/historicalReplay';

type ModeType = 'montecarlo' | 'historical';

interface ParameterControlsProps {
  params: SimParams;
  onChange: (params: SimParams) => void;
  onRun: () => void;
  onAudit: (action: 'translate' | 'audit', prompt?: string) => void;
  isRunning: boolean;
  executionTimeMs: number;
  tokenUsage: { prompt: number; completion: number; total: number } | null;
  mode: ModeType;
  datasets: typeof DATASETS;
  selectedDataset: string;
  onDatasetChange: (datasetId: string) => void;
  datasetLoading: boolean;
}

const PRESETS = [
  { name: 'Baseline', params: { informedProb: 0.1, jumpVol: 0.01, riskAversion: 1.0, baseSpread: 0.01, episodes: 500, steps: 1000 } },
  { name: 'Earnings Leak', params: { informedProb: 0.45, jumpVol: 0.05, riskAversion: 1.5, baseSpread: 0.015, episodes: 500, steps: 1000 } },
  { name: 'Flash Crash', params: { informedProb: 0.2, jumpVol: 0.1, riskAversion: 2.0, baseSpread: 0.02, episodes: 500, steps: 1000 } },
  { name: 'Low Toxicity', params: { informedProb: 0.02, jumpVol: 0.005, riskAversion: 0.5, baseSpread: 0.005, episodes: 500, steps: 1000 } },
  { name: 'High Freq', params: { informedProb: 0.15, jumpVol: 0.02, riskAversion: 1.0, baseSpread: 0.008, episodes: 1000, steps: 2000 } },
  { name: 'Calm Sideways', params: { informedProb: 0.01, jumpVol: 0.002, riskAversion: 0.3, baseSpread: 0.003, episodes: 500, steps: 1000 } },
];

export function ParameterControls({
  params,
  onChange,
  onRun,
  onAudit,
  isRunning,
  executionTimeMs,
  tokenUsage,
  mode,
  datasets,
  selectedDataset,
  onDatasetChange,
  datasetLoading,
}: ParameterControlsProps) {
  const [shockPrompt, setShockPrompt] = useState('');

  const handleSliderChange = (key: keyof SimParams, value: number) => {
    onChange({ ...params, [key]: value });
  };

  const handlePresetClick = (presetParams: typeof PRESETS[0]['params']) => {
    onChange({ ...params, ...presetParams, seed: params.seed });
  };

  if (mode === 'historical') {
    const selected = datasets.find(d => d.id === selectedDataset);
    return (
      <div className="bg-gray-900 rounded-lg p-4 space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-gray-300 text-sm font-mono">Historical Replay</h3>
          <div className="flex items-center gap-2 text-xs text-gray-500">
            {executionTimeMs > 0 && <span>{executionTimeMs.toFixed(1)} ms</span>}
            {datasetLoading && <span className="text-yellow-400 animate-pulse">Loading...</span>}
          </div>
        </div>

        <div className="space-y-3">
          <div>
            <label className="text-gray-400 text-xs font-mono block mb-1">Dataset</label>
            <select
              value={selectedDataset}
              onChange={(e) => onDatasetChange(e.target.value)}
              disabled={isRunning || datasetLoading}
              className="w-full px-2 py-1 text-xs font-mono bg-gray-800 border border-gray-700 rounded text-gray-100 focus:outline-none focus:border-blue-500 disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {datasets.map(d => (
                <option key={d.id} value={d.id}>{d.label}</option>
              ))}
            </select>
          </div>
          
          {selected && (
            <div className="text-xs text-gray-500 font-mono leading-relaxed">
              {selected.description}
              <br />
              <span className="text-gray-600">{selected.symbol} • {selected.n_ticks} ticks</span>
            </div>
          )}
        </div>

        <div className="pt-2 border-t border-gray-800">
          <h4 className="text-gray-500 text-xs font-mono mb-2">Risk Parameters</h4>
          <div className="space-y-3">
            <ParameterSlider
              label="Risk Aversion"
              value={params.riskAversion}
              min={0}
              max={5}
              step={0.1}
              onChange={(v) => handleSliderChange('riskAversion', v)}
              format={(v) => v.toFixed(1)}
            />
            <ParameterSlider
              label="Base Spread"
              value={params.baseSpread}
              min={0.001}
              max={0.05}
              step={0.001}
              onChange={(v) => handleSliderChange('baseSpread', v)}
              format={(v) => v.toFixed(3)}
            />
            <ParameterSlider
              label="Initial Inventory"
              value={params.initialInventory}
              min={-100}
              max={100}
              step={1}
              onChange={(v) => handleSliderChange('initialInventory', Math.round(v))}
              format={(v) => Math.round(v).toString()}
            />
            <ParameterSlider
              label="Cancel Latency (Ticks)"
              value={params.cancelLatencyTicks}
              min={0}
              max={5}
              step={1}
              onChange={(v) => handleSliderChange('cancelLatencyTicks', Math.round(v))}
              format={(v) => Math.round(v).toString()}
            />
            <ParameterSlider
              label="Max Inventory"
              value={params.maxInventory}
              min={10}
              max={500}
              step={10}
              onChange={(v) => handleSliderChange('maxInventory', Math.round(v))}
              format={(v) => Math.round(v).toString()}
            />
            <ParameterSlider
              label="Maker Fee (bps)"
              value={params.makerFeeBps}
              min={-5}
              max={5}
              step={0.1}
              onChange={(v) => handleSliderChange('makerFeeBps', v)}
              format={(v) => v.toFixed(1)}
            />
            <ParameterSlider
              label="Taker Fee (bps)"
              value={params.takerFeeBps}
              min={0}
              max={20}
              step={0.5}
              onChange={(v) => handleSliderChange('takerFeeBps', v)}
              format={(v) => v.toFixed(1)}
            />
          </div>
        </div>

        <div className="pt-2 border-t border-gray-800 flex gap-2">
          <button
            onClick={onRun}
            disabled={isRunning || datasetLoading}
            className="flex-1 px-4 py-2 text-sm font-mono bg-green-600 hover:bg-green-500 text-white rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {isRunning || datasetLoading ? 'Replaying...' : 'Run Replay'}
          </button>
          <button
            onClick={() => onAudit('audit')}
            disabled={isRunning}
            className="px-4 py-2 text-sm font-mono bg-purple-600 hover:bg-purple-500 text-white rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            Audit KPIs
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="bg-gray-900 rounded-lg p-4 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-gray-300 text-sm font-mono">Parameters</h3>
        <div className="flex items-center gap-2 text-xs text-gray-500">
          {executionTimeMs > 0 && <span>{executionTimeMs.toFixed(1)} ms</span>}
          {tokenUsage && (
            <span className="px-2 py-0.5 bg-gray-800 rounded border border-gray-700">
              Tokens: {tokenUsage.total} (P:{tokenUsage.prompt} C:{tokenUsage.completion})
            </span>
          )}
        </div>
      </div>

      <div className="space-y-3">
        <ParameterSlider
          label="Informed Prob"
          value={params.informedProb}
          min={0}
          max={1}
          step={0.01}
          onChange={(v) => handleSliderChange('informedProb', v)}
          format={(v) => v.toFixed(2)}
        />
        <ParameterSlider
          label="Jump Vol"
          value={params.jumpVol}
          min={0}
          max={0.2}
          step={0.005}
          onChange={(v) => handleSliderChange('jumpVol', v)}
          format={(v) => v.toFixed(3)}
        />
        <ParameterSlider
          label="Risk Aversion"
          value={params.riskAversion}
          min={0}
          max={5}
          step={0.1}
          onChange={(v) => handleSliderChange('riskAversion', v)}
          format={(v) => v.toFixed(1)}
        />
        <ParameterSlider
          label="Base Spread"
          value={params.baseSpread}
          min={0.001}
          max={0.05}
          step={0.001}
          onChange={(v) => handleSliderChange('baseSpread', v)}
          format={(v) => v.toFixed(3)}
        />
        <ParameterSlider
          label="Episodes"
          value={params.episodes}
          min={100}
          max={2000}
          step={100}
          onChange={(v) => handleSliderChange('episodes', Math.round(v))}
          format={(v) => Math.round(v).toString()}
        />
        <ParameterSlider
          label="Steps"
          value={params.steps}
          min={100}
          max={5000}
          step={100}
          onChange={(v) => handleSliderChange('steps', Math.round(v))}
          format={(v) => Math.round(v).toString()}
        />
        <ParameterSlider
          label="Seed"
          value={params.seed}
          min={0}
          max={100000}
          step={1}
          onChange={(v) => handleSliderChange('seed', Math.round(v))}
          format={(v) => Math.round(v).toString()}
        />
        <ParameterSlider
          label="Cancel Latency (Ticks)"
          value={params.cancelLatencyTicks}
          min={0}
          max={5}
          step={1}
          onChange={(v) => handleSliderChange('cancelLatencyTicks', Math.round(v))}
          format={(v) => Math.round(v).toString()}
        />
        <ParameterSlider
          label="Max Inventory"
          value={params.maxInventory}
          min={10}
          max={500}
          step={10}
          onChange={(v) => handleSliderChange('maxInventory', Math.round(v))}
          format={(v) => Math.round(v).toString()}
        />
        <ParameterSlider
          label="Maker Fee (bps)"
          value={params.makerFeeBps}
          min={-5}
          max={5}
          step={0.1}
          onChange={(v) => handleSliderChange('makerFeeBps', v)}
          format={(v) => v.toFixed(1)}
        />
        <ParameterSlider
          label="Taker Fee (bps)"
          value={params.takerFeeBps}
          min={0}
          max={20}
          step={0.5}
          onChange={(v) => handleSliderChange('takerFeeBps', v)}
          format={(v) => v.toFixed(1)}
        />
      </div>

      <div className="pt-2 border-t border-gray-800">
        <h4 className="text-gray-500 text-xs font-mono mb-2">Stress Presets</h4>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((preset) => (
            <button
              key={preset.name}
              onClick={() => handlePresetClick(preset.params)}
              disabled={isRunning}
              className="px-3 py-1 text-xs font-mono bg-gray-800 hover:bg-gray-700 text-gray-300 rounded border border-gray-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {preset.name}
            </button>
          ))}
        </div>
      </div>

      <div className="pt-2 border-t border-gray-800">
        <h4 className="text-gray-500 text-xs font-mono mb-2">AI Shock Prompt</h4>
        <div className="flex gap-2">
          <input
            type="text"
            value={shockPrompt}
            onChange={(e) => setShockPrompt(e.target.value)}
            placeholder="e.g., Earnings leak with 45% informed insiders"
            className="flex-1 px-2 py-1 text-xs font-mono bg-gray-800 border border-gray-700 rounded text-gray-100 placeholder-gray-500 focus:outline-none focus:border-blue-500"
            disabled={isRunning}
          />
          <button
            onClick={() => onAudit('translate', shockPrompt)}
            disabled={isRunning || !shockPrompt.trim()}
            className="px-3 py-1 text-xs font-mono bg-blue-600 hover:bg-blue-500 text-white rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            Translate
          </button>
        </div>
      </div>

      <div className="pt-2 border-t border-gray-800 flex gap-2">
        <button
          onClick={onRun}
          disabled={isRunning}
          className="flex-1 px-4 py-2 text-sm font-mono bg-green-600 hover:bg-green-500 text-white rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {isRunning ? 'Running...' : 'Run Simulation'}
        </button>
        <button
          onClick={() => onAudit('audit')}
          disabled={isRunning}
          className="px-4 py-2 text-sm font-mono bg-purple-600 hover:bg-purple-500 text-white rounded disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          Audit KPIs
        </button>
      </div>
    </div>
  );
}

function ParameterSlider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
  format: (value: number) => string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-xs">
        <span className="text-gray-400 font-mono">{label}</span>
        <span className="text-gray-200 font-mono">{format(value)}</span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="w-full h-1 bg-gray-800 rounded-lg appearance-none accent-blue-500 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        disabled={false}
      />
    </div>
  );
}