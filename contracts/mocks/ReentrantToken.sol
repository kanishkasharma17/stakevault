// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @dev TEST ONLY. A malicious ERC-20 that calls back into a target contract
 *      (StakingVault.withdraw) the first time `transfer` is invoked while armed.
 *      Used to prove that the vault's reentrancy guard blocks the attack.
 */
contract ReentrantToken is ERC20 {
    address public target;
    bool public armed;

    constructor() ERC20("ReentrantToken", "EVIL") {
        _mint(msg.sender, 1_000_000 ether);
    }

    function arm(address vault) external {
        target = vault;
        armed = true;
    }

    function transfer(address to, uint256 amount) public override returns (bool) {
        if (armed) {
            armed = false;
            (bool ok, bytes memory data) = target.call(abi.encodeWithSignature("withdraw(uint256)", 1));
            if (!ok) {
                // bubble up the revert reason from the vault
                assembly {
                    revert(add(data, 32), mload(data))
                }
            }
        }
        return super.transfer(to, amount);
    }
}
