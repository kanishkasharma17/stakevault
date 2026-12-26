// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/**
 * @title StakeToken
 * @notice ERC-20 token used for staking and rewards in StakeVault.
 * @dev Built on OpenZeppelin. Minting is restricted to MINTER_ROLE holders.
 */
contract StakeToken is ERC20, AccessControl {
    bytes32 public constant MINTER_ROLE = keccak256("MINTER_ROLE");

    error ZeroAddress();

    /**
     * @param admin Receives DEFAULT_ADMIN_ROLE, MINTER_ROLE and the initial supply.
     * @param initialSupply Initial supply in wei units (18 decimals).
     */
    constructor(address admin, uint256 initialSupply) ERC20("StakeToken", "STK") {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(MINTER_ROLE, admin);
        _mint(admin, initialSupply);
    }

    /// @notice Mint new tokens. Only callable by an account with MINTER_ROLE.
    function mint(address to, uint256 amount) external onlyRole(MINTER_ROLE) {
        _mint(to, amount);
    }
}
