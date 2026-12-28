// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "contracts/base/SmartPolicy.sol";
import "contracts/base/MutableAsset.sol";

contract DemoPolicy is SmartPolicy {
    address public immutable minter;
    bool public immutable permit;

    constructor(address authorisedMinter, bool enabled) {
        minter = authorisedMinter;
        permit = enabled;
    }

    function evaluate(address subject, bytes memory action, address resource)
        public view override returns (bool)
    {
        if (!permit || action.length < 4) return false;
        bytes4 selector = this.decodeSignature(action);
        if (selector == bytes4(keccak256("mint(address,address,address)")))
            return subject == minter;
        if (
            selector == bytes4(keccak256("setValue(uint256)")) ||
            selector == bytes4(keccak256("transferFrom(address,address)")) ||
            selector == bytes4(keccak256("setCreatorSmartPolicy(address)"))
        ) return subject == MutableAsset(resource).getHolder();
        return false;
    }
}
