# Σ SpreadSense

**Deterministic C++20 WebAssembly Market-Making & Adverse Selection Workbench**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-spreadsense--steel.vercel.app-00d084?style=for-the-badge&logo=vercel&logoColor=white)](https://spreadsense-steel.vercel.app/)
[![C++20](https://img.shields.io/badge/Engine-C%2B%2B20%20WASM-00599C?style=for-the-badge&logo=cplusplus&logoColor=white)](./engine/sim.cpp)
[![Next.js](https://img.shields.io/badge/Frontend-Next.js%20%2F%20TypeScript-111827?style=for-the-badge&logo=nextdotjs&logoColor=white)](./src)
[![NVIDIA NIM](https://img.shields.io/badge/AI%20Copilot-Nemotron%203%20Ultra-76B900?style=for-the-badge&logo=nvidia&logoColor=white)](./src/app)

**SpreadSense** ([spreadsense-steel.vercel.app](https://spreadsense-steel.vercel.app/)) is a high-throughput electronic market-making simulator and liquidity-shock workbench compiled from **C++20 to WebAssembly (`-O3 -flto`)**. It evaluates how quoting engines behave under toxic order flow, jump-diffusion price shocks, cancel latency, and maker-taker fee schedules—executing **1,000,000+ Monte Carlo simulation ticks in ~240 ms** (~4.15M ticks/sec) directly inside the browser with zero backend compute.

---

## Key Capabilities

* **Zero-Allocation C++20 WASM Core (`engine/sim.cpp`):** Runs paired-path Monte Carlo simulations ($E$ episodes $\times$ $T$ ticks) and historical crash replays in $O(E \cdot T)$ time and $O(T)$ auxiliary space using flat linear heap buffers (`HEAPF64`) and deterministic `Mulberry32` PRNG seeding.
* **Three Competing Quoting Engines (Paired-Path Variance Reduction):**
  1. **Naive Fixed-Spread:** Symmetric quoting around mid-price $S_t$ with static half-spread $\delta_0$—exposing classic adverse selection ("picking-off") bleed during informed sweeps.
  2. **Avellaneda-Stoikov Inventory Control:** Continuous-time reservation price and optimal spread skewing under CARA utility ($\gamma$) and finite horizon $(T - t)$.
  3. **OFI Toxicity-Adaptive:** Real-time Order Flow Imbalance ring-buffer estimator that dynamically widens the toxic side of the book and skews quotes ahead of informed directional pressure.
* **Dual Simulation Regimes:**
  * **Synthetic Monte Carlo:** Configurable informed-trader arrival probability ($\alpha$), jump volatility ($\sigma_J$), risk aversion ($\gamma$), cancel latency (in ticks), max inventory caps, and maker/taker bps fees.
  * **Historical Crash Replay:** Tick-by-tick microstructure stress testing across asymmetric liquidity shock regimes (e.g., `ETH-USDT Flash Liquidity Shock`, 2,500 ticks).
* **Microstructure Risk Telemetry:** Computes Mean P&L, Sharpe Ratio, Maximum Drawdown, Adverse Selection Loss %, Ruin Probability, Fill Rate %, and **5-Tick Post-Fill Markout**.
* **NVIDIA Nemotron 3 Ultra Risk Copilot:** Integrates `nvidia/nemotron-3-ultra-550b-a55b` via NVIDIA NIM to audit strategy KPIs, diagnose toxic fill regimes, and translate macro liquidity shocks into parameter stress tests with transparent token telemetry.

---

## Mathematical Formulation

### 1. Mid-Price Dynamics & Toxic Flow
At each discrete tick $t \in \{0, \dots, T-1\}$, mid-price evolves under diffusive volatility $\sigma$ plus informed jump arrivals $J_t \sim \text{Bernoulli}(\alpha)$:

$$S_{t+1} = S_t + \sigma \sqrt{\Delta t}\, Z_t + J_t \cdot d_t \cdot \sigma_J, \qquad d_t \in \{-1, +1\}$$

When an informed sweep occurs ($d_t = +1$), resting ask quotes posted prior to cancel latency $\tau_{\text{cancel}}$ are adversely filled at stale prices before the market maker can re-quote.

### 2. Avellaneda-Stoikov Reservation Price & Spread
Given current inventory $q_t$, risk aversion $\gamma$, and remaining horizon $\tau = 1 - \frac{t}{T}$:

$$r(s, q, t) = S_t - q_t \cdot \gamma \cdot \sigma^2 \cdot \tau$$

$$\delta_{\text{bid/ask}} = \frac{\delta_0}{2} + \frac{1}{\gamma} \ln\!\left(1 + \frac{\gamma}{\kappa}\right) \pm \lambda_{\text{skew}} \cdot q_t$$

### 3. OFI Toxicity-Adaptive Quoting
Using an $O(1)$ circular ring buffer over the trailing $W$ ticks of signed order flow $\text{OFI}_t$:

$$\widehat{\rho}_t = \frac{\sum_{k=0}^{W-1} \text{OFI}_{t-k}}{\sum_{k=0}^{W-1} \vert{}\text{OFI}_{t-k}\vert{} + \epsilon} \in [-1, 1]$$

Quotes expand asymmetrically against toxic flow direction ($\delta_{\text{ask}} \propto \max(0, \widehat{\rho}_t)$, $\delta_{\text{bid}} \propto \max(0, -\widehat{\rho}_t)$) while clamping exposure at `Max Inventory`.

### 4. Post-Fill Markout (5-Tick Adverse Selection Metric)
For every executed fill of size $\Delta q_t$ at execution price $P^{\text{exec}}_t$:

$$\text{Markout}_{5} = \text{sign}(\Delta q_t) \cdot \left(S_{t+5} - P^{\text{exec}}_t\right)$$

Negative markout directly isolates information leakage and stale-quote pick-off prior to inventory unwinding.

---

## System Architecture

```text
┌──────────────────────────────────────────────────────────────────────┐
│                     Next.js 14 / TypeScript UI                       │
│   Parameter Sliders │ Trajectory Canvas │ KPI Matrix │ AI Copilot    │
└──────────────┬───────────────────────────────────────┬───────────────┘
               │ Flat Float64Array (HEAPF64)           │ REST (/api/*)
               ▼                                       ▼
┌──────────────────────────────┐       ┌───────────────────────────────┐
│   C++20 WebAssembly Engine   │       │    NVIDIA NIM Inference       │
│  • engine/sim.cpp (-O3 -flto)│       │  • nemotron-3-ultra-550b-a55b │
│  • Mulberry32 PRNG           │       │  • KPI Microstructure Audit   │
│  • O(1) OFI Ring Buffer      │       │  • Shock Parameter Synthesis  │
│  • Zero per-tick heap alloc  │       │                               │
└──────────────────────────────┘       └───────────────────────────────┘
