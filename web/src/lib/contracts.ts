export const BSC_TESTNET_CHAIN_ID = 97;

export const BSC_TESTNET_RPC_URL =
  process.env.NEXT_PUBLIC_BSC_TESTNET_RPC ||
  'https://data-seed-prebsc-1-s1.binance.org:8545/';

export const DEFAULT_DEPLOYED_VEILBID_ADDRESS = '';

export const VEILBID_CONTRACT_ADDRESS = (process.env.NEXT_PUBLIC_VEILBID_ADDRESS ||
  DEFAULT_DEPLOYED_VEILBID_ADDRESS) as `0x${string}` | '';

// Official Zama BSC Testnet (Chain ID 97) Confidential Token Addresses
export const ZAMA_BSC_TESTNET_ADDRESSES = {
  cUSDCMock: '0xbD875FBC6048461f703691793049Da082CeF9e78' as const,
  usdcMock: '0xf468c93b4f9c5fc72698d0674b7c5c61ced124dc' as const,
  tokenWrapperRegistry: '0x84c5B9669b1BA109D31096c64AFEF1473Ac4Db43' as const,
};

export const VEILBID_ABI = [
  {
    type: 'function',
    name: 'nextRfqId',
    inputs: [],
    outputs: [{ name: '', type: 'uint256' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'settlementToken',
    inputs: [],
    outputs: [{ name: '', type: 'address' }],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'getRFQ',
    inputs: [{ name: 'rfqId', type: 'uint256' }],
    outputs: [
      { name: 'buyer', type: 'address' },
      { name: 'title', type: 'string' },
      { name: 'specURI', type: 'string' },
      { name: 'deadline', type: 'uint64' },
      { name: 'stage', type: 'uint8' },
      { name: 'revealedWinner', type: 'address' },
      { name: 'revealedHasWinner', type: 'bool' },
      { name: 'auditor', type: 'address' },
      { name: 'bidCount', type: 'uint256' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'getEncryptedHandles',
    inputs: [{ name: 'rfqId', type: 'uint256' }],
    outputs: [
      { name: 'escrowedBudget', type: 'bytes32' },
      { name: 'winningBid', type: 'bytes32' },
      { name: 'winningBidder', type: 'bytes32' },
      { name: 'hasValidWinner', type: 'bytes32' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'getBid',
    inputs: [
      { name: 'rfqId', type: 'uint256' },
      { name: 'bidIndex', type: 'uint256' },
    ],
    outputs: [
      { name: 'bidder', type: 'address' },
      { name: 'encryptedAmount', type: 'bytes32' },
      { name: 'proposalHash', type: 'string' },
      { name: 'submittedAt', type: 'uint64' },
    ],
    stateMutability: 'view',
  },
  {
    type: 'function',
    name: 'evaluateBids',
    inputs: [{ name: 'rfqId', type: 'uint256' }],
    outputs: [],
    stateMutability: 'nonpayable',
  },
  {
    type: 'function',
    name: 'grantAuditorAccess',
    inputs: [
      { name: 'rfqId', type: 'uint256' },
      { name: 'auditor', type: 'address' },
    ],
    outputs: [],
    stateMutability: 'nonpayable',
  },
] as const;

export function bscScanAddressUrl(address: string): string {
  return `https://testnet.bscscan.com/address/${address}`;
}

export function bscScanTxUrl(txHash: string): string {
  return `https://testnet.bscscan.com/tx/${txHash}`;
}
