#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <algorithm>
#include <array>
#include <chrono>
#include <vector>

struct Mulberry32 {
    uint32_t state;
    explicit Mulberry32(uint32_t seed) : state(seed) {}
    uint32_t next_u32() {
        state = state + 0x6D2B79F5u;
        uint32_t z = state;
        z = (z ^ (z >> 15)) * 0x2127599Bu;
        z = (z ^ (z >> 15)) * 0xCAF100F5u;
        return z ^ (z >> 16);
    }
    double next_float() { return next_u32() / 4294967296.0; }
    double next_gaussian() {
        thread_local bool has_spare = false;
        thread_local double spare = 0.0;
        if (has_spare) {
            has_spare = false;
            return spare;
        }
        has_spare = true;
        double u1 = std::max(next_float(), 1e-12);
        double u2 = next_float();
        double mag = std::sqrt(-2.0 * std::log(u1));
        spare = mag * std::cos(2.0 * M_PI * u2);
        return mag * std::sin(2.0 * M_PI * u2);
    }
};

struct RingBuffer {
    double* buffer;
    int size;
    int head;
    int count;
    double sum;
    RingBuffer(double* buf, int sz) : buffer(buf), size(sz), head(0), count(0), sum(0.0) {}
    void push(double value) {
        if (count == size) {
            sum -= buffer[head];
        } else {
            count++;
        }
        buffer[head] = value;
        sum += value;
        head = (head + 1) % size;
    }
    double mean() const { return count == 0 ? 0.0 : sum / count; }
    double get(int index) const {
        if (index < 0 || index >= count) return 0.0;
        int idx = (head - 1 - index + size) % size;
        return buffer[idx];
    }
};

struct CancelLatencyBuffer {
    double* buffer;
    int size;
    int head;
    int count;
    CancelLatencyBuffer(double* buf, int sz) : buffer(buf), size(sz), head(0), count(0) {}
    void push(double value) {
        buffer[head] = value;
        head = (head + 1) % size;
        if (count < size) count++;
    }
    double get_delayed(int delay) const {
        if (delay <= 0 || count == 0) return buffer[(head - 1 + size) % size];
        int idx = (head - 1 - delay + size) % size;
        if (delay >= count) return buffer[(head - count + size) % size];
        return buffer[idx];
    }
};

