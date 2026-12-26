const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("StakingVault", function () {
  const E18 = 10n ** 18n;
  const DAY = 24 * 60 * 60;
  const RATE = 3170979198n; // ~10% APR (0.10 / 31,536,000 s, scaled by 1e18)
  const MAX_RATE = 10n ** 10n;
  const TOLERANCE_SECONDS = 15n; // slack for block timestamp differences

  const tokens = (n) => ethers.parseEther(n.toString());
  const expectedReward = (staked, seconds) => (staked * RATE * BigInt(seconds)) / E18;
  const slack = (staked) => (staked * RATE * TOLERANCE_SECONDS) / E18;

  // Base deployment: token + vault, rate set, users funded and approved. Reward reserve NOT funded.
  async function deployUnfundedFixture() {
    const [admin, alice, bob, attacker] = await ethers.getSigners();

    const Token = await ethers.getContractFactory("StakeToken");
    const token = await Token.deploy(admin.address, tokens(1_000_000));

    const Vault = await ethers.getContractFactory("StakingVault");
    const vault = await Vault.deploy(await token.getAddress(), admin.address);
    const vaultAddress = await vault.getAddress();

    await vault.setRewardRate(RATE);

    for (const user of [alice, bob]) {
      await token.transfer(user.address, tokens(10_000));
      await token.connect(user).approve(vaultAddress, ethers.MaxUint256);
    }
    await token.approve(vaultAddress, ethers.MaxUint256);

    return { token, vault, vaultAddress, admin, alice, bob, attacker };
  }

  // Same as above, with 100,000 tokens in the reward reserve.
  async function deployFundedFixture() {
    const f = await deployUnfundedFixture();
    await f.vault.fundRewards(tokens(100_000));
    return f;
  }

  describe("Deployment", function () {
    it("sets the token, roles and initial state", async function () {
      const { token, vault, admin } = await loadFixture(deployFundedFixture);
      expect(await vault.token()).to.equal(await token.getAddress());
      expect(await vault.hasRole(await vault.DEFAULT_ADMIN_ROLE(), admin.address)).to.equal(true);
      expect(await vault.hasRole(await vault.PAUSER_ROLE(), admin.address)).to.equal(true);
      expect(await vault.hasRole(await vault.REWARD_MANAGER_ROLE(), admin.address)).to.equal(true);
      expect(await vault.rewardRate()).to.equal(RATE);
      expect(await vault.totalStaked()).to.equal(0n);
      expect(await vault.rewardReserve()).to.equal(tokens(100_000));
    });

    it("reverts on zero token or admin address", async function () {
      const { token, admin } = await loadFixture(deployUnfundedFixture);
      const Vault = await ethers.getContractFactory("StakingVault");
      await expect(Vault.deploy(ethers.ZeroAddress, admin.address)).to.be.revertedWithCustomError(Vault, "ZeroAddress");
      await expect(Vault.deploy(await token.getAddress(), ethers.ZeroAddress)).to.be.revertedWithCustomError(
        Vault,
        "ZeroAddress"
      );
    });
  });

  describe("Staking", function () {
    it("moves tokens into the vault and updates balances", async function () {
      const { token, vault, vaultAddress, alice } = await loadFixture(deployFundedFixture);
      const before = await token.balanceOf(alice.address);

      await expect(vault.connect(alice).stake(tokens(1000)))
        .to.emit(vault, "Staked")
        .withArgs(alice.address, tokens(1000));

      expect(await vault.stakedBalance(alice.address)).to.equal(tokens(1000));
      expect(await vault.totalStaked()).to.equal(tokens(1000));
      expect(await token.balanceOf(alice.address)).to.equal(before - tokens(1000));
      expect(await token.balanceOf(vaultAddress)).to.equal(tokens(100_000) + tokens(1000));
    });

    it("reverts when staking zero", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      await expect(vault.connect(alice).stake(0)).to.be.revertedWithCustomError(vault, "ZeroAmount");
    });

    it("reverts without sufficient allowance", async function () {
      const { token, vault, vaultAddress, attacker } = await loadFixture(deployFundedFixture);
      await token.transfer(attacker.address, tokens(100));
      await expect(vault.connect(attacker).stake(tokens(100)))
        .to.be.revertedWithCustomError(token, "ERC20InsufficientAllowance")
        .withArgs(vaultAddress, 0n, tokens(100));
    });

    it("reverts when staking more than the wallet balance", async function () {
      const { token, vault, alice } = await loadFixture(deployFundedFixture);
      await expect(vault.connect(alice).stake(tokens(10_001))).to.be.revertedWithCustomError(
        token,
        "ERC20InsufficientBalance"
      );
    });
  });

  describe("Withdrawing", function () {
    it("returns a partial amount and then the rest", async function () {
      const { token, vault, alice } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(1000));
      const walletAfterStake = await token.balanceOf(alice.address);

      await expect(vault.connect(alice).withdraw(tokens(400)))
        .to.emit(vault, "Withdrawn")
        .withArgs(alice.address, tokens(400));
      expect(await vault.stakedBalance(alice.address)).to.equal(tokens(600));
      expect(await vault.totalStaked()).to.equal(tokens(600));
      expect(await token.balanceOf(alice.address)).to.equal(walletAfterStake + tokens(400));

      await vault.connect(alice).withdraw(tokens(600));
      expect(await vault.stakedBalance(alice.address)).to.equal(0n);
      expect(await vault.totalStaked()).to.equal(0n);
    });

    it("reverts when withdrawing zero", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(10));
      await expect(vault.connect(alice).withdraw(0)).to.be.revertedWithCustomError(vault, "ZeroAmount");
    });

    it("reverts when withdrawing more than staked", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(100));
      await expect(vault.connect(alice).withdraw(tokens(101)))
        .to.be.revertedWithCustomError(vault, "InsufficientStake")
        .withArgs(tokens(101), tokens(100));
    });

    it("does not let a user withdraw someone else's stake", async function () {
      const { vault, alice, bob } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(100));
      await expect(vault.connect(bob).withdraw(tokens(1))).to.be.revertedWithCustomError(vault, "InsufficientStake");
    });
  });

  describe("Rewards", function () {
    it("accrues rewards linearly over time", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      const staked = tokens(1000);
      await vault.connect(alice).stake(staked);

      await time.increase(DAY);
      expect(await vault.earned(alice.address)).to.be.closeTo(expectedReward(staked, DAY), slack(staked));

      await time.increase(DAY);
      expect(await vault.earned(alice.address)).to.be.closeTo(expectedReward(staked, 2 * DAY), slack(staked));
    });

    it("earns about 10% of the stake over one year", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      const staked = tokens(1000);
      await vault.connect(alice).stake(staked);
      await time.increase(365 * DAY);
      expect(await vault.earned(alice.address)).to.be.closeTo(tokens(100), slack(staked));
    });

    it("splits rewards pro-rata between stakers", async function () {
      const { vault, alice, bob } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(1000));
      await vault.connect(bob).stake(tokens(3000));
      await time.increase(DAY);

      const a = await vault.earned(alice.address);
      const b = await vault.earned(bob.address);
      // Bob staked 3x as much, so he earns ~3x (small tolerance for 1-block start offset).
      expect(b).to.be.closeTo(a * 3n, slack(tokens(3000)) * 2n);
    });

    it("pays the reward on claim and resets the accrued amount", async function () {
      const { token, vault, vaultAddress, alice } = await loadFixture(deployFundedFixture);
      const staked = tokens(1000);
      await vault.connect(alice).stake(staked);
      await time.increase(DAY);

      const walletBefore = await token.balanceOf(alice.address);
      const reserveBefore = await vault.rewardReserve();
      await expect(vault.connect(alice).claimReward()).to.emit(vault, "RewardPaid");

      const paid = (await token.balanceOf(alice.address)) - walletBefore;
      expect(paid).to.be.closeTo(expectedReward(staked, DAY), slack(staked));
      expect(await vault.rewardReserve()).to.equal(reserveBefore - paid);
      expect(await vault.rewards(alice.address)).to.equal(0n);
      // Staked principal is untouched by the payout.
      expect(await vault.stakedBalance(alice.address)).to.equal(staked);
      expect(await token.balanceOf(vaultAddress)).to.equal(tokens(100_000) + staked - paid);
    });

    it("reverts when there is nothing to claim", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      await expect(vault.connect(alice).claimReward()).to.be.revertedWithCustomError(vault, "NoReward");
    });

    it("reverts when the reward reserve cannot cover the claim", async function () {
      const { vault, alice } = await loadFixture(deployUnfundedFixture);
      await vault.connect(alice).stake(tokens(1000));
      await time.increase(DAY);
      await expect(vault.connect(alice).claimReward()).to.be.revertedWithCustomError(
        vault,
        "InsufficientRewardReserve"
      );
    });

    it("stops accruing once the user has withdrawn everything", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(1000));
      await time.increase(DAY);
      await vault.connect(alice).withdraw(tokens(1000));
      const afterExit = await vault.earned(alice.address);

      await time.increase(DAY);
      expect(await vault.earned(alice.address)).to.equal(afterExit);
      // Rewards earned before exiting can still be claimed.
      await expect(vault.connect(alice).claimReward()).to.emit(vault, "RewardPaid");
    });

    it("applies a new rate only to time after the change", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      const staked = tokens(1000);
      await vault.connect(alice).stake(staked);

      await time.increase(DAY);
      await vault.setRewardRate(RATE * 2n);
      await time.increase(DAY);

      // 1 day at RATE + 1 day at 2*RATE = 3 "RATE-days"
      const expected = expectedReward(staked, 3 * DAY);
      expect(await vault.earned(alice.address)).to.be.closeTo(expected, slack(staked) * 2n);
    });

    it("tracks funding of the reward reserve", async function () {
      const { vault } = await loadFixture(deployUnfundedFixture);
      await expect(vault.fundRewards(tokens(500))).to.emit(vault, "RewardsFunded");
      expect(await vault.rewardReserve()).to.equal(tokens(500));
      await expect(vault.fundRewards(0)).to.be.revertedWithCustomError(vault, "ZeroAmount");
    });
  });

  describe("Access control", function () {
    it("only REWARD_MANAGER_ROLE can set the reward rate", async function () {
      const { vault, attacker } = await loadFixture(deployFundedFixture);
      const role = await vault.REWARD_MANAGER_ROLE();
      await expect(vault.connect(attacker).setRewardRate(1n))
        .to.be.revertedWithCustomError(vault, "AccessControlUnauthorizedAccount")
        .withArgs(attacker.address, role);
    });

    it("only REWARD_MANAGER_ROLE can fund rewards", async function () {
      const { vault, attacker } = await loadFixture(deployFundedFixture);
      await expect(vault.connect(attacker).fundRewards(1n)).to.be.revertedWithCustomError(
        vault,
        "AccessControlUnauthorizedAccount"
      );
    });

    it("only PAUSER_ROLE can pause and unpause", async function () {
      const { vault, attacker } = await loadFixture(deployFundedFixture);
      const role = await vault.PAUSER_ROLE();
      await expect(vault.connect(attacker).pause())
        .to.be.revertedWithCustomError(vault, "AccessControlUnauthorizedAccount")
        .withArgs(attacker.address, role);

      await vault.pause();
      await expect(vault.connect(attacker).unpause())
        .to.be.revertedWithCustomError(vault, "AccessControlUnauthorizedAccount")
        .withArgs(attacker.address, role);
    });

    it("rejects a reward rate above the maximum", async function () {
      const { vault } = await loadFixture(deployFundedFixture);
      await expect(vault.setRewardRate(MAX_RATE + 1n))
        .to.be.revertedWithCustomError(vault, "RewardRateTooHigh")
        .withArgs(MAX_RATE + 1n, MAX_RATE);
      await expect(vault.setRewardRate(MAX_RATE)).to.not.be.reverted;
    });

    it("lets the admin grant and revoke roles", async function () {
      const { vault, bob } = await loadFixture(deployFundedFixture);
      const role = await vault.REWARD_MANAGER_ROLE();

      await vault.grantRole(role, bob.address);
      await expect(vault.connect(bob).setRewardRate(1n)).to.not.be.reverted;

      await vault.revokeRole(role, bob.address);
      await expect(vault.connect(bob).setRewardRate(2n)).to.be.revertedWithCustomError(
        vault,
        "AccessControlUnauthorizedAccount"
      );
    });

    it("does not let non-admins grant roles", async function () {
      const { vault, attacker } = await loadFixture(deployFundedFixture);
      const role = await vault.PAUSER_ROLE();
      await expect(vault.connect(attacker).grantRole(role, attacker.address)).to.be.revertedWithCustomError(
        vault,
        "AccessControlUnauthorizedAccount"
      );
    });
  });

  describe("Emergency stop (Pausable)", function () {
    it("blocks staking and claiming while paused", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(100));
      await time.increase(DAY);

      await expect(vault.pause()).to.emit(vault, "Paused");
      await expect(vault.connect(alice).stake(tokens(1))).to.be.revertedWithCustomError(vault, "EnforcedPause");
      await expect(vault.connect(alice).claimReward()).to.be.revertedWithCustomError(vault, "EnforcedPause");
    });

    it("still lets users withdraw their principal while paused", async function () {
      const { token, vault, alice } = await loadFixture(deployFundedFixture);
      await vault.connect(alice).stake(tokens(100));
      await vault.pause();

      const before = await token.balanceOf(alice.address);
      await vault.connect(alice).withdraw(tokens(100));
      expect(await token.balanceOf(alice.address)).to.equal(before + tokens(100));
    });

    it("resumes normal operation after unpausing", async function () {
      const { vault, alice } = await loadFixture(deployFundedFixture);
      await vault.pause();
      await vault.unpause();
      await expect(vault.connect(alice).stake(tokens(1))).to.emit(vault, "Staked");
    });
  });

  describe("Reentrancy protection", function () {
    it("blocks a malicious token that re-enters withdraw()", async function () {
      const [admin, attacker] = await ethers.getSigners();

      const Evil = await ethers.getContractFactory("ReentrantToken");
      const evil = await Evil.deploy();

      const Vault = await ethers.getContractFactory("StakingVault");
      const vault = await Vault.deploy(await evil.getAddress(), admin.address);

      await evil.transfer(attacker.address, tokens(1000));
      await evil.connect(attacker).approve(await vault.getAddress(), ethers.MaxUint256);
      await vault.connect(attacker).stake(tokens(100));

      // Arm the token: on the next transfer it calls vault.withdraw(1) again.
      await evil.arm(await vault.getAddress());

      await expect(vault.connect(attacker).withdraw(tokens(10))).to.be.revertedWithCustomError(
        vault,
        "ReentrancyGuardReentrantCall"
      );
      // The whole transaction reverted, so the stake is unchanged.
      expect(await vault.stakedBalance(attacker.address)).to.equal(tokens(100));
    });
  });
});
