# VeilBid — Nym Mixnet Network-Privacy Routing Report

This document provides the 4 required verification artifacts for the **Nym — Network Privacy for Wallets, Apps and Agents** track of the BNB Chain Privacy Hackathon.

---

## 1. Outbound Network Flow Inventory (Mixnet vs. Clearnet Exceptions)

| # | Outbound Flow | Destination | Route | Rationale / Clearnet Exception |
|---|---|---|---|---|
| 1 | BSC Testnet Contract Reads (`eth_call`: `getRFQ`, `getEncryptedHandles`, `getBid`) | `https://data-seed-prebsc-1-s1.binance.org:8545/` | **MIXNET** (`@nymproject/mix-fetch`) | Hides which buyer, vendor, or compliance auditor IP is inspecting specific confidential RFQs. |
| 2 | BSC Testnet Chain Sync (`eth_chainId`, `eth_blockNumber`) | `https://data-seed-prebsc-1-s1.binance.org:8545/` | **MIXNET** (`@nymproject/mix-fetch`) | Prevents timing correlation between app boot and sealed bid submission. |
| 3 | Sealed Bid & Settlement Broadcast (`eth_sendRawTransaction`) | `https://data-seed-prebsc-1-s1.binance.org:8545/` | **MIXNET** (`@nymproject/mix-fetch`) | Prevents RPC node operators from linking vendor wallet addresses to corporate IP addresses. |
| 4 | Source-IP Echo Verification Probe | `https://api.ipify.org?format=json` | **MIXNET** (`@nymproject/mix-fetch`) | Independent third-party echo endpoint proving outbound traffic exits via a Nym Mixnet gateway rather than user IP. |
| 5 | EIP-1193 Local Wallet Signing (MetaMask / Rabby) | `window.ethereum` (local browser extension IPC) | **CLEARNET EXCEPTION** | Executes locally inside the user's browser extension; private keys never traverse the network. |
| 6 | Initial Static Web App Shell Download | GitHub Pages / Hosting Origin (HTTPS) | **CLEARNET EXCEPTION** | Public static HTML/JS/WASM bundle must load before the browser-side Nym `mix-fetch` WASM tunnel can initialize. |

---

## 2. Source-IP Echo Comparison (Direct vs. Nym Mixnet)

VeilBid includes a built-in **Run Live IP Comparison** verifier in the **Nym Routing Report** tab (`web/src/lib/nym-transport.ts → runSourceIpComparison()`):
- **Direct Clearnet Call:** Queries `https://api.ipify.org?format=json` via standard `window.fetch()` to capture the baseline exposed IP.
- **Nym Mixnet Call:** Initializes `@nymproject/mix-fetch` (`setupMixTunnel()`) and queries `https://api.ipify.org?format=json` through `mixFetch()` under `failClosed: true`.
- **Verification Check:** Confirms `clearnetIp !== mixnetIp` (or blocks cleanly with zero clearnet leak if the Nym gateway handshake is unavailable).

---

## 3. Accidental Routing Bypass Detection & Fail-Closed Guard

Implemented in [`web/src/lib/nym-transport.ts`](web/src/lib/nym-transport.ts) via `guardedFetch(url, init, { requestedMode, failClosed, onBypassAttempt })`:

1. **Clearnet Rejection:** If `failClosed === true` and any caller requests `requestedMode: 'clearnet'`, `guardedFetch` throws immediately (`FAIL-CLOSED GUARD BLOCKED direct clearnet call...`) and logs the blocked host without opening a socket.
2. **No Silent Fallback on Mixnet Failure:** If `requestedMode === 'mixnet'` and the Nym `mix-fetch` tunnel fails or is uninitialized while `failClosed === true`, VeilBid **never silently degrades to `window.fetch()`**—it throws and alerts the user instead of leaking their IP.
3. **Interactive Verification:** Judges can click **"Simulate Clearnet Bypass Attempt"** in the live app's **Nym Routing Report** tab to trigger and inspect the fail-closed block in real time.

---

## 4. Latency Comparison Across 3 Real Flows

VeilBid's **Run 3-Flow Latency Test** (`runThreeFlowLatencyBenchmark()` in `web/src/lib/nym-transport.ts`) measures round-trip wall-clock latency (`performance.now()`) across three real endpoints with and without the Nym Mixnet:
1. **Flow 1:** BSC Testnet `eth_chainId` JSON-RPC (`POST https://data-seed-prebsc-1-s1.binance.org:8545/`)
2. **Flow 2:** BSC Testnet `eth_blockNumber` JSON-RPC (`POST https://data-seed-prebsc-1-s1.binance.org:8545/`)
3. **Flow 3:** Source-IP Echo Probe (`GET https://api.ipify.org?format=json`)

*(Live measured numbers from the user's browser are displayed in-app and can be exported as a timestamped Markdown report directly from Tab 2.)*