extern "C" void run_simulation(
    int episodes, int steps, double informed_prob, double jump_vol,
    double risk_aversion, double base_spread, double initial_price,
    double initial_inventory, uint32_t seed, int cancel_latency_ticks,
    double max_inventory, double maker_fee_bps, double taker_fee_bps,
    double* mean_pnl_paths, double* mean_inventory_paths,
    double* toxic_fill_incidence,
    double* kpi_mean_pnl, double* kpi_sharpe, double* kpi_max_dd,
    double* kpi_adverse_loss_pct, double* kpi_ruin_prob,
    double* kpi_fill_rate_pct, double* kpi_markout_5_tick,
    double* kpi_parity_verified,
    int* execution_time_ms
) {
    auto start = std::chrono::high_resolution_clock::now();

    Mulberry32 prng(seed);

    double sum_pnl[3] = {0.0, 0.0, 0.0};
    double sum_sq_pnl[3] = {0.0, 0.0, 0.0};
    double min_pnl[3] = {INFINITY, INFINITY, INFINITY};
    double max_pnl[3] = {-INFINITY, -INFINITY, -INFINITY};

    double sum_fills[3] = {0.0, 0.0, 0.0};
    double sum_markout5[3] = {0.0, 0.0, 0.0};
    double sum_markout5_sq[3] = {0.0, 0.0, 0.0};

        double dt = 1.0 / steps;
    double sqrt_dt = std::sqrt(dt);
    double vol = 0.01;
    int window_size = 20;
    double ewma_alpha = 0.06;

    double ofi_buffer_storage[3][20] = {{0}};
    RingBuffer ofi_buffers[3] = {
        RingBuffer(ofi_buffer_storage[0], window_size),
        RingBuffer(ofi_buffer_storage[1], window_size),
        RingBuffer(ofi_buffer_storage[2], window_size)
    };

    int cl_size = std::max(cancel_latency_ticks, 1) + 1;
    std::vector<double> cancel_buffer_storage_0(cl_size, 0.0);
    std::vector<double> cancel_buffer_storage_1(cl_size, 0.0);
    std::vector<double> cancel_buffer_storage_2(cl_size, 0.0);
    CancelLatencyBuffer cancel_buffers[3] = {
        CancelLatencyBuffer(cancel_buffer_storage_0.data(), cl_size),
        CancelLatencyBuffer(cancel_buffer_storage_1.data(), cl_size),
        CancelLatencyBuffer(cancel_buffer_storage_2.data(), cl_size)
    };

    double maker_fee = maker_fee_bps * 1e-4;
    double taker_fee = taker_fee_bps * 1e-4;

        for (int e = 0; e < episodes; e++) {
        double fair_value = initial_price;
        double stale_mid = initial_price;
        double prev_fair_value = initial_price;
        double inventories[3] = {initial_inventory, initial_inventory, initial_inventory};
        double pnls[3] = {0.0, 0.0, 0.0};
        double peak_pnls[3] = {0.0, 0.0, 0.0};
        double fill_prices[3][2000] = {{0}};
        int fill_sides[3][2000] = {{0}};
        int fill_times[3][2000] = {{0}};
        int fill_counts[3] = {0, 0, 0};
        std::vector<double> mid_prices(steps, 0.0);

        for (int t = 0; t < steps; t++) {
            double tau = static_cast<double>(t) / steps;

            double jump = (prng.next_float() < informed_prob) ? prng.next_gaussian() * jump_vol : 0.0;
            double diffusion = prng.next_gaussian() * vol * sqrt_dt;
            fair_value *= std::exp(diffusion + jump);

            double ret = std::log(fair_value / prev_fair_value);
            static double ewma_sigma = vol;
            ewma_sigma = std::sqrt(ewma_alpha * ret * ret + (1 - ewma_alpha) * ewma_sigma * ewma_sigma);
            prev_fair_value = fair_value;

            mid_prices[t] = fair_value;

            for (int s = 0; s < 3; s++) {
                double bid, ask, quote_mid;

                if (s == 0) {
                    quote_mid = stale_mid;
                    bid = quote_mid - base_spread / 2.0;
                    ask = quote_mid + base_spread / 2.0;
                } else if (s == 1) {
                    quote_mid = fair_value;
                    double sigma_used = ewma_sigma;
                    double skew = inventories[s] * risk_aversion * sigma_used * sigma_used * (1.0 - tau + 0.1);
                    bid = quote_mid - base_spread / 2.0 - skew;
                    ask = quote_mid + base_spread / 2.0 - skew;
                } else {
                    quote_mid = fair_value;
                    double ofi = cancel_buffers[s].get_delayed(cancel_latency_ticks);
                    double toxicity = std::abs(ofi) * informed_prob * 5.0;
                    double adj_spread = base_spread * (1.0 + toxicity * 4.0);
                    double sigma_used = ewma_sigma;
                    double skew = -inventories[s] * risk_aversion * sigma_used * sigma_used * (1.0 - tau + 0.1) * (1.0 + toxicity * 0.5);
                    bid = quote_mid - adj_spread / 2.0 + skew;
                    ask = quote_mid + adj_spread / 2.0 + skew;
                }

                bool is_informed = prng.next_float() < informed_prob;
                int fill = 0;
                double fill_price = 0.0;
                double adverse_loss = 0.0;

                if (is_informed) {
                    if (fair_value > ask + 1e-10) {
                        fill = -1;
                        fill_price = ask;
                        adverse_loss = fair_value - ask;
                    } else if (fair_value < bid - 1e-10) {
                        fill = 1;
                        fill_price = bid;
                        adverse_loss = bid - fair_value;
                    }
                } else {
                    int trade_dir = prng.next_float() < 0.5 ? 1 : -1;
                    if (trade_dir == 1 && prng.next_float() < 0.25) {
                        fill = 1;
                        fill_price = bid;
                    } else if (trade_dir == -1 && prng.next_float() < 0.25) {
                        fill = -1;
                        fill_price = ask;
                    }
                }

                if (fill != 0) {
                    if (fill == 1) {
                        pnls[s] += quote_mid - fill_price;
                    } else {
                        pnls[s] += fill_price - quote_mid;
                    }
                    pnls[s] -= adverse_loss;
                    pnls[s] += maker_fee * fill_price;
                    inventories[s] += fill;

                    if (fill_counts[s] < 1000) {
                        fill_prices[s][fill_counts[s]] = fill_price;
                        fill_sides[s][fill_counts[s]] = fill;
                        fill_times[s][fill_counts[s]] = t;
                        fill_counts[s]++;
                    }
                }

                if (std::abs(inventories[s]) > max_inventory && fill == 0) {
                    int unwind_fill = (inventories[s] > 0) ? -1 : 1;
                    double unwind_price = (unwind_fill == 1) ? bid : ask;
                    if (unwind_fill == 1) {
                        pnls[s] += quote_mid - unwind_price - taker_fee * unwind_price;
                    } else {
                        pnls[s] += unwind_price - quote_mid - taker_fee * unwind_price;
                    }
                    inventories[s] += unwind_fill;
                }

                if (s == 2 && fill != 0) {
                    ofi_buffers[s].push(fill * (is_informed ? 1.0 : 0.0));
                    cancel_buffers[s].push(fill * (is_informed ? 1.0 : 0.0));
                } else if (s == 2) {
                    ofi_buffers[s].push(0.0);
                    cancel_buffers[s].push(0.0);
                }

                int idx = s * steps + t;
                mean_pnl_paths[idx] += pnls[s];
                mean_inventory_paths[idx] += inventories[s];
                if (fill != 0 && is_informed) {
                    toxic_fill_incidence[t] += 1.0;
                }

                if (pnls[s] > peak_pnls[s]) peak_pnls[s] = pnls[s];
            }

            stale_mid = fair_value;
        }

        for (int s = 0; s < 3; s++) {
            sum_pnl[s] += pnls[s];
            sum_sq_pnl[s] += pnls[s] * pnls[s];
            if (pnls[s] < min_pnl[s]) min_pnl[s] = pnls[s];
            if (pnls[s] > max_pnl[s]) max_pnl[s] = pnls[s];

            sum_fills[s] += fill_counts[s];
            for (int i = 0; i < fill_counts[s]; i++) {
                int ft = fill_times[s][i];
                int markout_idx = std::min(ft + 5, steps - 1);
                int side = fill_sides[s][i];
                double fp = fill_prices[s][i];
                double future_mid = mid_prices[markout_idx];
                sum_markout5[s] += side * (future_mid - fp);
                sum_markout5_sq[s] += (side * (future_mid - fp)) * (side * (future_mid - fp));
            }
        }
    }

    double inv_episodes = 1.0 / episodes;
    double total_opportunities = episodes * steps;

    for (int s = 0; s < 3; s++) {
        double mean = sum_pnl[s] * inv_episodes;
        double variance = sum_sq_pnl[s] * inv_episodes - mean * mean;
        double std = std::max(0.0, variance);
        double sharpe = std > 0 ? mean / std::sqrt(std) : 0.0;
        double max_dd = max_pnl[s] - min_pnl[s];
        double adverse_loss_pct = max_pnl[s] != 0 ? ((max_pnl[s] - mean) / std::abs(max_pnl[s])) * 100.0 : 0.0;
        double ruin_prob = min_pnl[s] < -1000.0 ? 1.0 : 0.0;
        double fill_rate_pct = total_opportunities > 0 ? (sum_fills[s] / total_opportunities) * 100.0 : 0.0;
        double markout_5_tick = sum_fills[s] > 0 ? sum_markout5[s] / sum_fills[s] : 0.0;
        double parity_verified = 0.0;

        kpi_mean_pnl[s] = mean;
        kpi_sharpe[s] = sharpe;
        kpi_max_dd[s] = max_dd;
        kpi_adverse_loss_pct[s] = adverse_loss_pct;
        kpi_ruin_prob[s] = ruin_prob;
        kpi_fill_rate_pct[s] = fill_rate_pct;
        kpi_markout_5_tick[s] = markout_5_tick;
        kpi_parity_verified[s] = parity_verified;
    }

    for (int i = 0; i < 3 * steps; i++) {
        mean_pnl_paths[i] *= inv_episodes;
        mean_inventory_paths[i] *= inv_episodes;
    }
    for (int i = 0; i < steps; i++) {
        toxic_fill_incidence[i] *= inv_episodes;
    }

    auto end = std::chrono::high_resolution_clock::now();
    *execution_time_ms = static_cast<int>(std::chrono::duration<double, std::milli>(end - start).count());
}

