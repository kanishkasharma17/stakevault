/* StakeVault front end: ethers.js v6 + MetaMask */
(function () {
  const cfg = window.STAKEVAULT_CONFIG;

  const TOKEN_ABI = [
    "function balanceOf(address) view returns (uint256)",
    "function allowance(address owner, address spender) view returns (uint256)",
    "function approve(address spender, uint256 amount) returns (bool)",
    "function symbol() view returns (string)",
  ];
  const VAULT_ABI = [
    "function stake(uint256 amount)",
    "function withdraw(uint256 amount)",
    "function claimReward()",
    "function earned(address account) view returns (uint256)",
    "function stakedBalance(address account) view returns (uint256)",
    "function totalStaked() view returns (uint256)",
    "function rewardRate() view returns (uint256)",
    "function rewardReserve() view returns (uint256)",
    "function paused() view returns (bool)",
  ];

  const $ = (id) => document.getElementById(id);
  const els = {
    connect: $("connectBtn"), account: $("account"), network: $("network"),
    walletBal: $("walletBal"), stakedBal: $("stakedBal"), earned: $("earned"),
    totalStaked: $("totalStaked"), reserve: $("reserve"), apr: $("apr"),
    stakeAmt: $("stakeAmt"), unstakeAmt: $("unstakeAmt"),
    stake: $("stakeBtn"), unstake: $("unstakeBtn"), max: $("maxBtn"), claim: $("claimBtn"),
    status: $("status"),
  };

  let provider, signer, account, token, vault, timer;
  let lastStaked = 0n;

  const fmt = (v, dp = 4) => {
    const s = ethers.formatEther(v);
    const [i, d = ""] = s.split(".");
    return d.length > dp ? `${i}.${d.slice(0, dp)}` : s;
  };

  function setStatus(msg, kind) {
    els.status.textContent = msg || "";
    els.status.className = "status" + (kind ? " " + kind : "");
  }

  function setButtons(enabled) {
    [els.stake, els.unstake, els.max, els.claim].forEach((b) => (b.disabled = !enabled));
  }

  function friendlyError(e) {
    if (e && (e.code === "ACTION_REJECTED" || e.code === 4001)) return "Transaction rejected in MetaMask.";
    const reason = (e && (e.reason || (e.revert && e.revert.name) || e.shortMessage || e.message)) || "Unknown error";
    const map = {
      EnforcedPause: "The vault is paused. Staking and claiming are disabled; you can still unstake.",
      ZeroAmount: "Amount must be greater than zero.",
      InsufficientStake: "You are trying to unstake more than you have staked.",
      NoReward: "You have no rewards to claim yet.",
      InsufficientRewardReserve: "The reward reserve is too low to pay this claim right now.",
      ERC20InsufficientBalance: "Your wallet does not have enough STK.",
    };
    for (const key of Object.keys(map)) if (String(reason).includes(key)) return map[key];
    return reason;
  }

  function parseAmount(input) {
    const raw = input.value.trim();
    if (!raw || Number(raw) <= 0) throw new Error("Enter an amount greater than zero.");
    return ethers.parseEther(raw);
  }

  async function ensureNetwork() {
    const wanted = "0x" + Number(cfg.chainId).toString(16);
    const current = await window.ethereum.request({ method: "eth_chainId" });
    if (current === wanted) return;
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: wanted }] });
    } catch (e) {
      throw new Error(`Please switch MetaMask to the ${cfg.chainName} network (chain id ${cfg.chainId}).`);
    }
  }

  async function connect() {
    if (!window.ethereum) {
      setStatus("MetaMask not found. Install the MetaMask browser extension.", "err");
      return;
    }
    if (!cfg || /^0x0+$/.test(cfg.vault)) {
      setStatus("Contracts are not deployed yet. Run the deploy script first (see README).", "err");
      return;
    }
    try {
      await window.ethereum.request({ method: "eth_requestAccounts" });
      await ensureNetwork();
      provider = new ethers.BrowserProvider(window.ethereum);
      signer = await provider.getSigner();
      account = await signer.getAddress();
      token = new ethers.Contract(cfg.token, TOKEN_ABI, signer);
      vault = new ethers.Contract(cfg.vault, VAULT_ABI, signer);

      els.account.textContent = `Connected: ${account.slice(0, 6)}...${account.slice(-4)}`;
      els.network.textContent = `Network: ${cfg.chainName} (chain id ${cfg.chainId})`;
      els.connect.textContent = "Connected";
      setButtons(true);
      setStatus("");
      await refresh();
      clearInterval(timer);
      timer = setInterval(refresh, 5000);
    } catch (e) {
      setStatus(friendlyError(e), "err");
    }
  }

  async function refresh() {
    if (!vault || !account) return;
    try {
      const [bal, staked, earned, total, rate, reserve] = await Promise.all([
        token.balanceOf(account),
        vault.stakedBalance(account),
        vault.earned(account),
        vault.totalStaked(),
        vault.rewardRate(),
        vault.rewardReserve(),
      ]);
      lastStaked = staked;
      els.walletBal.textContent = `${fmt(bal, 4)} STK`;
      els.stakedBal.textContent = `${fmt(staked, 4)} STK`;
      els.earned.textContent = `${fmt(earned, 6)} STK`;
      els.totalStaked.textContent = `${fmt(total, 4)} STK`;
      els.reserve.textContent = `${fmt(reserve, 2)} STK`;
      // rate is scaled by 1e18 per second -> APR = rate * seconds/year / 1e18
      const apr = (Number(rate) * 31536000) / 1e18 * 100;
      els.apr.textContent = `${apr.toFixed(2)}%`;
    } catch (e) {
      setStatus(friendlyError(e), "err");
    }
  }

  async function send(label, txPromiseFn) {
    try {
      setButtons(false);
      setStatus(`${label}: confirm in MetaMask...`);
      const tx = await txPromiseFn();
      setStatus(`${label}: waiting for confirmation (${tx.hash.slice(0, 10)}...)`);
      await tx.wait();
      setStatus(`${label}: success.`, "ok");
      await refresh();
    } catch (e) {
      setStatus(friendlyError(e), "err");
    } finally {
      setButtons(true);
    }
  }

  async function onStake() {
    let amount;
    try { amount = parseAmount(els.stakeAmt); } catch (e) { return setStatus(e.message, "err"); }
    await send("Stake", async () => {
      const allowance = await token.allowance(account, cfg.vault);
      if (allowance < amount) {
        setStatus("Approve: confirm the token approval in MetaMask...");
        const approveTx = await token.approve(cfg.vault, amount);
        await approveTx.wait();
        setStatus("Stake: confirm in MetaMask...");
      }
      return vault.stake(amount);
    });
    els.stakeAmt.value = "";
  }

  async function onUnstake() {
    let amount;
    try { amount = parseAmount(els.unstakeAmt); } catch (e) { return setStatus(e.message, "err"); }
    await send("Unstake", () => vault.withdraw(amount));
    els.unstakeAmt.value = "";
  }

  function onMax() {
    els.unstakeAmt.value = ethers.formatEther(lastStaked);
  }

  els.connect.addEventListener("click", connect);
  els.stake.addEventListener("click", onStake);
  els.unstake.addEventListener("click", onUnstake);
  els.max.addEventListener("click", onMax);
  els.claim.addEventListener("click", () => send("Claim", () => vault.claimReward()));

  if (window.ethereum) {
    window.ethereum.on("accountsChanged", () => window.location.reload());
    window.ethereum.on("chainChanged", () => window.location.reload());
  }
})();
