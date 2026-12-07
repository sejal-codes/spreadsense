#!/usr/bin/env python3
"""
Generate deterministic synthetic market tick datasets for crash replay.
Outputs compact JSON tick datasets to public/data/
"""

import json
import os
import sys
import math
import random
from typing import List, Tuple, Dict, Any
from datetime import datetime

DATA_DIR = os.path.join(os.path.dirname(__file__), '..', 'public', 'data')

SEED = 42

def mulberry32(state: List[int]) -> int:
    state[0] = (state[0] + 0x6D2B79F5) & 0xFFFFFFFF
    z = state[0]
    z = (z ^ (z >> 15)) * 0x2127599B & 0xFFFFFFFF
    z = (z ^ (z >> 15)) * 0xCAF100F5 & 0xFFFFFFFF
    return (z ^ (z >> 16)) & 0xFFFFFFFF

def mulberry32_float(state: List[int]) -> float:
    return mulberry32(state) / 4294967296.0

def mulberry32_gaussian(state: List[int], spare: List[float], has_spare: List[bool]) -> float:
    if has_spare[0]:
        has_spare[0] = False
        return spare[0]
    has_spare[0] = True
    u1 = max(mulberry32_float(state), 1e-12)
    u2 = mulberry32_float(state)
    mag = math.sqrt(-2.0 * math.log(u1))
    spare[0] = mag * math.cos(2.0 * math.pi * u2)
    return mag * math.sin(2.0 * math.pi * u2)

def generate_crash_replay(symbol: str, target_ticks: int, seed: int) -> Tuple[List[int], List[float], List[float]]:
    """Generate BTC crash replay with volatility cascade and toxic order flow."""
    state = [seed]
    spare = [0.0]
    has_spare = [False]
    
    base_price = 50000.0 if 'BTC' in symbol else 3000.0
    vol = 0.02
    jump_vol = 0.05
    informed_prob = 0.15
    
    hawkes_lambda = 0.1
    hawkes_alpha = 0.5
    hawkes_beta = 0.3
    
    timestamps = []
    prices = []
    signed_flows = []
    
    current_price = base_price
    current_time = 1667952000000
    
    for i in range(target_ticks):
        dt = 1.0 + mulberry32_gaussian(state, spare, has_spare) * 0.1
        current_time += int(dt * 100)
        
        hawkes_lambda = max(0.01, hawkes_lambda * math.exp(-hawkes_beta * dt) + hawkes_alpha * abs(signed_flows[-1]) if signed_flows else hawkes_lambda)
        
        jump = 0.0
        if mulberry32_float(state) < informed_prob:
            jump = mulberry32_gaussian(state, spare, has_spare) * jump_vol
        
        diffusion = mulberry32_gaussian(state, spare, has_spare) * vol
        current_price *= math.exp(diffusion + jump - 0.5 * vol * vol * dt)
        current_price = max(current_price, base_price * 0.5)
        
        ofi = mulberry32_gaussian(state, spare, has_spare) * hawkes_lambda * 100
        if mulberry32_float(state) < 0.3:
            ofi *= 3.0
        
        timestamps.append(current_time)
        prices.append(current_price)
        signed_flows.append(ofi)
    
    return timestamps, prices, signed_flows

def generate_liquidity_shock(symbol: str, target_ticks: int, seed: int) -> Tuple[List[int], List[float], List[float]]:
    """Generate ETH liquidity shock with asymmetric order flow."""
    state = [seed]
    spare = [0.0]
    has_spare = [False]
    
    base_price = 50000.0 if 'BTC' in symbol else 3000.0
    vol = 0.015
    jump_vol = 0.03
    informed_prob = 0.1
    
    timestamps = []
    prices = []
    signed_flows = []
    
    current_price = base_price
    current_time = 1668038400000
    
    liquidity_regime = 0
    regime_timer = 0
    
    for i in range(target_ticks):
        dt = 1.0 + mulberry32_gaussian(state, spare, has_spare) * 0.1
        current_time += int(dt * 100)
        
        regime_timer -= 1
        if regime_timer <= 0 and mulberry32_float(state) < 0.005:
            liquidity_regime = 1 if liquidity_regime == 0 else 0
            regime_timer = int(200 + mulberry32_float(state) * 300)
        
        jump = 0.0
        if mulberry32_float(state) < informed_prob:
            jump = mulberry32_gaussian(state, spare, has_spare) * jump_vol
        
        diffusion = mulberry32_gaussian(state, spare, has_spare) * vol
        current_price *= math.exp(diffusion + jump - 0.5 * vol * vol * dt)
        current_price = max(current_price, base_price * 0.6)
        
        if liquidity_regime == 1:
            ofi = mulberry32_gaussian(state, spare, has_spare) * 500
            if mulberry32_float(state) < 0.7:
                ofi = -abs(ofi) * 2.0
        else:
            ofi = mulberry32_gaussian(state, spare, has_spare) * 50
        
        timestamps.append(current_time)
        prices.append(current_price)
        signed_flows.append(ofi)
    
    return timestamps, prices, signed_flows

def save_dataset(dataset_id: str, timestamps: List[int], midPrices: List[float], signedOrderFlow: List[float], metadata: Dict[str, Any]):
    output = {
        "timestamps": timestamps,
        "midPrices": midPrices,
        "signedOrderFlow": signedOrderFlow,
        "metadata": metadata
    }
    
    filepath = os.path.join(DATA_DIR, f"{dataset_id}.json")
    with open(filepath, 'w') as f:
        json.dump(output, f, separators=(',', ':'))
    
    print(f"Saved {filepath} ({len(timestamps)} ticks)")

def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    
    datasets = [
        {
            "id": "btc_crash_replay",
            "symbol": "BTCUSDT",
            "description": "BTC-USDT Volatility Cascade (FTX collapse period)",
            "n_ticks": 2500,
            "date": "2022-11-08",
            "generator": generate_crash_replay,
            "seed": SEED
        },
        {
            "id": "eth_flash_liquidity",
            "symbol": "ETHUSDT",
            "description": "ETH-USDT Flash Liquidity Shock",
            "n_ticks": 2500,
            "date": "2022-11-09",
            "generator": generate_liquidity_shock,
            "seed": SEED + 1
        }
    ]
    
    for dataset in datasets:
        print(f"\n=== Generating {dataset['id']} ===")
        
        timestamps, midPrices, signedOrderFlow = dataset['generator'](
            dataset['symbol'], dataset['n_ticks'], dataset['seed']
        )
        
        metadata = {
            "symbol": dataset['symbol'],
            "description": dataset['description'],
            "n_ticks": len(timestamps),
            "source": "synthetic",
            "date": dataset['date'],
            "generated_at": datetime.utcnow().isoformat() + 'Z'
        }
        
        save_dataset(dataset['id'], timestamps, midPrices, signedOrderFlow, metadata)
    
    print("\n=== All datasets generated successfully ===")

if __name__ == "__main__":
    main()