extern "C" void run_historical_replay(
    int n_ticks,
    const double* prices,
    const double* signed_flows,
    double risk_aversion, double base_spread, double initial_inventory,
    int cancel_latency_ticks, double max_inventory,
    double maker_fee_bps, double taker_fee_bps,
    double* pnl_paths, double* inventory_paths, double* toxic_fill_incidence,
    double* kpi_mean_pnl, double* kpi_sharpe, double* kpi_max_dd,
    double* kpi_adverse_loss_pct, double* kpi_ruin_prob,
    double* kpi_fill_rate_pct, double* kpi_markout_5_tick,
    double* kpi_parity_verified,
    int* execution_time_ms
) {
    auto start = std::chrono::high_resolution_clock::now();

    const int n_strategies = 3;
    const int window_size = 20;
    double ewma_alpha = 0.06;
    double ewma_sigma = 0.01;

    double pnls[3] = {0.0, 0.0, 0.0};
    double inventories[3] = {initial_inventory, initial_inventory, initial_inventory};
    double peak_pnls[3] = {0.0, 0.0, 0.0};
    double min_pnls[3] = {INFINITY, INFINITY, INFINITY};
    double max_pnls[3] = {-INFINITY, -INFINITY, -INFINITY};

    int fill_counts[3] = {0, 0, 0};
    double fill_prices[3][5000] = {{0}};
    int fill_sides[3][5000] = {{0}};
    int fill_times[3][5000] = {{0}};

    double sum_fills[3] = {0.0, 0.0, 0.0};
    double sum_markout5[3] = {0.0, 0.0, 0.0};
    double sum_markout5_sq[3] = {0.0, 0.0, 0.0};

    double maker_fee = maker_fee_bps * 1e-4;
    double taker_fee = taker_fee_bps * 1e-4;

    double ofi_buffer_storage[3][20] = {{0}};
    RingBuffer ofi_buffers[3] = {
        RingBuffer(ofi_buffer_storage[0], window_size),
        RingBuffer(ofi_buffer_storage[1], window_size),
        RingBuffer(ofi_buffer_storage[2], window_size)
    };

    int cl_size = std::max(cancel_latency_ticks, 1) + 1;
    std::vector<double> cancel_buffer_storage_0(cl_size, 0.0);
    std::vector<double> cancel_buffer_storage_1(cl_size, 0.0);
    std::vector<double> cancel_buffer_storage_2(cl_size, 0.0);
    CancelLatencyBuffer cancel_buffers[3] = {
        CancelLatencyBuffer(cancel_buffer_storage_0.data(), cl_size),
        CancelLatencyBuffer(cancel_buffer_storage_1.data(), cl_size),
        CancelLatencyBuffer(cancel_buffer_storage_2.data(), cl_size)
    };

    for (int t = 0; t < n_ticks; t++) {
        double fair_value = prices[t];
        double ofi_tick = signed_flows[t];
        double prev_price = (t > 0) ? prices[t - 1] : fair_value;

        if (t > 0) {
            double ret = std::log(fair_value / prices[t - 1]);
            ewma_sigma = std::sqrt(ewma_alpha * ret * ret + (1 - ewma_alpha) * ewma_sigma * ewma_sigma);
        }

        for (int s = 0; s < 3; s++) {
            double bid, ask, quote_mid;

            if (s == 0) {
                quote_mid = prev_price;
                double half_spread = quote_mid * base_spread / 2.0;
                bid = quote_mid - half_spread;
                ask = quote_mid + half_spread;
            } else if (s == 1) {
                quote_mid = prev_price;
                double sigma_used = ewma_sigma;
                double tau = static_cast<double>(t) / n_ticks;
                double skew = inventories[s] * risk_aversion * sigma_used * sigma_used * (1.0 - tau + 0.1);
                double half_spread = quote_mid * base_spread / 2.0;
                bid = quote_mid - half_spread - skew;
                ask = quote_mid + half_spread - skew;
            } else {
                quote_mid = prev_price;
                double ofi = cancel_buffers[s].get_delayed(cancel_latency_ticks);
                double toxicity = std::abs(ofi) * 5.0;
                double adj_spread = quote_mid * base_spread * (1.0 + toxicity * 4.0);
                double sigma_used = ewma_sigma;
                double tau = static_cast<double>(t) / n_ticks;
                double skew = -inventories[s] * risk_aversion * sigma_used * sigma_used * (1.0 - tau + 0.1) * (1.0 + toxicity * 0.5);
                bid = quote_mid - adj_spread / 2.0 + skew;
                ask = quote_mid + adj_spread / 2.0 + skew;
            }

            int fill = 0;
            double fill_price = 0.0;
            double adverse_loss = 0.0;

            if (ofi_tick > 0) {
                if (fair_value > ask + 1e-10) {
                    fill = -1;
                    fill_price = ask;
                    adverse_loss = fair_value - ask;
                }
            } else if (ofi_tick < 0) {
                if (fair_value < bid - 1e-10) {
                    fill = 1;
                    fill_price = bid;
                    adverse_loss = bid - fair_value;
                }
            } else {
                int trade_dir = (t % 2 == 0) ? 1 : -1;
                if (trade_dir == 1) {
                    fill = 1;
                    fill_price = bid;
                } else {
                    fill = -1;
                    fill_price = ask;
                }
            }

            if (fill != 0) {
                if (fill == 1) {
                    pnls[s] += quote_mid - fill_price;
                } else {
                    pnls[s] += fill_price - quote_mid;
                }
                pnls[s] -= adverse_loss;
                pnls[s] += maker_fee * fill_price;
                inventories[s] += fill;

                if (fill_counts[s] < 1000) {
                    fill_prices[s][fill_counts[s]] = fill_price;
                    fill_sides[s][fill_counts[s]] = fill;
                    fill_times[s][fill_counts[s]] = t;
                    fill_counts[s]++;
                }
            }

            if (std::abs(inventories[s]) > max_inventory && fill == 0) {
                int unwind_fill = (inventories[s] > 0) ? -1 : 1;
                double unwind_price = (unwind_fill == 1) ? bid : ask;
                if (unwind_fill == 1) {
                    pnls[s] += quote_mid - unwind_price - taker_fee * unwind_price;
                } else {
                    pnls[s] += unwind_price - quote_mid - taker_fee * unwind_price;
                }
                inventories[s] += unwind_fill;
            }

            if (s == 2 && fill != 0) {
                ofi_buffers[s].push(fill * (ofi_tick != 0 ? 1.0 : 0.0));
                cancel_buffers[s].push(fill * (ofi_tick != 0 ? 1.0 : 0.0));
            } else if (s == 2) {
                ofi_buffers[s].push(0.0);
                cancel_buffers[s].push(0.0);
            }

            int idx = s * n_ticks + t;
            pnl_paths[idx] = pnls[s];
            inventory_paths[idx] = inventories[s];
            if (fill != 0 && ofi_tick != 0) {
                toxic_fill_incidence[t] += 1.0;
            }

            if (pnls[s] > peak_pnls[s]) peak_pnls[s] = pnls[s];
            if (pnls[s] < min_pnls[s]) min_pnls[s] = pnls[s];
            if (pnls[s] > max_pnls[s]) max_pnls[s] = pnls[s];
        }
    }

    for (int s = 0; s < 3; s++) {
        double mean = pnls[s];
        double max_dd = max_pnls[s] - min_pnls[s];
        double adverse_loss_pct = max_pnls[s] != 0 ? ((max_pnls[s] - mean) / std::abs(max_pnls[s])) * 100.0 : 0.0;
        double ruin_prob = min_pnls[s] < -1000.0 ? 1.0 : 0.0;
        double sharpe = 0.0;

        int n_fills = fill_counts[s];
        double fill_rate_pct = n_fills > 0 ? (static_cast<double>(n_fills) / n_ticks) * 100.0 : 0.0;
        double markout_5_tick = 0.0;
        if (n_fills > 0) {
            double markout_sum = 0.0;
            for (int i = 0; i < n_fills; i++) {
                int ft = fill_times[s][i];
                int markout_idx = std::min(ft + 5, n_ticks - 1);
                int side = fill_sides[s][i];
                double fp = fill_prices[s][i];
                double future_mid = prices[markout_idx];
                markout_sum += side * (future_mid - fp);
            }
            markout_5_tick = markout_sum / n_fills;
        }
        double parity_verified = 0.0;

        kpi_mean_pnl[s] = mean;
        kpi_sharpe[s] = sharpe;
        kpi_max_dd[s] = max_dd;
        kpi_adverse_loss_pct[s] = adverse_loss_pct;
        kpi_ruin_prob[s] = ruin_prob;
        kpi_fill_rate_pct[s] = fill_rate_pct;
        kpi_markout_5_tick[s] = markout_5_tick;
        kpi_parity_verified[s] = parity_verified;
    }

    auto end = std::chrono::high_resolution_clock::now();
    *execution_time_ms = static_cast<int>(std::chrono::duration<double, std::milli>(end - start).count());
}