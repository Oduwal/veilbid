import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config as loadEnv } from 'dotenv';
import { createPublicClient, createWalletClient, formatEther, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const contractsRoot = path.resolve(__dirname, '..');
const projectRoot = path.resolve(contractsRoot, '..');

loadEnv({ path: path.join(projectRoot, '.env') });

const RPC_URL =
  process.env.BSC_TESTNET_RPC_URL || 'https://data-seed-prebsc-1-s1.binance.org:8545/';
const PRIVATE_KEY = process.env.BSC_TESTNET_PRIVATE_KEY;
const OFFICIAL_CUSDC_BSC_TESTNET = '0xbD875FBC6048461f703691793049Da082CeF9e78';

if (!PRIVATE_KEY || !/^0x[0-9a-fA-F]{64}$/.test(PRIVATE_KEY)) {
  console.error('Missing or invalid BSC_TESTNET_PRIVATE_KEY in project/.env');
  process.exit(1);
}

const artifactPath = path.join(
  contractsRoot,
  'artifacts',
  'contracts',
  'VeilBid.sol',
  'VeilBid.json',
);

if (!fs.existsSync(artifactPath)) {
  console.error('Compiled VeilBid artifact not found. Run `npm run compile` first.');
  process.exit(1);
}

const artifact = JSON.parse(fs.readFileSync(artifactPath, 'utf8'));
const account = privateKeyToAccount(PRIVATE_KEY);

const publicClient = createPublicClient({
  chain: bscTestnet,
  transport: http(RPC_URL),
});

const walletClient = createWalletClient({
  account,
  chain: bscTestnet,
  transport: http(RPC_URL),
});

console.log(`Deployer: ${account.address}`);
console.log(`Network:  BNB Smart Chain Testnet (Chain ID ${bscTestnet.id})`);
console.log(`cUSDC:    ${OFFICIAL_CUSDC_BSC_TESTNET}`);

const balance = await publicClient.getBalance({ address: account.address });
console.log(`Balance:  ${formatEther(balance)} tBNB`);

if (balance === 0n) {
  console.error(
    `NEED_TBNB: Wallet ${account.address} has 0 tBNB. Fund with >= 0.02 tBNB on BSC Testnet (Chain ID 97) and re-run.`,
  );
  process.exit(2);
}

console.log('Deploying VeilBid.sol to BSC Testnet...');
const txHash = await walletClient.deployContract({
  abi: artifact.abi,
  bytecode: artifact.bytecode,
  args: [OFFICIAL_CUSDC_BSC_TESTNET],
});

console.log(`Deploy tx: ${txHash}`);
console.log(`BscScan:   https://testnet.bscscan.com/tx/${txHash}`);

const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash });
const contractAddress = receipt.contractAddress;

if (!contractAddress) {
  console.error('Deployment confirmed without contractAddress in receipt.');
  process.exit(1);
}

const deployment = {
  network: 'bscTestnet',
  chainId: 97,
  veilBidAddress: contractAddress,
  settlementToken: OFFICIAL_CUSDC_BSC_TESTNET,
  deployer: account.address,
  txHash,
  blockNumber: receipt.blockNumber.toString(),
  bscScanContract: `https://testnet.bscscan.com/address/${contractAddress}`,
  bscScanTx: `https://testnet.bscscan.com/tx/${txHash}`,
  deployedAt: new Date().toISOString(),
};

const deploymentsDir = path.join(contractsRoot, 'deployments');
fs.mkdirSync(deploymentsDir, { recursive: true });
fs.writeFileSync(
  path.join(deploymentsDir, 'bsc-testnet.json'),
  JSON.stringify(deployment, null, 2) + '\n',
);

// Update web/src/lib/contracts.ts default deployed address automatically
const webContractsPath = path.join(projectRoot, 'web', 'src', 'lib', 'contracts.ts');
if (fs.existsSync(webContractsPath)) {
  const src = fs.readFileSync(webContractsPath, 'utf8');
  const updated = src.replace(
    /export const DEFAULT_DEPLOYED_VEILBID_ADDRESS = '[^']*';/,
    `export const DEFAULT_DEPLOYED_VEILBID_ADDRESS = '${contractAddress}';`,
  );
  fs.writeFileSync(webContractsPath, updated);
}

console.log('\nDEPLOYMENT SUCCEEDED!');
console.log(JSON.stringify(deployment, null, 2));
