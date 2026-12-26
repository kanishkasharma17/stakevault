const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

describe("StakeToken", function () {
  const SUPPLY = ethers.parseEther("1000000");

  async function deployFixture() {
    const [admin, user, attacker] = await ethers.getSigners();
    const Token = await ethers.getContractFactory("StakeToken");
    const token = await Token.deploy(admin.address, SUPPLY);
    return { token, admin, user, attacker };
  }

  it("has the expected metadata and mints the initial supply to the admin", async function () {
    const { token, admin } = await loadFixture(deployFixture);
    expect(await token.name()).to.equal("StakeToken");
    expect(await token.symbol()).to.equal("STK");
    expect(await token.decimals()).to.equal(18);
    expect(await token.totalSupply()).to.equal(SUPPLY);
    expect(await token.balanceOf(admin.address)).to.equal(SUPPLY);
  });

  it("lets a minter mint new tokens", async function () {
    const { token, user } = await loadFixture(deployFixture);
    await token.mint(user.address, 500n);
    expect(await token.balanceOf(user.address)).to.equal(500n);
  });

  it("rejects minting from an account without MINTER_ROLE", async function () {
    const { token, attacker } = await loadFixture(deployFixture);
    const role = await token.MINTER_ROLE();
    await expect(token.connect(attacker).mint(attacker.address, 1n))
      .to.be.revertedWithCustomError(token, "AccessControlUnauthorizedAccount")
      .withArgs(attacker.address, role);
  });

  it("reverts when the admin is the zero address", async function () {
    const Token = await ethers.getContractFactory("StakeToken");
    await expect(Token.deploy(ethers.ZeroAddress, SUPPLY)).to.be.revertedWithCustomError(Token, "ZeroAddress");
  });
});
