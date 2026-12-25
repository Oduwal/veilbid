# VeilBid

**Confidential Sealed-Bid Procurement, Grants & OTC Deal Room on BNB Smart Chain**  
Built for the **BNB Chain Privacy Hackathon** (Zama Confidential Onchain Finance + Nym Mixnet Network Privacy).

---

## The Problem

On public blockchains today, running an onchain Request for Quote (RFQ), security-audit tender, grant RFP, or OTC deal leaks every sensitive number on BscScan:
1. **Budget ceiling leakage:** Once vendors see your $40,000 escrow ceiling, every quote clusters at $39,900.
2. **Bid undercutting & collusion:** Last-second bidders read earlier bids onchain and undercut competitors by $1.
3. **Network metadata leakage:** Even when bid amounts are encrypted, standard browser-to-RPC JSON-RPC traffic exposes bidder IP addresses and exact submission timing to RPC providers.

## How VeilBid Solves It (2-Layer Full-Stack Privacy)

```mermaid
flowchart LR
    Buyer["Buyer Wallet (Maya)"] -->|"1. Encrypt budget (euint64) + ERC-7984 escrow"| Nym["Layer 2: Nym Mixnet (mix-fetch Web Worker)"]
    Vendors["Vendors (Firms A, B, C)"] -->|"2. Encrypt sealed bids (euint64) + hide IP/timing"| Nym
    Nym -->|"Anonymous Sphinx-routed JSON-RPC"| BSC["Layer 1: VeilBid.sol on BSC Testnet (Zama FHEVM)"]
    BSC -->|"3. FHE.le / FHE.lt / FHE.select (never decrypts losers)"| KMS["Zama KMS checkSignatures"]
    KMS -->|"4. Encrypted ERC-7984 payout + surplus refund"| Winner["Winning Vendor + Buyer"]
    BSC -.->|"5. Optional 1-click FHE.allow"| Auditor["Compliance Auditor"]
```

### Confidentiality Matrix (What Stays Encrypted & Who Can Decrypt)

| Data Item | Onchain Type (BscScan) | Who Can Decrypt It |
|---|---|---|
| **Buyer Max Budget (`escrowedBudget`)** | Encrypted `euint64` (ciphertext) | Buyer + Authorized Compliance Auditor (after `grantAuditorAccess`) |
| **Each Vendor's Sealed Bid** | Encrypted `euint64` (ciphertext) | **Only that submitting vendor** — losing bids stay secret **forever** (even from Buyer & Auditor) |
| **FHE Winner Selection** | Encrypted `FHE.le` / `FHE.lt` / `FHE.select` | Computed directly on ciphertext onchain |
| **Winning Price (`winningBid`)** | Encrypted `euint64` (never plaintext onchain) | Buyer + Winning Vendor + Authorized Auditor (via `FHE.allow`) |
| **Winner Identity (`revealedWinner`)** | `eaddress` → KMS-verified `FHE.checkSignatures` | Public upon settlement so `ERC-7984` transfer reaches winner |
| **Bidder IP & RPC Timing Metadata** | Routed via **Nym Mixnet (`mix-fetch`)** | Hidden from RPC node operators (verified via 4-part Routing Report) |

---

## Tech Stack

- **Smart Contracts (`contracts/`):** Solidity `0.8.27`, Zama `@fhevm/solidity` (`ZamaMultiChainConfig`), `ERC-7984` confidential stablecoin (`cUSDCMock` on BSC Testnet: `0xbD875FBC6048461f703691793049Da082CeF9e78`), Hardhat v3 + Viem + `@fhevm/hardhat-plugin-v3`.
- **Frontend (`web/`):** Next.js (App Router, TypeScript, Tailwind CSS), `viem`, `@zama-fhe/sdk`, and **Nym Mixnet** (`@nymproject/sdk` / `mix-fetch` custom RPC transport + live 4-part Routing Report).

## Live Links & Artifacts

- **Live App (GitHub Pages):** https://oduwal.github.io/veilbid
- **Nym 4-Part Routing Report:** [NYM_ROUTING_REPORT.md](NYM_ROUTING_REPORT.md)
- **Smart Contract (`VeilBid.sol`):** [contracts/contracts/VeilBid.sol](contracts/contracts/VeilBid.sol)
- **Automated FHE Test Suite (3/3 passing):** [contracts/test/VeilBid.ts](contracts/test/VeilBid.ts)

## Local Development

```bash
# 1. Copy environment template (never commit .env)
cp .env.example .env

# 2. Run automated FHE contract tests locally
cd contracts
npm install
npm test

# 3. Deploy VeilBid to BNB Smart Chain Testnet (Chain ID 97)
npm run deploy:bscTestnet

# 4. Run frontend locally
cd ../web
npm install
npm run dev
```

## License

MIT — see [LICENSE](LICENSE).
