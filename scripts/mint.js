// Mints test STK to an address so you can try the dApp with a second wallet.
// Usage: set MINT_TO and (optionally) MINT_AMOUNT in .env, then run `npm run mint:sepolia`.
const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const to = process.env.MINT_TO;
  if (!to) throw new Error("Set MINT_TO in your .env file.");
  const amount = hre.ethers.parseEther(process.env.MINT_AMOUNT || "1000");

  const file = path.join(__dirname, "..", "deployments", `${hre.network.name}.json`);
  if (!fs.existsSync(file)) throw new Error(`No deployment file found: ${file}. Deploy first.`);
  const d = JSON.parse(fs.readFileSync(file, "utf8"));

  const token = await hre.ethers.getContractAt("StakeToken", d.token);
  await (await token.mint(to, amount)).wait();
  console.log(`Minted ${hre.ethers.formatEther(amount)} STK to ${to}`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
