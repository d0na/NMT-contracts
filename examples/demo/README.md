# TR-NMT demonstration extension

Didactic extension of the base contracts described in the Technical Report
*Non-Fungible Mutable Tokens: Framework Model, Architecture, and
Implementation* (Section 5).

- `DemoAsset.sol`, `DemoNMT.sol`, `DemoPolicy.sol`: the extension.
- `verify.cjs`: compiles the extension in memory against the base contracts
  at commit `860890c` and runs 35 functional checks.
- `hardhat.config.cjs`: in-process network used by the script.

From the repository root, after `npm install --legacy-peer-deps`:

```sh
curl -o soljson.js \
  https://binaries.soliditylang.org/bin/soljson-v0.8.20+commit.a1b79de6.js
node examples/demo/verify.cjs . soljson.js
```

The script writes nothing to the repository.
