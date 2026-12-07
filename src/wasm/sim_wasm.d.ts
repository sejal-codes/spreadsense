declare const createSimModule: (opts?: Record<string, unknown>) => Promise<{
  _run_simulation: (
    episodes: number, steps: number, informed_prob: number, jump_vol: number,
    risk_aversion: number, base_spread: number, initial_price: number,
    initial_inventory: number, seed: number,
    mean_pnl_paths: number, mean_inventory_paths: number,
    toxic_fill_incidence: number,
    kpi_mean_pnl: number, kpi_sharpe: number, kpi_max_dd: number,
    kpi_adverse_loss_pct: number, kpi_ruin_prob: number,
    execution_time_ms: number
  ) => void;
  _run_historical_replay: (
    n_ticks: number,
    prices: number, signed_flows: number,
    risk_aversion: number, base_spread: number, initial_inventory: number,
    pnl_paths: number, inventory_paths: number, toxic_fill_incidence: number,
    kpi_mean_pnl: number, kpi_sharpe: number, kpi_max_dd: number,
    kpi_adverse_loss_pct: number, kpi_ruin_prob: number,
    execution_time_ms: number
  ) => void;
  _malloc: (size: number) => number;
  _free: (ptr: number) => void;
  HEAPF64: Float64Array;
}>;
export default createSimModule;