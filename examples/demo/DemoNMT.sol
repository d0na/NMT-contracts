// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import "contracts/base/NMT.sol";
import "./DemoAsset.sol";

contract DemoNMT is NMT {
    constructor(address principal)
        NMT(principal) ERC721("Report Demo", "DEMO") {}

    function _mint(address to, address creator, address holder)
        internal override returns (address, uint256)
    {
        DemoAsset asset = new DemoAsset(address(this), creator, holder);
        uint256 id = uint160(address(asset));
        _safeMint(to, id);
        return (address(asset), id);
    }

    function tokenURI(uint256 id)
        public view override returns (string memory)
    {
        ownerOf(id); // Reject queries for a token that does not exist.
        return DemoAsset(getMutableAssetAddress(id)).tokenURI();
    }
}
