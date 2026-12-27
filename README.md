![Tests](https://github.com/kanishkasharma17/stakevault/actions/workflows/test.yml/badge.svg)
# StakeVault: ERC-20 Token & Staking dApp on Ethereum

StakeVault is a small but complete blockchain project: an **ERC-20 token** and a **staking vault** written in **Solidity**, tested with **Hardhat (Mocha/Chai)**, deployed to the **Sepolia testnet**, and operated through a **JavaScript front end using ethers.js and MetaMask**.

## Features

- **ERC-20 token (`StakeToken`, symbol STK)** built on OpenZeppelin, with role-restricted minting.
- **Staking vault (`StakingVault`)** with deposits, withdrawals and **time-based reward accrual** (rewards grow every second in proportion to the amount staked).
- **Reward reserve:** rewards are paid from a funded reserve, so staked principal can never be used to pay rewards.
- **Secure-contract practices**
  - **Role-based access control** (OpenZeppelin `AccessControl`): `DEFAULT_ADMIN_ROLE`, `PAUSER_ROLE`, `REWARD_MANAGER_ROLE`, plus `MINTER_ROLE` on the token.
  - **Pausable emergency stop:** staking and claiming halt when paused; withdrawing principal always stays available.
  - **Reentrancy guard** (`ReentrancyGuard`) on every state-changing user function.
  - **Checks-effects-interactions** ordering: state is updated before any token transfer.
  - `SafeERC20` for token transfers, custom errors, and a cap on the reward rate.
- **Hardhat test suite (Mocha/Chai)** covering staking, withdrawals, rewards, access control, pausing, failure cases and a reentrancy attack simulation.
- **Front end (HTML + JavaScript + ethers.js + MetaMask):** connect wallet, stake / unstake tokens, claim rewards, and view balances and rewards live.

## Project structure

```
contracts/
  StakeToken.sol            ERC-20 token with MINTER_ROLE
  StakingVault.sol          staking vault (rewards, roles, pause, reentrancy guard)
  mocks/ReentrantToken.sol  malicious token used only in tests
test/
  StakeToken.test.js
  StakingVault.test.js
scripts/
  deploy.js                 deploys, sets reward rate, funds reward reserve, writes frontend/config.js
  verify.js                 verifies contracts on Etherscan
  mint.js                   mints test STK to another wallet
frontend/
  index.html, style.css, app.js, config.js
.github/workflows/test.yml  CI: compile + test on every push
```

## How the rewards work

`rewardRate` = reward tokens earned **per staked token per second**, scaled by 1e18. A global accumulator grows by `rewardRate × elapsedSeconds`, and each user earns

```
stakedBalance × (accumulatorNow − accumulatorAtLastUpdate) / 1e18
```

The default deployment uses `3170979198`, which is about **10% APR**. The rate is capped at `1e10` (about 31.5% APR) to guard against mistakes. Changing the rate only affects time after the change.

## Getting started

Requirements: Node.js 18 or newer and npm.

```bash
npm install
npx hardhat compile
npx hardhat test
```

Optional: `REPORT_GAS=true npx hardhat test` for a gas report, `npx hardhat coverage` for coverage.

### Run it locally

```bash
# terminal 1: local blockchain
npx hardhat node

# terminal 2: deploy and start the front end
npm run deploy:local
npm run frontend        # opens on http://localhost:3000
```

Add the local network to MetaMask (RPC `http://127.0.0.1:8545`, chain id `31337`) and import one of the private keys printed by `hardhat node`.

### Deploy to Sepolia

1. Copy `.env.example` to `.env` and fill in `SEPOLIA_RPC_URL`, `PRIVATE_KEY` (a **throwaway test wallet** only) and `ETHERSCAN_API_KEY`.
2. Get Sepolia test ETH from a faucet.
3. Deploy and verify:

```bash
npm run deploy:sepolia
npm run verify:sepolia
```

The deploy script prints both addresses, saves them in `deployments/sepolia.json` and writes `frontend/config.js` for the front end.

4. Start the front end with `npm run frontend` and open http://localhost:3000. (MetaMask does not work on `file://` pages, so always serve the folder.)

To try the dApp with a second wallet, set `MINT_TO` in `.env` and run `npm run mint:sepolia`.

## Deployed contracts (Sepolia)

| Contract | Address |
| --- | --- |
| StakeToken |[0x0dea908e359DE9b7691cA2D97f47B5F31b169B70](https://sepolia.etherscan.io/address/0x0dea908e359DE9b7691cA2D97f47B5F31b169B70) |
| StakingVault | [0xdf618001e237de52721109398fb43cc9ddaD9EB6](https://sepolia.etherscan.io/address/0xdf618001e237de52721109398fb43cc9ddaD9EB6#code) |

## Security notes

- This is a learning/portfolio project and has **not been professionally audited**. Do not use it with real funds.
- Never commit `.env` or share your private key. `.env` is already in `.gitignore`.

## License

MIT
