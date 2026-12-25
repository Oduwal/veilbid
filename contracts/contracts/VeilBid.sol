// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, eaddress, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "./IERC7984.sol";

/// @title VeilBid
/// @notice Confidential Sealed-Bid Procurement, Grants & OTC RFQ Escrow on BNB Smart Chain
///         powered by Zama FHEVM + ERC-7984 Confidential Tokens.
///
/// @dev Confidentiality Architecture (What Stays Encrypted vs. Who Can Decrypt):
///      1. Buyer's `escrowedBudget` (euint64): encrypted onchain; only Buyer (+ optional Compliance Auditor) can decrypt.
///      2. Every vendor's `bidAmount` (euint64): encrypted onchain; ONLY that vendor can decrypt their own bid.
///         Losing bids are NEVER decrypted or revealed—not even to the buyer or auditor.
///      3. Winner selection (`evaluateBids`): executes 100% in encrypted FHE math (`FHE.le`, `FHE.lt`, `FHE.select`).
///         Only `(winningBidder, hasValidWinner)` are marked publicly decryptable so KMS signatures can unlock
///         settlement via `FHE.checkSignatures`. The `winningBid` price NEVER appears in plaintext onchain.
///      4. Settlement (`finalizeSettlement`): transfers encrypted `winningBid` in real ERC-7984 tokens to the
///         verified winner and refunds encrypted `(escrowedBudget - winningBid)` back to the buyer.
///      5. Compliance (`grantAuditorAccess`): buyer grants selective FHE decryption (`FHE.allow`) on
///         `escrowedBudget` and `winningBid` to an authorized auditor without ever exposing losing bids.
contract VeilBid is ZamaMultiChainConfig {
    enum Stage {
        Open,
        PendingReveal,
        Settled
    }

    struct Bid {
        address bidder;
        euint64 encryptedAmount;
        string proposalHash; // Public IPFS/SHA-256 commitment or firm label
        uint64 submittedAt;
    }

    struct RFQ {
        uint256 id;
        address buyer;
        string title;
        string specURI;
        uint64 deadline;
        Stage stage;
        euint64 escrowedBudget;
        euint64 winningBid;
        eaddress winningBidder;
        ebool hasValidWinner;
        address revealedWinner;
        bool revealedHasWinner;
        address auditor;
        uint256 bidCount;
    }

    IERC7984 public immutable settlementToken;
    uint256 public nextRfqId;

    // Simple reentrancy guard (avoids external OZ dependency mismatch)
    uint256 private _locked = 1;

    mapping(uint256 => RFQ) private _rfqs;
    mapping(uint256 => Bid[]) private _bids;
    mapping(uint256 => mapping(address => bool)) public hasBid;

    error ReentrantCall();
    error InvalidDeadline();
    error InvalidTitle();
    error RfqNotFound();
    error NotBuyer();
    error InvalidStage(Stage expected, Stage actual);
    error BiddingClosed();
    error BiddingStillOpen();
    error AlreadyBid();
    error BuyerCannotBid();
    error NoBidsSubmitted();
    error InvalidAuditor();

    event RfqCreated(
        uint256 indexed rfqId,
        address indexed buyer,
        string title,
        string specURI,
        uint64 deadline
    );
    event SealedBidSubmitted(
        uint256 indexed rfqId,
        uint256 indexed bidIndex,
        address indexed bidder,
        string proposalHash
    );
    event BidsEvaluated(
        uint256 indexed rfqId,
        bytes32 winningBidderHandle,
        bytes32 hasValidWinnerHandle
    );
    event RfqSettled(
        uint256 indexed rfqId,
        address indexed revealedWinner,
        bool hasValidWinner
    );
    event AuditorAccessGranted(uint256 indexed rfqId, address indexed auditor);

    modifier nonReentrant() {
        if (_locked != 1) revert ReentrantCall();
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor(address settlementToken_) {
        settlementToken = IERC7984(settlementToken_);
    }

    /// @notice Create a new sealed-bid RFQ and lock encrypted ERC-7984 budget into escrow.
    /// @dev Caller must first authorize VeilBid via `settlementToken.setOperator(address(veilBid), until)`.
    ///      Stores the ACTUAL `transferred` handle returned by ERC-7984 (prevents unfunded fake budgets).
    function createRFQ(
        string calldata title,
        string calldata specURI,
        uint64 deadline,
        externalEuint64 encryptedMaxBudget,
        bytes calldata inputProof
    ) external nonReentrant returns (uint256 rfqId) {
        if (bytes(title).length == 0) revert InvalidTitle();
        if (deadline <= block.timestamp) revert InvalidDeadline();

        euint64 requestedBudget = FHE.fromExternal(encryptedMaxBudget, inputProof);
        FHE.allowTransient(requestedBudget, address(settlementToken));

        // Pull real ERC-7984 tokens from caller and credit only the actual transferred handle
        euint64 escrowed = settlementToken.confidentialTransferFrom(
            msg.sender,
            address(this),
            requestedBudget
        );

        FHE.allowThis(escrowed);
        FHE.allow(escrowed, msg.sender);

        rfqId = nextRfqId++;
        RFQ storage rfq = _rfqs[rfqId];
        rfq.id = rfqId;
        rfq.buyer = msg.sender;
        rfq.title = title;
        rfq.specURI = specURI;
        rfq.deadline = deadline;
        rfq.stage = Stage.Open;
        rfq.escrowedBudget = escrowed;

        emit RfqCreated(rfqId, msg.sender, title, specURI, deadline);
    }

    /// @notice Submit an encrypted sealed bid for an open RFQ.
    /// @dev Bid ciphertext is readable only by VeilBid (`allowThis`) and the submitting bidder (`allow`).
    function submitBid(
        uint256 rfqId,
        externalEuint64 encryptedBidAmount,
        bytes calldata inputProof,
        string calldata proposalHash
    ) external {
        RFQ storage rfq = _rfqs[rfqId];
        if (rfq.buyer == address(0)) revert RfqNotFound();
        if (rfq.stage != Stage.Open) revert InvalidStage(Stage.Open, rfq.stage);
        if (block.timestamp > rfq.deadline) revert BiddingClosed();
        if (msg.sender == rfq.buyer) revert BuyerCannotBid();
        if (hasBid[rfqId][msg.sender]) revert AlreadyBid();

        euint64 bidAmount = FHE.fromExternal(encryptedBidAmount, inputProof);
        FHE.allowThis(bidAmount);
        FHE.allow(bidAmount, msg.sender);

        hasBid[rfqId][msg.sender] = true;
        uint256 bidIndex = _bids[rfqId].length;
        _bids[rfqId].push(
            Bid({
                bidder: msg.sender,
                encryptedAmount: bidAmount,
                proposalHash: proposalHash,
                submittedAt: uint64(block.timestamp)
            })
        );
        rfq.bidCount = _bids[rfqId].length;

        emit SealedBidSubmitted(rfqId, bidIndex, msg.sender, proposalHash);
    }

    /// @notice Evaluate all sealed bids 100% inside FHE to find the lowest valid bid <= escrowedBudget.
    /// @dev Buyer can close early for live demos/fast procurement, or anyone can trigger after deadline.
    ///      Losing bids are NEVER decrypted. Only `(winningBidder, hasValidWinner)` are marked publicly
    ///      decryptable for KMS signature-verified settlement.
    function evaluateBids(uint256 rfqId) external {
        RFQ storage rfq = _rfqs[rfqId];
        if (rfq.buyer == address(0)) revert RfqNotFound();
        if (rfq.stage != Stage.Open) revert InvalidStage(Stage.Open, rfq.stage);
        if (msg.sender != rfq.buyer && block.timestamp <= rfq.deadline) revert BiddingStillOpen();

        Bid[] storage bids = _bids[rfqId];
        if (bids.length == 0) revert NoBidsSubmitted();

        euint64 zero = FHE.asEuint64(0);
        euint64 bestBid = zero;
        eaddress bestBidder = FHE.asEaddress(address(0));
        ebool foundValid = FHE.asEbool(false);

        for (uint256 i = 0; i < bids.length; i++) {
            euint64 candidate = bids[i].encryptedAmount;

            // Valid bid must be strictly > 0 AND <= actual escrowed budget
            ebool isPositive = FHE.gt(candidate, zero);
            ebool withinBudget = FHE.le(candidate, rfq.escrowedBudget);
            ebool isValid = FHE.and(isPositive, withinBudget);

            // Better if first valid bid OR strictly lower than current bestBid
            ebool isLower = FHE.lt(candidate, bestBid);
            ebool isBetter = FHE.or(FHE.not(foundValid), isLower);
            ebool shouldReplace = FHE.and(isValid, isBetter);

            bestBid = FHE.select(shouldReplace, candidate, bestBid);
            bestBidder = FHE.select(shouldReplace, FHE.asEaddress(bids[i].bidder), bestBidder);
            foundValid = FHE.or(foundValid, isValid);
        }

        rfq.winningBid = bestBid;
        rfq.winningBidder = bestBidder;
        rfq.hasValidWinner = foundValid;
        rfq.stage = Stage.PendingReveal;

        // Keep winningBid confidential: allow contract and buyer (winner gets access on settlement)
        FHE.allowThis(bestBid);
        FHE.allow(bestBid, rfq.buyer);

        // Store and mark ONLY winner identity + validity flag for KMS-verified settlement
        FHE.allowThis(bestBidder);
        FHE.allowThis(foundValid);
        FHE.makePubliclyDecryptable(bestBidder);
        FHE.makePubliclyDecryptable(foundValid);

        emit BidsEvaluated(rfqId, FHE.toBytes32(bestBidder), FHE.toBytes32(foundValid));
    }

    /// @notice Finalize confidential ERC-7984 settlement using Zama KMS decryption signatures.
    /// @dev Verifies `clearWinner` cryptographically against the stored `winningBidder` handle
    ///      via `FHE.checkSignatures`. `clearWinner == address(0)` means no valid bid met the budget.
    ///      Pays encrypted `winningBid` to winner and refunds encrypted surplus to buyer—winning
    ///      price NEVER appears in plaintext onchain.
    function finalizeSettlement(
        uint256 rfqId,
        address clearWinner,
        bytes calldata decryptionProof
    ) external nonReentrant {
        RFQ storage rfq = _rfqs[rfqId];
        if (rfq.buyer == address(0)) revert RfqNotFound();
        if (rfq.stage != Stage.PendingReveal) revert InvalidStage(Stage.PendingReveal, rfq.stage);

        bytes32[] memory handles = new bytes32[](1);
        handles[0] = FHE.toBytes32(rfq.winningBidder);

        bytes memory abiEncodedCleartexts = abi.encode(clearWinner);
        FHE.checkSignatures(handles, abiEncodedCleartexts, decryptionProof);

        bool hasWinner = clearWinner != address(0);

        // Effects before interactions (prevents replay and reentrancy)
        rfq.stage = Stage.Settled;
        rfq.revealedWinner = clearWinner;
        rfq.revealedHasWinner = hasWinner;

        if (hasWinner) {
            // Allow winner to decrypt the winning settlement amount
            FHE.allow(rfq.winningBid, clearWinner);

            // Pay winner in encrypted ERC-7984
            FHE.allowTransient(rfq.winningBid, address(settlementToken));
            euint64 paid = settlementToken.confidentialTransfer(clearWinner, rfq.winningBid);

            // Refund encrypted surplus (escrowedBudget - paid) to buyer
            euint64 surplus = FHE.sub(rfq.escrowedBudget, paid);
            FHE.allowTransient(surplus, address(settlementToken));
            settlementToken.confidentialTransfer(rfq.buyer, surplus);
        } else {
            // No valid bid within budget: refund 100% of encrypted escrow to buyer
            FHE.allowTransient(rfq.escrowedBudget, address(settlementToken));
            settlementToken.confidentialTransfer(rfq.buyer, rfq.escrowedBudget);
        }

        emit RfqSettled(rfqId, clearWinner, hasWinner);
    }

    /// @notice Selective Compliance Disclosure: Buyer grants an authorized auditor FHE decryption
    ///         rights on the RFQ's escrowed budget and winning bid. Losing bids remain permanently secret.
    function grantAuditorAccess(uint256 rfqId, address auditor) external {
        RFQ storage rfq = _rfqs[rfqId];
        if (rfq.buyer == address(0)) revert RfqNotFound();
        if (msg.sender != rfq.buyer) revert NotBuyer();
        if (auditor == address(0)) revert InvalidAuditor();
        if (rfq.stage == Stage.Open) revert InvalidStage(Stage.Settled, rfq.stage);

        rfq.auditor = auditor;
        FHE.allow(rfq.escrowedBudget, auditor);
        FHE.allow(rfq.winningBid, auditor);

        emit AuditorAccessGranted(rfqId, auditor);
    }

    // -------------------------------------------------------------------------
    // View Helpers (Returns Metadata & Opaque Ciphertext Handles)
    // -------------------------------------------------------------------------

    function getRFQ(uint256 rfqId)
        external
        view
        returns (
            address buyer,
            string memory title,
            string memory specURI,
            uint64 deadline,
            Stage stage,
            address revealedWinner,
            bool revealedHasWinner,
            address auditor,
            uint256 bidCount
        )
    {
        RFQ storage rfq = _rfqs[rfqId];
        if (rfq.buyer == address(0)) revert RfqNotFound();
        return (
            rfq.buyer,
            rfq.title,
            rfq.specURI,
            rfq.deadline,
            rfq.stage,
            rfq.revealedWinner,
            rfq.revealedHasWinner,
            rfq.auditor,
            rfq.bidCount
        );
    }

    function getEncryptedHandles(uint256 rfqId)
        external
        view
        returns (
            euint64 escrowedBudget,
            euint64 winningBid,
            eaddress winningBidder,
            ebool hasValidWinner
        )
    {
        RFQ storage rfq = _rfqs[rfqId];
        if (rfq.buyer == address(0)) revert RfqNotFound();
        return (rfq.escrowedBudget, rfq.winningBid, rfq.winningBidder, rfq.hasValidWinner);
    }

    function getBid(uint256 rfqId, uint256 bidIndex)
        external
        view
        returns (address bidder, euint64 encryptedAmount, string memory proposalHash, uint64 submittedAt)
    {
        Bid storage b = _bids[rfqId][bidIndex];
        return (b.bidder, b.encryptedAmount, b.proposalHash, b.submittedAt);
    }
}
