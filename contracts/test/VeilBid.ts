import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { getAddress, zeroAddress } from 'viem';

// Helper: 6-decimal USDC units (e.g., $40,000 = 40_000_000_000n)
const USDC = (dollars: number): bigint => BigInt(dollars) * 1_000_000n;

void describe('VeilBid (Zama FHEVM + ERC-7984)', async function () {
  const connection = await network.create();
  const { fhevm, viem } = connection;
  const publicClient = await viem.getPublicClient();
  const [maya, firmA, firmB, firmC, auditor] = await viem.getWalletClients();

  async function decrypt64(
    euint64: `0x${string}`,
    contractAddress: string,
    userAddress: string,
  ): Promise<bigint> {
    const latest = await publicClient.getBlock();
    const safeStart = Math.min(Number(latest.timestamp), Math.floor(Date.now() / 1000)) - 60;
    return fhevm.helpers.decryptUint64({
      euint64,
      contractAddress,
      userAddress,
      options: {
        validity: {
          startTimestamp: safeStart,
          durationDays: 1,
        },
      },
    });
  }

  async function deployFixture() {
    const cusdc = await viem.deployContract('MockConfidentialUSDC', [
      'Confidential USDC',
      'cUSDC',
    ]);
    const veilBid = await viem.deployContract('VeilBid', [cusdc.address]);

    const block = await publicClient.getBlock();
    const deadline = BigInt(block.timestamp) + 3600n;
    const operatorUntil = Number(block.timestamp) + 86400;

    return { cusdc, veilBid, deadline, operatorUntil };
  }

  void it('executes Maya sealed-bid RFQ end to end: picks lowest valid bid, pays winner in ERC-7984, refunds surplus, and keeps losing bids secret', async function () {
    const { cusdc, veilBid, deadline, operatorUntil } = await deployFixture();

    // 1. Mint $50,000 cUSDC to Maya and authorize VeilBid as ERC-7984 operator
    await cusdc.write.mint([maya.account.address, USDC(50_000)]);
    await cusdc.write.setOperator([veilBid.address, operatorUntil], { account: maya.account });

    // 2. Maya creates sealed RFQ with encrypted $40,000 max budget
    const encBudget = await fhevm.helpers.encryptUint64({
      value: USDC(40_000),
      contractAddress: veilBid.address,
      userAddress: maya.account.address,
    });

    await veilBid.write.createRFQ(
      [
        'BNB Protocol Smart-Contract Security Audit',
        'ipfs://QmVeilBidAuditScopeV1',
        deadline,
        encBudget.externalEuint64,
        encBudget.inputProof,
      ],
      { account: maya.account },
    );

    // 3. Three audit firms submit sealed bids:
    //    - Firm A: $42,000 (OVER budget — must be rejected inside FHE!)
    //    - Firm B: $34,500 (LOWEST valid bid <= $40,000 — WINNER!)
    //    - Firm C: $38,000 (valid but higher than Firm B — LOSER, must stay secret forever!)
    const bidA = await fhevm.helpers.encryptUint64({
      value: USDC(42_000),
      contractAddress: veilBid.address,
      userAddress: firmA.account.address,
    });
    const bidB = await fhevm.helpers.encryptUint64({
      value: USDC(34_500),
      contractAddress: veilBid.address,
      userAddress: firmB.account.address,
    });
    const bidC = await fhevm.helpers.encryptUint64({
      value: USDC(38_000),
      contractAddress: veilBid.address,
      userAddress: firmC.account.address,
    });

    await veilBid.write.submitBid([0n, bidA.externalEuint64, bidA.inputProof, 'Firm A - SentinelSec'], {
      account: firmA.account,
    });
    await veilBid.write.submitBid([0n, bidB.externalEuint64, bidB.inputProof, 'Firm B - CipherAudit'], {
      account: firmB.account,
    });
    await veilBid.write.submitBid([0n, bidC.externalEuint64, bidC.inputProof, 'Firm C - ShieldLabs'], {
      account: firmC.account,
    });

    // 4. Evaluate all sealed bids 100% inside FHE
    const evalTxHash = await veilBid.write.evaluateBids([0n], { account: maya.account });
    const hcu = await fhevm.computeTransactionHCU(evalTxHash);
    assert.ok(hcu.globalHCU > 0, 'FHE evaluation must execute homomorphic operations');

    const [escrowedHandle, winningBidHandle, winningBidderHandle] =
      await veilBid.read.getEncryptedHandles([0n]);

    // 5. Fetch KMS public decryption proof ONLY for winningBidder (winningBid price stays encrypted!)
    const { clearValue: rawWinner, checkSignaturesArgs } =
      await fhevm.helpers.decryptPublicAddressWithSignatures({ eaddress: winningBidderHandle });
    const clearWinner = getAddress(rawWinner);

    assert.equal(clearWinner, getAddress(firmB.account.address));

    // 6. Finalize settlement with KMS decryption proof
    await veilBid.write.finalizeSettlement(
      [0n, clearWinner, checkSignaturesArgs.decryptionProof],
      { account: maya.account },
    );

    // 7. Verify confidential ERC-7984 balances:
    //    - Firm B received $34,500 cUSDC
    //    - Maya has $50,000 - $34,500 = $15,500 cUSDC ($10,000 unescrowed + $5,500 surplus refund)
    const firmBBal = await decrypt64(
      await cusdc.read.confidentialBalanceOf([firmB.account.address]),
      cusdc.address,
      firmB.account.address,
    );
    const mayaBal = await decrypt64(
      await cusdc.read.confidentialBalanceOf([maya.account.address]),
      cusdc.address,
      maya.account.address,
    );
    assert.equal(firmBBal, USDC(34_500));
    assert.equal(mayaBal, USDC(15_500));

    // 8. Verify buyer & winner can decrypt winningBid ($34,500), while losing bid C stays unreadable to Maya
    const buyerSeesWinningBid = await decrypt64(
      winningBidHandle,
      veilBid.address,
      maya.account.address,
    );
    assert.equal(buyerSeesWinningBid, USDC(34_500));

    const [, losingBidCHandle] = await veilBid.read.getBid([0n, 2n]);
    await assert.rejects(
      async () => {
        await decrypt64(losingBidCHandle, veilBid.address, maya.account.address);
      },
      'Buyer must NOT be allowed to decrypt losing bid C',
    );

    // 9. Selective Compliance Disclosure: Auditor cannot decrypt before grant, CAN decrypt after grant
    await assert.rejects(async () => {
      await decrypt64(winningBidHandle, veilBid.address, auditor.account.address);
    }, 'Auditor must NOT decrypt before access is granted');

    await veilBid.write.grantAuditorAccess([0n, auditor.account.address], {
      account: maya.account,
    });

    const auditorSeesWinning = await decrypt64(
      winningBidHandle,
      veilBid.address,
      auditor.account.address,
    );
    const auditorSeesBudget = await decrypt64(
      escrowedHandle,
      veilBid.address,
      auditor.account.address,
    );
    assert.equal(auditorSeesWinning, USDC(34_500));
    assert.equal(auditorSeesBudget, USDC(40_000));

    // Auditor STILL cannot decrypt losing bids!
    await assert.rejects(async () => {
      await decrypt64(losingBidCHandle, veilBid.address, auditor.account.address);
    }, 'Auditor must NEVER be able to decrypt losing bids');
  });

  void it('refunds 100% of encrypted escrow to buyer when all bids exceed the encrypted budget', async function () {
    const { cusdc, veilBid, deadline, operatorUntil } = await deployFixture();

    await cusdc.write.mint([maya.account.address, USDC(25_000)]);
    await cusdc.write.setOperator([veilBid.address, operatorUntil], { account: maya.account });

    const encBudget = await fhevm.helpers.encryptUint64({
      value: USDC(20_000),
      contractAddress: veilBid.address,
      userAddress: maya.account.address,
    });
    await veilBid.write.createRFQ(
      ['Over-Budget Test RFQ', 'ipfs://test', deadline, encBudget.externalEuint64, encBudget.inputProof],
      { account: maya.account },
    );

    const highBid = await fhevm.helpers.encryptUint64({
      value: USDC(30_000),
      contractAddress: veilBid.address,
      userAddress: firmA.account.address,
    });
    await veilBid.write.submitBid([0n, highBid.externalEuint64, highBid.inputProof, 'Firm A'], {
      account: firmA.account,
    });

    await veilBid.write.evaluateBids([0n], { account: maya.account });
    const [, , winningBidderHandle] = await veilBid.read.getEncryptedHandles([0n]);
    const { clearValue: rawWinner, checkSignaturesArgs } =
      await fhevm.helpers.decryptPublicAddressWithSignatures({ eaddress: winningBidderHandle });

    const clearWinner = getAddress(rawWinner);
    assert.equal(clearWinner, zeroAddress);

    await veilBid.write.finalizeSettlement(
      [0n, clearWinner, checkSignaturesArgs.decryptionProof],
      { account: maya.account },
    );

    const mayaBal = await decrypt64(
      await cusdc.read.confidentialBalanceOf([maya.account.address]),
      cusdc.address,
      maya.account.address,
    );
    assert.equal(mayaBal, USDC(25_000));
  });

  void it('rejects forged winner address or replayed settlement proof', async function () {
    const { cusdc, veilBid, deadline, operatorUntil } = await deployFixture();

    await cusdc.write.mint([maya.account.address, USDC(40_000)]);
    await cusdc.write.setOperator([veilBid.address, operatorUntil], { account: maya.account });

    const encBudget = await fhevm.helpers.encryptUint64({
      value: USDC(40_000),
      contractAddress: veilBid.address,
      userAddress: maya.account.address,
    });
    await veilBid.write.createRFQ(
      ['Security Test RFQ', 'ipfs://sec', deadline, encBudget.externalEuint64, encBudget.inputProof],
      { account: maya.account },
    );

    const bidB = await fhevm.helpers.encryptUint64({
      value: USDC(30_000),
      contractAddress: veilBid.address,
      userAddress: firmB.account.address,
    });
    await veilBid.write.submitBid([0n, bidB.externalEuint64, bidB.inputProof, 'Firm B'], {
      account: firmB.account,
    });

    await veilBid.write.evaluateBids([0n], { account: maya.account });
    const [, , winningBidderHandle] = await veilBid.read.getEncryptedHandles([0n]);
    const { checkSignaturesArgs } = await fhevm.helpers.decryptPublicAddressWithSignatures({
      eaddress: winningBidderHandle,
    });

    // Attacker tries to substitute firmA as winner using Firm B's proof -> MUST REVERT
    await assert.rejects(async () => {
      await veilBid.write.finalizeSettlement(
        [0n, firmA.account.address, checkSignaturesArgs.decryptionProof],
        { account: firmA.account },
      );
    }, 'Forged winner address must be rejected by FHE.checkSignatures');

    // Legitimate settlement succeeds once
    await veilBid.write.finalizeSettlement(
      [0n, firmB.account.address, checkSignaturesArgs.decryptionProof],
      { account: maya.account },
    );

    // Replay attempt MUST REVERT
    await assert.rejects(async () => {
      await veilBid.write.finalizeSettlement(
        [0n, firmB.account.address, checkSignaturesArgs.decryptionProof],
        { account: maya.account },
      );
    }, 'Replayed settlement must revert');
  });
});
