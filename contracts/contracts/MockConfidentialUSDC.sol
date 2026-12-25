// SPDX-License-Identifier: MIT
pragma solidity ^0.8.27;

import {FHE, ebool, euint64, externalEuint64} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaMultiChainConfig} from "@fhevm/solidity/config/ZamaConfig.sol";
import {IERC7984} from "./IERC7984.sol";

/// @title MockConfidentialUSDC
/// @notice FHEVM-compatible ERC-7984 confidential token for local Hardhat testing & testnet fallback.
/// @dev Mirrors OpenZeppelin ERC-7984 semantics: insufficient balances transfer encrypted 0 without reverting,
///      and operators are authorized via time-bounded `setOperator(operator, until)`.
contract MockConfidentialUSDC is ZamaMultiChainConfig, IERC7984 {
    string private _name;
    string private _symbol;

    mapping(address => euint64) private _balances;
    mapping(address => mapping(address => uint48)) private _operators;

    error UnauthorizedSpender(address holder, address spender);
    error UnauthorizedUseOfEncryptedAmount(euint64 amount, address caller);

    event ConfidentialTransfer(address indexed from, address indexed to, euint64 indexed amount);
    event OperatorSet(address indexed holder, address indexed operator, uint48 until);

    constructor(string memory name_, string memory symbol_) {
        _name = name_;
        _symbol = symbol_;
    }

    function name() external view override returns (string memory) {
        return _name;
    }

    function symbol() external view override returns (string memory) {
        return _symbol;
    }

    function decimals() external pure override returns (uint8) {
        return 6;
    }

    function confidentialBalanceOf(address account) external view override returns (euint64) {
        return _balances[account];
    }

    function isOperator(address holder, address spender) public view override returns (bool) {
        return holder == spender || block.timestamp <= _operators[holder][spender];
    }

    function setOperator(address operator, uint48 until) external override {
        _operators[msg.sender][operator] = until;
        emit OperatorSet(msg.sender, operator, until);
    }

    /// @notice Testnet/local faucet mint for demo and automated test accounts.
    function mint(address to, uint64 clearAmount) external {
        euint64 amount = FHE.asEuint64(clearAmount);
        euint64 current = _balances[to];
        euint64 updated = FHE.isInitialized(current) ? FHE.add(current, amount) : amount;
        _balances[to] = updated;
        FHE.allowThis(updated);
        FHE.allow(updated, to);
        emit ConfidentialTransfer(address(0), to, amount);
    }

    function confidentialTransfer(address to, euint64 amount) external override returns (euint64) {
        if (!FHE.isSenderAllowed(amount)) {
            revert UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        }
        return _transfer(msg.sender, to, amount);
    }

    function confidentialTransfer(
        address to,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external override returns (euint64) {
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        return _transfer(msg.sender, to, amount);
    }

    function confidentialTransferFrom(
        address from,
        address to,
        euint64 amount
    ) external override returns (euint64) {
        if (!isOperator(from, msg.sender)) {
            revert UnauthorizedSpender(from, msg.sender);
        }
        if (!FHE.isSenderAllowed(amount)) {
            revert UnauthorizedUseOfEncryptedAmount(amount, msg.sender);
        }
        euint64 transferred = _transfer(from, to, amount);
        FHE.allowTransient(transferred, msg.sender);
        return transferred;
    }

    function confidentialTransferFrom(
        address from,
        address to,
        externalEuint64 encryptedAmount,
        bytes calldata inputProof
    ) external override returns (euint64) {
        if (!isOperator(from, msg.sender)) {
            revert UnauthorizedSpender(from, msg.sender);
        }
        euint64 amount = FHE.fromExternal(encryptedAmount, inputProof);
        euint64 transferred = _transfer(from, to, amount);
        FHE.allowTransient(transferred, msg.sender);
        return transferred;
    }

    function _transfer(address from, address to, euint64 amount) internal returns (euint64 transferred) {
        euint64 fromBal = _balances[from];
        ebool hasBalance = FHE.isInitialized(fromBal)
            ? FHE.ge(fromBal, amount)
            : FHE.asEbool(false);

        transferred = FHE.select(hasBalance, amount, FHE.asEuint64(0));

        if (FHE.isInitialized(fromBal)) {
            euint64 newFrom = FHE.sub(fromBal, transferred);
            _balances[from] = newFrom;
            FHE.allowThis(newFrom);
            FHE.allow(newFrom, from);
        }

        euint64 toBal = _balances[to];
        euint64 newTo = FHE.isInitialized(toBal) ? FHE.add(toBal, transferred) : transferred;
        _balances[to] = newTo;
        FHE.allowThis(newTo);
        FHE.allow(newTo, to);

        FHE.allowThis(transferred);
        FHE.allow(transferred, from);
        FHE.allow(transferred, to);

        emit ConfidentialTransfer(from, to, transferred);
    }
}
