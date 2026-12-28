// Compile the TR-NMT example against the base contracts and exercise it without writing to the repository.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const { execFileSync } = require("node:child_process");

async function main() {
  const [repoArg, compilerArg] = process.argv.slice(2);
  if (!repoArg || !compilerArg) {
    throw new Error("Usage: node verify.cjs /path/NMT-contracts /path/soljson-0.8.20.js");
  }
  const repo = path.resolve(repoArg);
  const r = createRequire(path.join(repo, "package.json"));
  const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: repo, encoding: "utf8" }).trim();
  // The base contracts in the working tree must be identical to the documented commit.
  execFileSync("git", ["diff", "--exit-code", "860890c", "--", "contracts/base/NMT.sol",
    "contracts/base/MutableAsset.sol", "contracts/base/SmartPolicy.sol"], { cwd: repo });
  assert.equal(r("@openzeppelin/contracts/package.json").version, "5.0.0");
  const solc = r("solc/wrapper")(require(path.resolve(compilerArg)));
  assert.ok(solc.version().startsWith("0.8.20+"));
  const sources = Object.fromEntries(["DemoAsset.sol", "DemoNMT.sol", "DemoPolicy.sol"]
    .map(name => [name, { content: fs.readFileSync(path.join(__dirname, name), "utf8") }]));
  const input = {
    language: "Solidity", sources,
    settings: { viaIR: true, optimizer: { enabled: true, runs: 200 },
      outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
  };
  const output = JSON.parse(solc.compile(JSON.stringify(input), {
    import: name => {
      const file = path.join(repo, name.startsWith("contracts/") ? name : "node_modules/" + name);
      try { return { contents: fs.readFileSync(file, "utf8") }; }
      catch { return { error: "Import not found: " + name }; }
    },
  }));
  const errors = (output.errors || []).filter(e => e.severity === "error");
  assert.equal(errors.length, 0, errors.map(e => e.formattedMessage).join("\n"));
  process.env.HARDHAT_CONFIG = path.join(__dirname, "hardhat.config.cjs");
  const hre = r("hardhat");
  const { ethers } = r("ethers");
  const provider = new ethers.providers.Web3Provider(hre.network.provider);
  const [aliceAddress, bobAddress, operatorAddress] = await provider.listAccounts();
  const alice = provider.getSigner(aliceAddress), bob = provider.getSigner(bobAddress);
  const operator = provider.getSigner(operatorAddress);
  const deploy = async (name, args) => {
    const c = output.contracts[name + ".sol"][name];
    const instance = await new ethers.ContractFactory(c.abi, c.evm.bytecode.object, alice).deploy(...args);
    return instance.deployed();
  };
  let checks = 0;
  const check = (condition, label) => { assert.ok(condition, label); checks++; };
  const denied = async (action, label, expectedReason) => {
    let error;
    try { const tx = await action(); if (tx.wait) await tx.wait(); }
    catch (e) { error = e; }
    assert.ok(error, label + " must revert");
    if (expectedReason) assert.ok(String(error).includes(expectedReason), label + ": " + error);
    checks++;
  };

  const principal = await deploy("DemoPolicy", [aliceAddress, true]);
  const creator = await deploy("DemoPolicy", [aliceAddress, true]);
  const holder = await deploy("DemoPolicy", [aliceAddress, true]);
  const reject = await deploy("DemoPolicy", [aliceAddress, false]);
  const nmt = await deploy("DemoNMT", [principal.address]);
  await denied(() => nmt.connect(bob).mint(bobAddress, creator.address, holder.address),
    "unauthorised mint", "PRINCIPAL");
  check((await nmt.totalSupply()).eq(0), "rejected mint preserves supply");

  const mint = async (creatorAddress = creator.address) => {
    const receipt = await (await nmt.mint(aliceAddress, creatorAddress, holder.address)).wait();
    const id = receipt.events.find(e => e.event === "Transfer").args.tokenId;
    const assetAddress = await nmt.getMutableAssetAddress(id);
    const asset = new ethers.Contract(assetAddress, output.contracts["DemoAsset.sol"].DemoAsset.abi, alice);
    return { id, asset };
  };
  const { id, asset } = await mint();
  check(ethers.BigNumber.from(asset.address).eq(id), "address/tokenId binding");
  check(await asset.getHolder() === aliceAddress, "initial holder");
  check(await nmt.tokenURI(id) === "", "demo has no external metadata URI");
  const receipt = await (await asset.setValue(7)).wait();
  check((await asset.value()).eq(7), "permitted state update");
  check(receipt.events.some(e => e.event === "ValueChanged" && e.args.value.eq(7)), "domain event");
  await denied(() => asset.connect(bob).setValue(8), "non-holder update", "CREATOR");
  check((await asset.value()).eq(7), "rejected update preserves state");
  await denied(() => asset.connect(bob).setHolderSmartPolicy(reject.address), "non-holder policy replacement", "not the holder");
  await denied(() => asset.transferFrom(aliceAddress, bobAddress), "direct asset transfer", "Caller should be NMT");

  await (await asset.setHolderSmartPolicy(reject.address)).wait();
  await denied(() => asset.setValue(8), "holder policy veto", "HOLDER");
  await denied(() => asset.setCreatorSmartPolicy(reject.address), "holder vetoes creator replacement", "HOLDER");
  check(await asset.creatorSmartPolicy() === creator.address, "failed replacement preserves creator");
  await (await asset.setHolderSmartPolicy(holder.address)).wait();
  const blocked = await mint(reject.address);
  await denied(() => blocked.asset.setValue(8), "creator policy veto", "CREATOR");
  await denied(() => nmt.transferFrom(aliceAddress, bobAddress, blocked.id), "creator rejects transfer", "CREATOR");
  check(await nmt.ownerOf(blocked.id) === aliceAddress, "denied transfer preserves ownership");
  check(await blocked.asset.holderSmartPolicy() === holder.address, "denied transfer preserves holder policy");

  await denied(() => nmt.connect(operator).transferFrom(aliceAddress, bobAddress, id), "unapproved operator");
  check(await asset.holderSmartPolicy() === holder.address, "later ERC721 failure rolls back reset");
  await (await nmt.approve(operatorAddress, id)).wait();
  await (await nmt.connect(operator).transferFrom(aliceAddress, bobAddress, id)).wait();
  check(await nmt.ownerOf(id) === bobAddress && await asset.getHolder() === bobAddress, "approved operator transfer");
  check(await asset.holderSmartPolicy() === ethers.constants.AddressZero, "holder reset");
  await denied(() => asset.connect(bob).setValue(9), "post-transfer update", "DENY_ALL");
  await denied(() => asset.setHolderSmartPolicy(holder.address), "previous holder cannot restore", "not the holder");
  await (await asset.connect(bob).setHolderSmartPolicy(holder.address)).wait();
  await (await asset.connect(bob).setValue(9)).wait();
  check((await asset.value()).eq(9), "new holder restores updates");

  for (const signature of ["safeTransferFrom(address,address,uint256)", "safeTransferFrom(address,address,uint256,bytes)"]) {
    const fresh = await mint();
    const args = [aliceAddress, bobAddress, fresh.id];
    if (signature.includes("bytes")) args.push("0x");
    await (await nmt[signature](...args)).wait();
    check(await fresh.asset.holderSmartPolicy() === ethers.constants.AddressZero, signature + " runs policy reset");
    const blockedArgs = [aliceAddress, bobAddress, blocked.id];
    if (signature.includes("bytes")) blockedArgs.push("0x");
    await denied(() => nmt[signature](...blockedArgs), signature + " honours creator veto", "CREATOR");
  }
  const fresh = await mint();
  await denied(() => nmt["safeTransferFrom(address,address,uint256)"](aliceAddress, reject.address, fresh.id),
    "non-receiver smart contract");
  check(await fresh.asset.holderSmartPolicy() === holder.address, "receiver rejection rolls back reset");
  check(await nmt.ownerOf(fresh.id) === aliceAddress, "receiver rejection preserves owner");
  await (await fresh.asset.setCreatorSmartPolicy(reject.address)).wait();
  await denied(() => fresh.asset.setValue(10), "replaced creator rules take effect", "CREATOR");
  await denied(() => nmt.setPrincipalSmartPolicy(reject.address), "demo denies unlisted master replacement", "PRINCIPAL");
  check(await nmt.principalSmartPolicy() === principal.address, "master policy preserved");
  console.log(`PASS: ${checks} assertions; checkout ${commit.slice(0, 7)}, base contracts identical to 860890c; solc ${solc.version()}; OpenZeppelin 5.0.0`);
  console.log(`Node ${process.version}; Hardhat ${r("hardhat/package.json").version}; ethers ${ethers.version}`);
}
main().catch(error => { console.error(error); process.exitCode = 1; });
