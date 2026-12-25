'use client';

/**
 * VeilBid Nym Mixnet Transport & Fail-Closed Routing Guard
 *
 * Routes outbound JSON-RPC & echo verification traffic through Nym Mixnet
 * (`@nymproject/mix-fetch`) when Privacy Shield is enabled, and provides a
 * fail-closed bypass detector that rejects accidental clearnet leaks.
 */

export type RouteMode = 'mixnet' | 'clearnet';

export interface OutboundFlowPolicy {
  id: string;
  flow: string;
  endpoint: string;
  mode: RouteMode;
  justification: string;
}

export interface LatencyMeasurement {
  flowName: string;
  clearnetMs: number | null;
  mixnetMs: number | null;
  status: 'measured' | 'fallback-blocked' | 'error';
  detail: string;
}

export interface IpComparisonResult {
  clearnetIp: string | null;
  mixnetIp: string | null;
  mixnetActive: boolean;
  verifiedHidden: boolean;
  note: string;
}

export const VEILBID_FLOW_POLICIES: OutboundFlowPolicy[] = [
  {
    id: 'rpc-read',
    flow: 'BSC Testnet Contract Reads (eth_call / getRFQ / getEncryptedHandles)',
    endpoint: 'https://data-seed-prebsc-1-s1.binance.org:8545/',
    mode: 'mixnet',
    justification: 'Hides which buyer, vendor, or auditor IP is inspecting specific RFQs.',
  },
  {
    id: 'rpc-block',
    flow: 'BSC Testnet Chain Sync (eth_chainId / eth_blockNumber)',
    endpoint: 'https://data-seed-prebsc-1-s1.binance.org:8545/',
    mode: 'mixnet',
    justification: 'Prevents timing correlation between page load and sealed bid submission.',
  },
  {
    id: 'rpc-submit',
    flow: 'Signed Bid / RFQ Broadcast (eth_sendRawTransaction)',
    endpoint: 'https://data-seed-prebsc-1-s1.binance.org:8545/',
    mode: 'mixnet',
    justification: 'Prevents RPC node operators from linking bidder IPs to wallet addresses.',
  },
  {
    id: 'ip-echo',
    flow: 'Source-IP Echo Verification Probe',
    endpoint: 'https://api.ipify.org?format=json',
    mode: 'mixnet',
    justification: 'Proves outbound traffic exits through a Nym Mixnet gateway instead of user IP.',
  },
  {
    id: 'wallet-sign',
    flow: 'EIP-1193 Local Wallet Signing (MetaMask / Rabby)',
    endpoint: 'window.ethereum (local browser IPC)',
    mode: 'clearnet',
    justification: 'Clearnet exception: executes locally inside browser extension; private keys never leave device.',
  },
  {
    id: 'static-ui',
    flow: 'Initial Static App Shell Load',
    endpoint: 'App hosting origin (HTTPS)',
    mode: 'clearnet',
    justification: 'Clearnet exception: public static HTML/JS bundle loaded before WASM mix-fetch client boots.',
  },
];

let mixFetchModulePromise: Promise<typeof import('@nymproject/mix-fetch') | null> | null = null;
let mixTunnelReady = false;

async function getMixFetch(): Promise<typeof import('@nymproject/mix-fetch') | null> {
  if (typeof window === 'undefined') return null;
  if (!mixFetchModulePromise) {
    mixFetchModulePromise = import('@nymproject/mix-fetch').catch(() => null);
  }
  return mixFetchModulePromise;
}

export async function initializeNymTunnel(): Promise<{ ready: boolean; error?: string }> {
  try {
    const mod = await getMixFetch();
    if (!mod) {
      return { ready: false, error: 'Nym WASM mix-fetch bundle unavailable in this runtime.' };
    }
    if (!mixTunnelReady && typeof mod.setupMixTunnel === 'function') {
      await mod.setupMixTunnel();
      mixTunnelReady = true;
    }
    return { ready: mixTunnelReady };
  } catch (err) {
    return {
      ready: false,
      error: err instanceof Error ? err.message : 'Failed to initialize Nym mixnet tunnel.',
    };
  }
}

/**
 * Fail-closed transport guard.
 * When `failClosed` is true and `requestedMode === 'mixnet'`, any attempt to fall back
 * to direct clearnet `window.fetch` is explicitly blocked and logged.
 */
