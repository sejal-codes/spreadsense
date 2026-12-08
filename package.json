{
  "name": "first_nv",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev",
    "build:wasm": "mkdir -p public/data && (command -v em++ >/dev/null 2>&1 || bash -c 'source \"$HOME/emsdk/emsdk_env.sh\" && em++ engine/sim.cpp -std=c++20 -O3 -flto -sSTRICT -sMODULARIZE=1 -sEXPORT_NAME=createSimModule -sSINGLE_FILE=1 -sENVIRONMENT=web -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 -sEXPORTED_FUNCTIONS=_run_simulation,_run_historical_replay,_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPF64,HEAP32 -o public/sim_wasm.js')",
    "build:wasm:debug": "mkdir -p public/data && (command -v em++ >/dev/null 2>&1 || bash -c 'source \"$HOME/emsdk/emsdk_env.sh\" && em++ engine/sim.cpp -std=c++20 -O0 -g -sSTRICT -sMODULARIZE=1 -sEXPORT_NAME=createSimModule -sSINGLE_FILE=1 -sENVIRONMENT=web -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 -sSAFE_HEAP=1 -sASSERTIONS=2 -sEXPORTED_FUNCTIONS=_run_simulation,_run_historical_replay,_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPF64,HEAP32 -o public/sim_wasm.js')",
    "build:wasm:node": "mkdir -p public/data && (command -v em++ >/dev/null 2>&1 || bash -c 'source \"$HOME/emsdk/emsdk_env.sh\" && em++ engine/sim.cpp -std=c++20 -O0 -g -sSTRICT -sMODULARIZE=1 -sEXPORT_NAME=createSimModule -sSINGLE_FILE=1 -sENVIRONMENT=node -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 -sSAFE_HEAP=1 -sASSERTIONS=2 -sEXPORTED_FUNCTIONS=_run_simulation,_run_historical_replay,_malloc,_free -sEXPORTED_RUNTIME_METHODS=HEAPF64,HEAP32 -o public/sim_wasm_node.js')",
    "build": "next build",
    "start": "next start",
    "lint": "eslint",
    "test:sim": "tsx scripts/test-sim.ts"
  },
  "dependencies": {
    "next": "16.5.0",
    "react": "19.3.1",
    "react-dom": "19.3.1",
    "recharts": "^3.11.3"
  },
  "devDependencies": {
    "@tailwindcss/turbopack": "4.3.3",
    "@types/node": "^20",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "eslint": "^10",
    "eslint-config-next": "16.5.0",
    "tailwindcss": "4.3.3",
    "tsx": "^4.23.15",
    "typescript": "^5"
  }
}
