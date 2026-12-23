// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "contracts/base/MutableAsset.sol";

contract DemoAsset is MutableAsset {
    uint256 public value;
    event ValueChanged(uint256 value);

    constructor(address token, address creator, address holder)
        MutableAsset(token, creator, holder) {}

    function setValue(uint256 next)
        public
        evaluatedBySmartPolicies(
            msg.sender,
            abi.encodeWithSignature("setValue(uint256)", next),
            address(this)
        )
    {
        value = next;
        emit ValueChanged(next);
    }
}