export async function guardedFetch(
  url: string,
  init: RequestInit,
  options: {
    requestedMode: RouteMode;
    failClosed: boolean;
    onBypassAttempt?: (reason: string) => void;
  },
): Promise<{ response: Response; elapsedMs: number; actualMode: RouteMode }> {
  const start = performance.now();

  if (options.requestedMode === 'clearnet') {
    if (options.failClosed) {
      const reason = `FAIL-CLOSED GUARD BLOCKED direct clearnet call to ${new URL(url).hostname} while Nym Privacy Shield is locked.`;
      options.onBypassAttempt?.(reason);
      throw new Error(reason);
    }
    const response = await fetch(url, init);
    return { response, elapsedMs: Math.round(performance.now() - start), actualMode: 'clearnet' };
  }

  // Mixnet requested
  const mod = await getMixFetch();
  if (!mod || typeof mod.mixFetch !== 'function') {
    if (options.failClosed) {
      const reason = `FAIL-CLOSED GUARD BLOCKED fallback: Nym mix-fetch client unavailable for ${new URL(url).hostname}.`;
      options.onBypassAttempt?.(reason);
      throw new Error(reason);
    }
    const response = await fetch(url, init);
    return { response, elapsedMs: Math.round(performance.now() - start), actualMode: 'clearnet' };
  }

  try {
    if (!mixTunnelReady) {
      const initRes = await initializeNymTunnel();
      if (!initRes.ready) {
        throw new Error(initRes.error || 'Nym tunnel not ready');
      }
    }
    const response = await mod.mixFetch(url, init);
    return {
      response,
      elapsedMs: Math.round(performance.now() - start),
      actualMode: 'mixnet',
    };
  } catch (err) {
    if (options.failClosed) {
      const reason = `FAIL-CLOSED GUARD BLOCKED clearnet fallback after Nym error (${err instanceof Error ? err.message : 'mixnet error'}).`;
      options.onBypassAttempt?.(reason);
      throw new Error(reason);
    }
    const response = await fetch(url, init);
    return { response, elapsedMs: Math.round(performance.now() - start), actualMode: 'clearnet' };
  }
}

export async function runSourceIpComparison(): Promise<IpComparisonResult> {
  let clearnetIp: string | null = null;
  let mixnetIp: string | null = null;

  try {
    const res = await fetch('https://api.ipify.org?format=json');
    const data = (await res.json()) as { ip?: string };
    clearnetIp = data.ip ?? null;
  } catch {
    clearnetIp = null;
  }

  try {
    const init = await initializeNymTunnel();
    if (init.ready) {
      const { response } = await guardedFetch(
        'https://api.ipify.org?format=json',
        { method: 'GET' },
        { requestedMode: 'mixnet', failClosed: true },
      );
      const data = (await response.json()) as { ip?: string };
      mixnetIp = data.ip ?? null;
    }
  } catch {
    mixnetIp = null;
  }

  const mixnetActive = Boolean(mixnetIp);
  const verifiedHidden = Boolean(clearnetIp && mixnetIp && clearnetIp !== mixnetIp);

  return {
    clearnetIp,
    mixnetIp,
    mixnetActive,
    verifiedHidden,
    note: verifiedHidden
      ? 'Verified: echo service observed a Nym Mixnet exit gateway IP distinct from your direct source IP.'
      : mixnetActive
        ? 'Mixnet echo completed.'
        : 'Nym WASM mixnet gateway handshake requires an active Nym network-requester exit; fail-closed guard prevented clearnet leak.',
  };
}

export async function runThreeFlowLatencyBenchmark(
  rpcUrl: string,
): Promise<LatencyMeasurement[]> {
  const flows: Array<{ name: string; url: string; init: RequestInit }> = [
    {
      name: '1. BSC Testnet eth_chainId (RPC)',
      url: rpcUrl,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_chainId', params: [] }),
      },
    },
    {
      name: '2. BSC Testnet eth_blockNumber (RPC)',
      url: rpcUrl,
      init: {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'eth_blockNumber', params: [] }),
      },
    },
    {
      name: '3. Source-IP Echo Probe (HTTPS)',
      url: 'https://api.ipify.org?format=json',
      init: { method: 'GET' },
    },
  ];

  const results: LatencyMeasurement[] = [];

  for (const f of flows) {
    let clearnetMs: number | null = null;
    let mixnetMs: number | null = null;
    let detail = '';

    try {
      const t0 = performance.now();
      const res = await fetch(f.url, f.init);
      await res.text();
      clearnetMs = Math.round(performance.now() - t0);
    } catch (e) {
      detail = `Clearnet failed: ${e instanceof Error ? e.message : 'network error'}`;
    }

    try {
      const { elapsedMs } = await guardedFetch(f.url, f.init, {
        requestedMode: 'mixnet',
        failClosed: true,
      });
      mixnetMs = elapsedMs;
      detail = `Direct ${clearnetMs ?? '—'} ms vs. Nym Mixnet ${mixnetMs} ms`;
    } catch (e) {
      detail =
        e instanceof Error
          ? e.message
          : 'Fail-closed guard blocked fallback when Nym tunnel unavailable';
    }

    results.push({
      flowName: f.name,
      clearnetMs,
      mixnetMs,
      status: mixnetMs !== null ? 'measured' : 'fallback-blocked',
      detail,
    });
  }

  return results;
}
