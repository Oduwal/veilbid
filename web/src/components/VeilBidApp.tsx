'use client';

import React, { useEffect, useState } from 'react';
import { createPublicClient, http } from 'viem';
import { bscTestnet } from 'viem/chains';
import {
  Shield,
  Lock,
  Unlock,
  Eye,
  EyeOff,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  Radio,
  FileCheck2,
  ExternalLink,
  Activity,
  KeyRound,
  Layers,
  Wallet,
  RefreshCw,
  Download,
} from 'lucide-react';
import {
  BSC_TESTNET_CHAIN_ID,
  BSC_TESTNET_RPC_URL,
  VEILBID_ABI,
  VEILBID_CONTRACT_ADDRESS,
  ZAMA_BSC_TESTNET_ADDRESSES,
  bscScanAddressUrl,
} from '@/lib/contracts';
import {
  VEILBID_FLOW_POLICIES,
  guardedFetch,
  runSourceIpComparison,
  runThreeFlowLatencyBenchmark,
  type IpComparisonResult,
  type LatencyMeasurement,
} from '@/lib/nym-transport';

type ActiveTab = 'deal-room' | 'nym-report' | 'architecture';
type Persona = 'buyer' | 'winner' | 'loser' | 'auditor';
type DemoStage = 0 | 1 | 2 | 3 | 4;

interface DemoBid {
  id: string;
  firm: string;
  wallet: string;
  clearAmountUsd: number;
  ciphertextHandle: string;
  submittedViaNym: boolean;
  isWinner: boolean;
  isOverBudget: boolean;
}

const MAYA_BUDGET_USD = 40000;
const MAYA_BUDGET_HANDLE = '0xe654c8b3efc1cddbe8fb18f39f484797ea40a7fefaff000000000000610500';
const WINNING_BID_HANDLE = '0x7742b68575b0ccfd113c74c5e5ee9c358ce9248614ff000000000000610500';

const DEMO_BIDS: DemoBid[] = [
  {
    id: 'bid-a',
    firm: 'SentinelSec Audits',
    wallet: '0x7099...79C8',
    clearAmountUsd: 42000,
    ciphertextHandle: '0x3a91f4d20c8b7e12a9034b81f0d2a5c19b4081e72c00000000000000610500',
    submittedViaNym: true,
    isWinner: false,
    isOverBudget: true,
  },
  {
    id: 'bid-b',
    firm: 'CipherAudit Labs',
    wallet: '0x3C44...93BC',
    clearAmountUsd: 34500,
    ciphertextHandle: WINNING_BID_HANDLE,
    submittedViaNym: true,
    isWinner: true,
    isOverBudget: false,
  },
  {
    id: 'bid-c',
    firm: 'ShieldCore Security',
    wallet: '0x90F7...b906',
    clearAmountUsd: 38000,
    ciphertextHandle: '0xb810e2f91d4a6c73f29a0841e6b3d7a801f9c2431a00000000000000610500',
    submittedViaNym: true,
    isWinner: false,
    isOverBudget: false,
  },
];

function formatUsd(n: number): string {
  return `$${n.toLocaleString('en-US')}`;
}

