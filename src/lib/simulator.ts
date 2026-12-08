export interface SimulationParams {
  informedProb: number;
  jumpVol: number;
  riskAversion: number;
  baseSpread: number;
  episodes: number;
  steps: number;
  seed: number;
  cancelLatency: number;
  maxInventory: number;
  makerFeeBps: number;
  takerFeeBps: number;
}

export interface StrategyMetrics {
  meanPnl: number;
  sharpeRatio: number;
  maxDrawdown: number;
  adverseSelectionLossPct: number;
  ruinProbability: number;
  fillRatePct: number;
  fiveTickMarkout: number;
}

export interface SimulationResult {
  steps: number[];
  naivePnl: number[];
  asPnl: number[];
  ofiPnl: number[];
  naiveInventory: number[];
  asInventory: number[];
  ofiInventory: number[];
  toxicFillRate: number[];
  midPrice?: number[];
  metrics: {
    naive: StrategyMetrics;
    avellanedaStoikov: StrategyMetrics;
    ofiAdaptive: StrategyMetrics;
  };
  executionTimeMs?: number;
}

export interface HistoricalReplayParams {
  datasetId: string;
  riskAversion: number;
  baseSpread: number;
  initialInventory: number;
  cancelLatency: number;
  maxInventory: number;
  makerFeeBps: number;
  takerFeeBps: number;
}
