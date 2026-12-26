// Verifies the contracts listed in deployments/<network>.json on Etherscan.
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function verifyOne(name, address, args) {
  try {
    await hre.run("verify:verify", { address, constructorArguments: args });
    console.log(`${name}: verified`);
  } catch (e) {
    if (/already verified/i.test(e.message)) console.log(`${name}: already verified`);
    else console.log(`${name}: FAILED - ${e.message}`);
  }
}

async function main() {
  const file = path.join(__dirname, "..", "deployments", `${hre.network.name}.json`);
  if (!fs.existsSync(file)) throw new Error(`No deployment file found: ${file}. Deploy first.`);
  const d = JSON.parse(fs.readFileSync(file, "utf8"));

  await verifyOne("StakeToken", d.token, [d.deployer, d.initialSupply]);
  await verifyOne("StakingVault", d.vault, [d.token, d.deployer]);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});