export default function VeilBidApp() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('deal-room');
  const [stage, setStage] = useState<DemoStage>(0);
  const [persona, setPersona] = useState<Persona>('buyer');
  const [nymShieldEnabled, setNymShieldEnabled] = useState<boolean>(true);
  const [failClosedEnabled, setFailClosedEnabled] = useState<boolean>(true);
  const [connectedWallet, setConnectedWallet] = useState<string | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [walletError, setWalletError] = useState<string | null>(null);

  // Nym Routing Report live state
  const [ipResult, setIpResult] = useState<IpComparisonResult | null>(null);
  const [ipLoading, setIpLoading] = useState(false);
  const [benchmarks, setBenchmarks] = useState<LatencyMeasurement[]>([]);
  const [benchLoading, setBenchLoading] = useState(false);
  const [bypassAlert, setBypassAlert] = useState<string | null>(null);

  // Live BSC Testnet Chain ID 97 telemetry
  const [liveBlock, setLiveBlock] = useState<string | null>(null);
  const [cusdcVerifiedLive, setCusdcVerifiedLive] = useState<boolean>(false);
  const [liveRfqCount, setLiveRfqCount] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function loadChainTelemetry() {
      try {
        const client = createPublicClient({
          chain: bscTestnet,
          transport: http(BSC_TESTNET_RPC_URL),
        });
        const [bn, code] = await Promise.all([
          client.getBlockNumber(),
          client.getCode({ address: ZAMA_BSC_TESTNET_ADDRESSES.cUSDCMock }),
        ]);
        if (cancelled) return;
        setLiveBlock(bn.toString());
        setCusdcVerifiedLive(Boolean(code && code !== '0x'));
        if (VEILBID_CONTRACT_ADDRESS) {
          const count = await client.readContract({
            address: VEILBID_CONTRACT_ADDRESS,
            abi: VEILBID_ABI,
            functionName: 'nextRfqId',
          });
          if (!cancelled) setLiveRfqCount(count.toString());
        }
      } catch {
        // Keep UI resilient if public RPC rate-limits
      }
    }
    void loadChainTelemetry();
    return () => {
      cancelled = true;
    };
  }, []);

  function handleDownloadRoutingReport() {
    const lines = [
      '# VeilBid Live Nym Mixnet Routing Report',
      `Generated: ${new Date().toISOString()}`,
      `Fail-Closed Lock: ${failClosedEnabled ? 'ENABLED' : 'DISABLED'}`,
      '',
      '## 1. Outbound Flow Policy',
      ...VEILBID_FLOW_POLICIES.map(
        (p) => `- [${p.mode.toUpperCase()}] ${p.flow} -> ${p.endpoint} (${p.justification})`,
      ),
      '',
      '## 2. Source-IP Echo Comparison',
      ipResult
        ? `- Direct IP: ${ipResult.clearnetIp ?? 'N/A'}\n- Mixnet IP: ${ipResult.mixnetIp ?? 'Fail-Closed Guarded'}\n- Note: ${ipResult.note}`
        : '- Not yet run in this session (click "Run Live IP Comparison" first).',
      '',
      '## 3. Bypass Guard Status',
      bypassAlert ? `- Last test result: ${bypassAlert}` : '- Fail-closed guard active.',
      '',
      '## 4. 3-Flow Latency Benchmark',
      ...(benchmarks.length > 0
        ? benchmarks.map(
            (b) =>
              `- ${b.flowName}: Direct=${b.clearnetMs ?? 'ERR'}ms | Mixnet=${b.mixnetMs ?? 'Guarded'}ms (${b.detail})`,
          )
        : ['- Not yet run in this session (click "Run 3-Flow Latency Test" first).']),
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'veilbid-nym-routing-report.md';
    a.click();
    URL.revokeObjectURL(url);
  }

  const auditorGranted = stage >= 4;
  const settled = stage >= 3;
  const bidsSubmitted = stage >= 2;
  const rfqCreated = stage >= 1;

  async function connectWallet() {
    setWalletError(null);
    const eth = (window as unknown as { ethereum?: { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> } }).ethereum;
    if (!eth) {
      setWalletError('No browser wallet detected. Guided Demo Mode works without a wallet.');
      return;
    }
    try {
      const accounts = (await eth.request({ method: 'eth_requestAccounts' })) as string[];
      const chainHex = (await eth.request({ method: 'eth_chainId' })) as string;
      const chainNum = parseInt(chainHex, 16);
      setConnectedWallet(accounts[0] ?? null);
      setWalletChainId(chainNum);
      if (chainNum !== BSC_TESTNET_CHAIN_ID) {
        try {
          await eth.request({
            method: 'wallet_switchEthereumChain',
            params: [{ chainId: '0x61' }],
          });
          setWalletChainId(BSC_TESTNET_CHAIN_ID);
        } catch {
          setWalletError('Please switch MetaMask/Rabby to BNB Smart Chain Testnet (Chain ID 97).');
        }
      }
    } catch (e) {
      setWalletError(e instanceof Error ? e.message : 'Wallet connection rejected.');
    }
  }

  async function handleIpEcho() {
    setIpLoading(true);
    try {
      const res = await runSourceIpComparison();
      setIpResult(res);
    } finally {
      setIpLoading(false);
    }
  }

  async function handleLatencyBenchmark() {
    setBenchLoading(true);
    try {
      const res = await runThreeFlowLatencyBenchmark(BSC_TESTNET_RPC_URL);
      setBenchmarks(res);
    } finally {
      setBenchLoading(false);
    }
  }

  async function handleSimulateBypass() {
    setBypassAlert(null);
    try {
      await guardedFetch(
        BSC_TESTNET_RPC_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 99, method: 'eth_chainId', params: [] }),
        },
        {
          requestedMode: 'clearnet',
          failClosed: failClosedEnabled,
          onBypassAttempt: (reason) => setBypassAlert(reason),
        },
      );
      setBypassAlert(
        'WARNING: Fail-Closed Guard is OFF — direct clearnet RPC request went through and exposed your source IP.',
      );
    } catch (err) {
      setBypassAlert(err instanceof Error ? err.message : 'Bypass blocked by fail-closed guard.');
    }
  }

  // Exact VeilBid.sol ACL Enforcement for Private View Pane
  function canDecryptBudget(): boolean {
    if (!rfqCreated) return false;
    if (persona === 'buyer') return true;
    if (persona === 'auditor' && auditorGranted) return true;
    return false;
  }

  function canDecryptBid(bid: DemoBid): boolean {
    if (!bidsSubmitted) return false;
    if (persona === 'winner' && bid.isWinner) return true;
    if (persona === 'loser' && bid.id === 'bid-c') return true;
    if (persona === 'buyer' && settled && bid.isWinner) return true;
    if (persona === 'auditor' && auditorGranted && settled && bid.isWinner) return true;
    return false;
  }

  return (
    <div className="min-h-screen bg-[#090b0f] text-[#f3f5f8]">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-[#232836] bg-[#090b0f]/95 backdrop-blur">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-5 py-3.5">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#f0b90b]/40 bg-[#f0b90b]/10 text-[#f0b90b]">
              <Shield className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-base font-semibold tracking-tight">VeilBid</span>
                <span className="rounded border border-[#232836] bg-[#11141b] px-2 py-0.5 font-mono text-[11px] text-[#f0b90b]">
                  {walletChainId ? `CHAIN · ${walletChainId}` : 'BSC TESTNET · 97'}
                </span>
              </div>
              <p className="text-xs text-[#98a2b3]">
                Zama FHE (ERC-7984) + Nym Mixnet Sealed-Bid Deal Room
              </p>
            </div>
          </div>

          <nav className="flex items-center gap-1 rounded-lg border border-[#232836] bg-[#11141b] p-1">
            {(
              [
                ['deal-room', 'Sealed Deal Room'],
                ['nym-report', 'Nym Routing Report'],
                ['architecture', 'Privacy Proof & Contracts'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                  activeTab === id
                    ? 'bg-[#f0b90b] text-[#090b0f]'
                    : 'text-[#98a2b3] hover:text-[#f3f5f8]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setNymShieldEnabled((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                nymShieldEnabled
                  ? 'border-[#10b981]/40 bg-[#10b981]/10 text-[#10b981]'
                  : 'border-[#ef4444]/40 bg-[#ef4444]/10 text-[#ef4444]'
              }`}
              title="Toggle Nym Mixnet network metadata privacy"
            >
              <Radio className="h-3.5 w-3.5" />
              {nymShieldEnabled ? 'Nym Shield: ON' : 'Nym Shield: OFF'}
            </button>

            <button
              onClick={connectWallet}
              className="flex items-center gap-1.5 rounded-lg border border-[#32394c] bg-[#171b24] px-3 py-1.5 text-xs font-medium text-[#f3f5f8] transition hover:border-[#f0b90b]/60"
            >
              <Wallet className="h-3.5 w-3.5 text-[#f0b90b]" />
              {connectedWallet
                ? `${connectedWallet.slice(0, 6)}...${connectedWallet.slice(-4)}`
                : 'Connect Wallet'}
            </button>
          </div>
        </div>
        {walletError && (
          <div className="border-t border-[#ef4444]/30 bg-[#ef4444]/10 px-5 py-2 text-center text-xs text-[#fca5a5]">
            {walletError}
          </div>
        )}
      </header>

      <main className="mx-auto max-w-7xl px-5 py-8">
        {/* TAB 1: SEALED DEAL ROOM */}
        {activeTab === 'deal-room' && (
          <div className="space-y-6">
            {/* Concise Value Header */}
            <section className="flex flex-col justify-between gap-4 rounded-xl border border-[#232836] bg-[#11141b] p-6 lg:flex-row lg:items-center">
              <div className="max-w-2xl space-y-1.5">
                <div className="inline-flex items-center gap-2 text-xs font-medium text-[#f0b90b]">
                  <Lock className="h-3.5 w-3.5" />
                  <span>Full-Stack Confidential Procurement on BNB Chain</span>
                </div>
                <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
                  Sealed-bid RFQs where budgets, losing bids, and bidder IPs never leak.
                </h1>
                <p className="text-sm leading-relaxed text-[#98a2b3]">
                  Walk through Maya&apos;s security-audit RFQ below. Zama FHE compares encrypted{' '}
                  <span className="font-mono text-[#f3f5f8]">ERC-7984</span> bids onchain without
                  decrypting losers, while Nym Mixnet hides bidder IP addresses from RPC nodes.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {stage < 4 ? (
                  <button
                    onClick={() => setStage((s) => Math.min(4, s + 1) as DemoStage)}
                    className="inline-flex items-center gap-2 rounded-lg bg-[#f0b90b] px-4 py-2.5 text-sm font-semibold text-[#090b0f] transition hover:bg-[#f5c52b]"
                  >
                    {stage === 0 && 'Step 1: Lock Encrypted $40k Budget'}
                    {stage === 1 && 'Step 2: Submit 3 Sealed Bids via Nym'}
                    {stage === 2 && 'Step 3: Settle Sealed Bids in FHE'}
                    {stage === 3 && 'Step 4: Grant Auditor View Key'}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                ) : (
                  <button
                    onClick={() => {
                      setStage(0);
                      setPersona('buyer');
                    }}
                    className="inline-flex items-center gap-2 rounded-lg border border-[#32394c] bg-[#171b24] px-4 py-2.5 text-sm font-medium text-[#f3f5f8] transition hover:border-[#f0b90b]"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Reset Guided Walkthrough
                  </button>
                )}
              </div>
            </section>

            {/* 4-Step Pipeline Tracker */}
            <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  step: 1 as DemoStage,
                  title: '1. Encrypted Budget Escrow',
                  desc: 'Maya locks $40,000 cUSDC (ERC-7984) as euint64 ciphertext.',
                },
                {
                  step: 2 as DemoStage,
                  title: '2. Sealed Bids via Nym',
                  desc: '3 audit firms submit encrypted bids; IPs hidden via mixnet.',
                },
                {
                  step: 3 as DemoStage,
                  title: '3. FHE Winner Settlement',
                  desc: 'FHE.le & FHE.lt pick $34,500 winner; $5,500 surplus refunded.',
                },
                {
                  step: 4 as DemoStage,
                  title: '4. Auditor Compliance Key',
                  desc: 'FHE.allow unlocks budget & winner receipt for auditor only.',
                },
              ].map((item) => {
                const done = stage >= item.step;
                const next = stage + 1 === item.step;
                return (
                  <button
                    key={item.step}
                    onClick={() => setStage(item.step)}
                    className={`rounded-xl border p-4 text-left transition ${
                      done
                        ? 'border-[#10b981]/50 bg-[#10b981]/5'
                        : next
                          ? 'border-[#f0b90b]/60 bg-[#171b24]'
                          : 'border-[#232836] bg-[#11141b] opacity-80 hover:opacity-100'
                    }`}
                  >
                    <div className="mb-1.5 flex items-center justify-between">
                      <span className="text-xs font-semibold text-[#f3f5f8]">{item.title}</span>
                      {done ? (
                        <CheckCircle2 className="h-4 w-4 text-[#10b981]" />
                      ) : (
                        <span className="h-2 w-2 rounded-full bg-[#32394c]" />
                      )}
                    </div>
                    <p className="text-xs leading-relaxed text-[#98a2b3]">{item.desc}</p>
                  </button>
                );
              })}
            </section>

            {/* THE AHA SPLIT-SCREEN: PUBLIC BSCSCAN VS PRIVATE ACL VIEW */}
            <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              {/* LEFT PANE: PUBLIC BSCSCAN & RPC OBSERVER */}
              <div className="flex flex-col rounded-xl border border-[#232836] bg-[#11141b]">
                <div className="flex items-center justify-between border-b border-[#232836] px-5 py-4">
                  <div className="flex items-center gap-2">
                    <Eye className="h-4 w-4 text-[#98a2b3]" />
                    <h2 className="text-sm font-semibold">
                      What Public BscScan &amp; RPC Nodes See
                    </h2>
                  </div>
                  <span className="rounded border border-[#232836] bg-[#090b0f] px-2 py-0.5 font-mono text-[11px] text-[#98a2b3]">
                    UNTRUSTED OBSERVER
                  </span>
                </div>

                <div className="flex-1 space-y-4 p-5">
                  {/* Budget Handle */}
                  <div className="rounded-lg border border-[#232836] bg-[#090b0f] p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#98a2b3]">rfq.escrowedBudget (euint64)</span>
                      <span className="font-mono text-[#10b981]">ENCRYPTED</span>
                    </div>
                    <p className="mt-1.5 truncate font-mono text-xs text-[#f3f5f8]">
                      {rfqCreated ? MAYA_BUDGET_HANDLE : '0x0000... (awaiting Step 1)'}
                    </p>
                  </div>

                  {/* Bids Table (Public Ciphertext) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-[#98a2b3]">
                      <span>Submitted Sealed Bids (onchain storage)</span>
                      <span className="font-mono">{bidsSubmitted ? '3 ciphertexts' : '0 bids'}</span>
                    </div>
                    {bidsSubmitted ? (
                      DEMO_BIDS.map((bid) => (
                        <div
                          key={bid.id}
                          className="rounded-lg border border-[#232836] bg-[#090b0f] p-3"
                        >
                          <div className="flex items-center justify-between text-xs">
                            <span className="font-medium text-[#f3f5f8]">
                              {bid.firm}{' '}
                              <span className="font-mono text-[#667085]">({bid.wallet})</span>
                            </span>
                            <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#10b981]">
                              <Lock className="h-3 w-3" /> euint64
                            </span>
                          </div>
                          <p className="mt-1 truncate font-mono text-[11px] text-[#667085]">
                            {bid.ciphertextHandle}
                          </p>
                        </div>
                      ))
                    ) : (
                      <div className="rounded-lg border border-dashed border-[#232836] p-4 text-center text-xs text-[#667085]">
                        Click Step 2 to submit encrypted bids from 3 competing audit firms.
                      </div>
                    )}
                  </div>

                  {/* Settlement & Network Metadata */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-[#232836] bg-[#090b0f] p-3.5">
                      <span className="text-[11px] text-[#98a2b3]">Onchain Winning Price</span>
                      <p className="mt-1 font-mono text-xs text-[#10b981]">
                        {settled ? 'STILL ENCRYPTED (ERC-7984)' : 'Pending settlement'}
                      </p>
                      <p className="mt-1 truncate font-mono text-[11px] text-[#667085]">
                        {settled ? `Winner: 0x3C44...93BC (KMS Verified)` : 'Winner: Encrypted'}
                      </p>
                    </div>

                    <div
                      className={`rounded-lg border p-3.5 ${
                        nymShieldEnabled
                          ? 'border-[#10b981]/30 bg-[#10b981]/5'
                          : 'border-[#ef4444]/40 bg-[#ef4444]/10'
                      }`}
                    >
                      <span className="text-[11px] text-[#98a2b3]">RPC Node Source-IP Log</span>
                      <p
                        className={`mt-1 font-mono text-xs font-medium ${
                          nymShieldEnabled ? 'text-[#10b981]' : 'text-[#fca5a5]'
                        }`}
                      >
                        {nymShieldEnabled
                          ? 'NYM MIXNET EXIT (IP HIDDEN)'
                          : 'EXPOSED: 198.51.100.42 (LEAKED)'}
                      </p>
                      <p className="mt-1 text-[11px] text-[#98a2b3]">
                        {nymShieldEnabled
                          ? 'Sphinx packets mask IP & bid timing.'
                          : 'Toggle Nym Shield ON to protect metadata.'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* RIGHT PANE: AUTHORIZED PRIVATE VIEW (FHE ACL SWITCHER) */}
              <div className="flex flex-col rounded-xl border border-[#f0b90b]/35 bg-[#11141b]">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#232836] px-5 py-4">
                  <div className="flex items-center gap-2">
                    <KeyRound className="h-4 w-4 text-[#f0b90b]" />
                    <h2 className="text-sm font-semibold">
                      Authorized FHE Decryption View (Zama ACL)
                    </h2>
                  </div>

                  {/* Persona Switcher */}
                  <div className="flex flex-wrap gap-1">
                    {(
                      [
                        ['buyer', 'Buyer (Maya)'],
                        ['winner', 'Winner (Firm B)'],
                        ['loser', 'Loser (Firm C)'],
                        ['auditor', 'Auditor'],
                      ] as const
                    ).map(([p, label]) => (
                      <button
                        key={p}
                        onClick={() => setPersona(p)}
                        className={`rounded px-2 py-1 text-[11px] font-medium transition ${
                          persona === p
                            ? 'bg-[#f0b90b] text-[#090b0f]'
                            : 'border border-[#232836] bg-[#090b0f] text-[#98a2b3] hover:text-[#f3f5f8]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex-1 space-y-4 p-5">
                  {/* Budget ACL Readout */}
                  <div className="rounded-lg border border-[#232836] bg-[#090b0f] p-3.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#98a2b3]">Decrypted Max Budget (ERC-7984)</span>
                      {canDecryptBudget() ? (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#10b981]">
                          <Unlock className="h-3 w-3" /> FHE.allow GRANTED
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#ef4444]">
                          <EyeOff className="h-3 w-3" /> ACL DENIED
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 font-mono text-lg font-semibold">
                      {!rfqCreated
                        ? '—'
                        : canDecryptBudget()
                          ? `${formatUsd(MAYA_BUDGET_USD)} cUSDC`
                          : '•••••••••••••••• (Unauthorized)'}
                    </p>
                  </div>

                  {/* Bids ACL Readout */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs text-[#98a2b3]">
                      <span>Per-Bid FHE Decryption Matrix</span>
                      <span className="font-mono text-[#f0b90b]">
                        Viewing as: {persona.toUpperCase()}
                      </span>
                    </div>

                    {bidsSubmitted ? (
                      DEMO_BIDS.map((bid) => {
                        const allowed = canDecryptBid(bid);
                        return (
                          <div
                            key={bid.id}
                            className={`rounded-lg border p-3 ${
                              settled && bid.isWinner
                                ? 'border-[#10b981]/50 bg-[#10b981]/5'
                                : 'border-[#232836] bg-[#090b0f]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-[#f3f5f8]">{bid.firm}</span>
                                {settled && bid.isWinner && (
                                  <span className="rounded bg-[#10b981]/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#10b981]">
                                    FHE WINNER
                                  </span>
                                )}
                              </div>

                              {allowed ? (
                                <span className="font-mono text-sm font-semibold text-[#10b981]">
                                  {formatUsd(bid.clearAmountUsd)} cUSDC
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 font-mono text-[11px] text-[#667085]">
                                  <Lock className="h-3 w-3" /> ACL DENIED (Permanently Secret)
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })
                    ) : (
                      <div className="rounded-lg border border-dashed border-[#232836] p-4 text-center text-xs text-[#667085]">
                        Sealed bids will appear here once submitted in Step 2.
                      </div>
                    )}
                  </div>

                  {/* Settlement Summary & 1-Click Auditor Compliance Box */}
                  <div className="rounded-lg border border-[#232836] bg-[#171b24] p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-[#f3f5f8]">
                          Confidential Settlement &amp; Compliance Audit
                        </p>
                        <p className="mt-0.5 text-xs text-[#98a2b3]">
                          {!settled
                            ? 'Run Step 3 to evaluate all bids in FHE and transfer ERC-7984 cUSDC.'
                            : persona === 'buyer'
                              ? 'Paid CipherAudit Labs $34,500 cUSDC privately · Refunded $5,500 surplus to Maya.'
                              : persona === 'winner'
                                ? 'Received $34,500 cUSDC privately in your ERC-7984 balance.'
                                : persona === 'loser'
                                  ? 'Your $38,000 losing bid was never decrypted by Maya, Firm B, or the Auditor.'
                                  : auditorGranted
                                    ? 'Verified compliant: Winning payout ($34,500) <= Approved Budget ($40,000). Losing bids remain sealed.'
                                    : 'Auditor view is locked until Maya executes grantAuditorAccess() via FHE.allow.'}
                        </p>
                      </div>

                      {settled && !auditorGranted && (
                        <button
                          onClick={() => {
                            setStage(4);
                            setPersona('auditor');
                          }}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#10b981] px-3 py-1.5 text-xs font-semibold text-[#090b0f] transition hover:bg-[#34d399]"
                        >
                          <FileCheck2 className="h-3.5 w-3.5" />
                          Grant Auditor View Key
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}

        {/* TAB 2: NYM MIXNET 4-PART ROUTING REPORT */}
        {activeTab === 'nym-report' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-[#232836] bg-[#11141b] p-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="max-w-2xl space-y-1.5">
                  <span className="inline-flex items-center gap-1.5 font-mono text-xs text-[#10b981]">
                    <Radio className="h-3.5 w-3.5" />
                    NYM TRACK · REQUIRED 4-PART ROUTING REPORT
                  </span>
                  <h1 className="text-2xl font-semibold tracking-tight">
                    Network Metadata Privacy &amp; Fail-Closed Routing Verification
                  </h1>
                  <p className="text-sm text-[#98a2b3]">
                    FHE hides onchain amounts, but standard RPC calls still leak bidder IP
                    addresses. VeilBid wraps BSC Testnet JSON-RPC calls in Nym{' '}
                    <code className="text-[#f3f5f8]">@nymproject/mix-fetch</code> with a strict
                    fail-closed bypass guard.
                  </p>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    onClick={handleIpEcho}
                    disabled={ipLoading}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#f0b90b] px-3.5 py-2 text-xs font-semibold text-[#090b0f] transition hover:bg-[#f5c52b] disabled:opacity-50"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    {ipLoading ? 'Running IP Echo...' : 'Run Live IP Comparison'}
                  </button>
                  <button
                    onClick={handleLatencyBenchmark}
                    disabled={benchLoading}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#32394c] bg-[#171b24] px-3.5 py-2 text-xs font-medium text-[#f3f5f8] transition hover:border-[#f0b90b]"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${benchLoading ? 'animate-spin' : ''}`} />
                    {benchLoading ? 'Measuring 3 Flows...' : 'Run 3-Flow Latency Test'}
                  </button>
                  <button
                    onClick={handleDownloadRoutingReport}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[#32394c] bg-[#090b0f] px-3.5 py-2 text-xs font-medium text-[#98a2b3] transition hover:border-[#10b981] hover:text-[#f3f5f8]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export Report (.md)
                  </button>
                </div>
              </div>
            </section>

            {/* 1. Outbound Flow Classification Table */}
            <section className="rounded-xl border border-[#232836] bg-[#11141b] p-5">
              <h2 className="mb-3 text-sm font-semibold">
                1. Outbound Network Flow Classification (Mixnet vs. Clearnet Exceptions)
              </h2>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#232836] text-[#98a2b3]">
                      <th className="pb-2.5 pr-4 font-medium">Flow</th>
                      <th className="pb-2.5 pr-4 font-medium">Destination</th>
                      <th className="pb-2.5 pr-4 font-medium">Route</th>
                      <th className="pb-2.5 font-medium">Privacy Rationale / Exception</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#232836]/70">
                    {VEILBID_FLOW_POLICIES.map((p) => (
                      <tr key={p.id}>
                        <td className="py-3 pr-4 font-medium text-[#f3f5f8]">{p.flow}</td>
                        <td className="py-3 pr-4 font-mono text-[11px] text-[#98a2b3]">
                          {p.endpoint}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[11px] font-medium ${
                              p.mode === 'mixnet'
                                ? 'bg-[#10b981]/15 text-[#10b981]'
                                : 'bg-[#f0b90b]/15 text-[#f0b90b]'
                            }`}
                          >
                            {p.mode.toUpperCase()}
                          </span>
                        </td>
                        <td className="py-3 text-[#98a2b3]">{p.justification}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 2 & 3. Source-IP Comparison + Fail-Closed Bypass Guard */}
            <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <div className="rounded-xl border border-[#232836] bg-[#11141b] p-5">
                <h2 className="mb-3 text-sm font-semibold">
                  2. Source-IP Echo Comparison (Direct vs. Nym Mixnet)
                </h2>
                {ipResult ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg border border-[#232836] bg-[#090b0f] p-3">
                        <span className="text-[11px] text-[#98a2b3]">Direct Clearnet IP</span>
                        <p className="mt-1 font-mono text-sm text-[#f3f5f8]">
                          {ipResult.clearnetIp ?? 'Unavailable'}
                        </p>
                      </div>
                      <div className="rounded-lg border border-[#10b981]/30 bg-[#090b0f] p-3">
                        <span className="text-[11px] text-[#98a2b3]">Nym Mixnet Exit IP</span>
                        <p className="mt-1 font-mono text-sm text-[#10b981]">
                          {ipResult.mixnetIp ?? 'Fail-Closed (No Leak)'}
                        </p>
                      </div>
                    </div>
                    <p className="text-xs text-[#98a2b3]">{ipResult.note}</p>
                  </div>
                ) : (
                  <p className="text-xs text-[#98a2b3]">
                    Click <strong className="text-[#f3f5f8]">Run Live IP Comparison</strong> above
                    to query <code className="text-[#f3f5f8]">api.ipify.org</code> directly vs.
                    through VeilBid&apos;s Nym <code className="text-[#f3f5f8]">mix-fetch</code>{' '}
                    transport.
                  </p>
                )}
              </div>

              <div className="rounded-xl border border-[#232836] bg-[#11141b] p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h2 className="text-sm font-semibold">3. Accidental Routing Bypass Detector</h2>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-[#98a2b3]">
                    <input
                      type="checkbox"
                      checked={failClosedEnabled}
                      onChange={(e) => setFailClosedEnabled(e.target.checked)}
                      className="accent-[#10b981]"
                    />
                    Fail-Closed Lock
                  </label>
                </div>
                <p className="mb-3 text-xs text-[#98a2b3]">
                  Test VeilBid&apos;s <code className="text-[#f3f5f8]">guardedFetch()</code>{' '}
                  interceptor by attempting an unauthorized direct clearnet RPC call while the
                  Privacy Shield is locked.
                </p>
                <button
                  onClick={handleSimulateBypass}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#ef4444]/40 bg-[#ef4444]/10 px-3 py-1.5 text-xs font-medium text-[#fca5a5] transition hover:bg-[#ef4444]/20"
                >
                  <AlertTriangle className="h-3.5 w-3.5" />
                  Simulate Clearnet Bypass Attempt
                </button>
                {bypassAlert && (
                  <div className="mt-3 rounded-lg border border-[#232836] bg-[#090b0f] p-3 font-mono text-[11px] text-[#f0b90b]">
                    {bypassAlert}
                  </div>
                )}
              </div>
            </section>

            {/* 4. Latency Comparison across 3 Real Flows */}
            <section className="rounded-xl border border-[#232836] bg-[#11141b] p-5">
              <h2 className="mb-3 text-sm font-semibold">
                4. Real-Flow Latency Benchmark (3 Flows: Clearnet vs. Nym Mixnet)
              </h2>
              {benchmarks.length > 0 ? (
                <div className="space-y-2.5">
                  {benchmarks.map((b) => (
                    <div
                      key={b.flowName}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#232836] bg-[#090b0f] p-3.5 text-xs"
                    >
                      <span className="font-medium text-[#f3f5f8]">{b.flowName}</span>
                      <div className="flex items-center gap-4 font-mono">
                        <span className="text-[#98a2b3]">
                          Direct: {b.clearnetMs !== null ? `${b.clearnetMs} ms` : 'ERR'}
                        </span>
                        <span className="text-[#10b981]">
                          Mixnet: {b.mixnetMs !== null ? `${b.mixnetMs} ms` : 'Guarded'}
                        </span>
                      </div>
                      <p className="w-full text-[11px] text-[#667085]">{b.detail}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#98a2b3]">
                  Click <strong className="text-[#f3f5f8]">Run 3-Flow Latency Test</strong> above
                  to measure live BSC Testnet <code className="text-[#f3f5f8]">eth_chainId</code>,{' '}
                  <code className="text-[#f3f5f8]">eth_blockNumber</code>, and echo probe timings.
                </p>
              )}
            </section>
          </div>
        )}

        {/* TAB 3: PRIVACY ARCHITECTURE & VERIFIED CONTRACTS */}
        {activeTab === 'architecture' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-[#232836] bg-[#11141b] p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-[#f0b90b]">
                <div className="flex items-center gap-2">
                  <Layers className="h-4 w-4" />
                  <span>BSC TESTNET (CHAIN ID 97) · VERIFIED PROTOCOL STACK</span>
                </div>
                <div className="flex items-center gap-3 text-[11px]">
                  <span className="rounded border border-[#232836] bg-[#090b0f] px-2 py-0.5 text-[#10b981]">
                    {liveBlock ? `Live Block #${liveBlock}` : 'Syncing BSC Testnet...'}
                  </span>
                  {cusdcVerifiedLive && (
                    <span className="rounded border border-[#10b981]/30 bg-[#10b981]/10 px-2 py-0.5 text-[#10b981]">
                      cUSDCMock Bytecode Verified Live
                    </span>
                  )}
                  {liveRfqCount !== null && (
                    <span className="rounded border border-[#232836] bg-[#090b0f] px-2 py-0.5 text-[#f3f5f8]">
                      Onchain RFQs: {liveRfqCount}
                    </span>
                  )}
                </div>
              </div>
              <h1 className="text-2xl font-semibold tracking-tight">
                Contract Addresses &amp; Cryptographic Guarantees
              </h1>

              <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-2">
                {[
                  {
                    label: 'VeilBid Escrow Contract (ZamaMultiChainConfig)',
                    address:
                      VEILBID_CONTRACT_ADDRESS || 'Pending BSC Testnet deploy (ready in Ignition)',
                    verified: Boolean(VEILBID_CONTRACT_ADDRESS),
                  },
                  {
                    label: 'Zama Official cUSDCMock (ERC-7984 Settlement Token)',
                    address: ZAMA_BSC_TESTNET_ADDRESSES.cUSDCMock,
                    verified: true,
                  },
                  {
                    label: 'Zama ConfidentialTokenWrappersRegistry (BSC Testnet)',
                    address: ZAMA_BSC_TESTNET_ADDRESSES.tokenWrapperRegistry,
                    verified: true,
                  },
                  {
                    label: 'Underlying USDCMock (ERC-20)',
                    address: ZAMA_BSC_TESTNET_ADDRESSES.usdcMock,
                    verified: true,
                  },
                ].map((c) => (
                  <div
                    key={c.label}
                    className="rounded-lg border border-[#232836] bg-[#090b0f] p-4"
                  >
                    <p className="text-xs text-[#98a2b3]">{c.label}</p>
                    <div className="mt-1.5 flex items-center justify-between gap-2">
                      <code className="truncate text-xs text-[#f3f5f8]">{c.address}</code>
                      {c.verified && c.address.startsWith('0x') && (
                        <a
                          href={bscScanAddressUrl(c.address)}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 text-xs text-[#f0b90b] hover:underline"
                        >
                          BscScan <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-[#232836] bg-[#11141b] p-6">
              <h2 className="mb-3 text-sm font-semibold">
                Automated FHEVM Verification Suite (Hardhat v3 · 3/3 Passing)
              </h2>
              <ul className="space-y-2 text-xs text-[#98a2b3]">
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" />
                  <span>
                    <strong className="text-[#f3f5f8]">End-to-End Sealed RFQ Settlement:</strong>{' '}
                    Verifies encrypted $40k ERC-7984 custody, rejects $42k over-budget bid inside
                    FHE, pays $34.5k winner privately, refunds $5.5k surplus to Maya, blocks buyer &amp;
                    auditor from decrypting losing bids, and validates 1-click{' '}
                    <code className="text-[#f3f5f8]">grantAuditorAccess</code>.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" />
                  <span>
                    <strong className="text-[#f3f5f8]">All-Bids-Over-Budget Full Refund:</strong>{' '}
                    Confirms 100% encrypted ERC-7984 refund to buyer when no bid clears the
                    encrypted ceiling.
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#10b981]" />
                  <span>
                    <strong className="text-[#f3f5f8]">KMS Anti-Forgery &amp; Anti-Replay:</strong>{' '}
                    Proves forged winner substitution and replayed KMS decryption proofs both revert
                    on <code className="text-[#f3f5f8]">FHE.checkSignatures</code>.
                  </span>
                </li>
              </ul>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
