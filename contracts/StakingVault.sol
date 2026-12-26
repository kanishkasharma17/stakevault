// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/**
 * @title StakingVault
 * @notice Users deposit (stake) an ERC-20 token and earn rewards in the same token.
 *         Rewards accrue every second in proportion to the amount staked.
 *
 * Reward model
 * ------------
 * `rewardRate` is the number of reward tokens earned per staked token per second,
 * scaled by 1e18. A global accumulator `rewardPerTokenStored` grows by
 * `rewardRate * elapsedSeconds`; each user's reward is
 * `stakedBalance * (accumulator - accumulatorAtLastUpdate) / 1e18`.
 * Rewards are paid out of a funded `rewardReserve`, so staked principal can
 * never be used to pay rewards.
 *
 * Security features
 * -----------------
 *  - Role-based access control (AccessControl): ADMIN, PAUSER and REWARD_MANAGER roles.
 *  - Pausable emergency stop: staking and claiming are halted when paused.
 *    Withdrawing principal always stays available so users can exit.
 *  - ReentrancyGuard on every state-changing user function.
 *  - Checks-effects-interactions ordering: state is updated before any token transfer.
 *  - SafeERC20 for all token transfers.
 */
contract StakingVault is AccessControl, Pausable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------- Roles
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");
    bytes32 public constant REWARD_MANAGER_ROLE = keccak256("REWARD_MANAGER_ROLE");

    // ------------------------------------------------------------ Constants
    uint256 private constant PRECISION = 1e18;
    /// @notice Upper bound for rewardRate (about 31.5% APR) to protect against fat-finger errors.
    uint256 public constant MAX_REWARD_RATE = 1e10;

    // -------------------------------------------------------------- Storage
    IERC20 public immutable token;

    uint256 public rewardRate; // reward tokens per staked token per second, scaled by 1e18
    uint256 public rewardPerTokenStored; // accumulator, scaled by 1e18
    uint256 public lastUpdateTime;
    uint256 public totalStaked;
    uint256 public rewardReserve; // funded rewards that are not yet paid out

    mapping(address => uint256) public stakedBalance;
    mapping(address => uint256) public userRewardPerTokenPaid;
    mapping(address => uint256) public rewards; // accrued, unclaimed rewards

    // --------------------------------------------------------------- Events
    event Staked(address indexed user, uint256 amount);
    event Withdrawn(address indexed user, uint256 amount);
    event RewardPaid(address indexed user, uint256 amount);
    event RewardRateUpdated(uint256 newRate);
    event RewardsFunded(address indexed funder, uint256 amount);

    // --------------------------------------------------------------- Errors
    error ZeroAddress();
    error ZeroAmount();
    error InsufficientStake(uint256 requested, uint256 available);
    error NoReward();
    error InsufficientRewardReserve(uint256 required, uint256 available);
    error RewardRateTooHigh(uint256 requested, uint256 maximum);

    // ------------------------------------------------------------ Modifiers
    /// @dev Brings the global accumulator and (optionally) one account up to date.
    modifier updateReward(address account) {
        rewardPerTokenStored = rewardPerToken();
        lastUpdateTime = block.timestamp;
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

    constructor(IERC20 stakingToken, address admin) {
        if (address(stakingToken) == address(0) || admin == address(0)) revert ZeroAddress();
        token = stakingToken;
        lastUpdateTime = block.timestamp;
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
        _grantRole(REWARD_MANAGER_ROLE, admin);
    }

    // ----------------------------------------------------------------- Views
    /// @notice Accumulated reward per staked token (scaled by 1e18) at the current time.
    function rewardPerToken() public view returns (uint256) {
        return rewardPerTokenStored + rewardRate * (block.timestamp - lastUpdateTime);
    }

    /// @notice Total unclaimed rewards of `account` at the current time.
    function earned(address account) public view returns (uint256) {
        return
            (stakedBalance[account] * (rewardPerToken() - userRewardPerTokenPaid[account])) /
            PRECISION +
            rewards[account];
    }

    // ------------------------------------------------------------ User actions
    /// @notice Deposit `amount` tokens into the vault. Requires prior ERC-20 approval.
    function stake(uint256 amount) external nonReentrant whenNotPaused updateReward(msg.sender) {
        // Checks
        if (amount == 0) revert ZeroAmount();
        // Effects
        stakedBalance[msg.sender] += amount;
        totalStaked += amount;
        // Interactions
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit Staked(msg.sender, amount);
    }

    /// @notice Withdraw `amount` of your staked tokens. Always available, even while paused.
    function withdraw(uint256 amount) external nonReentrant updateReward(msg.sender) {
        // Checks
        if (amount == 0) revert ZeroAmount();
        uint256 balance = stakedBalance[msg.sender];
        if (amount > balance) revert InsufficientStake(amount, balance);
        // Effects
        stakedBalance[msg.sender] = balance - amount;
        totalStaked -= amount;
        // Interactions
        token.safeTransfer(msg.sender, amount);
        emit Withdrawn(msg.sender, amount);
    }

    /// @notice Claim all accrued rewards.
    function claimReward() external nonReentrant whenNotPaused updateReward(msg.sender) {
        // Checks
        uint256 reward = rewards[msg.sender];
        if (reward == 0) revert NoReward();
        if (reward > rewardReserve) revert InsufficientRewardReserve(reward, rewardReserve);
        // Effects
        rewards[msg.sender] = 0;
        rewardReserve -= reward;
        // Interactions
        token.safeTransfer(msg.sender, reward);
        emit RewardPaid(msg.sender, reward);
    }

    // ------------------------------------------------------- Reward management
    /// @notice Set the reward rate (reward tokens per staked token per second, scaled by 1e18).
    function setRewardRate(uint256 newRate) external onlyRole(REWARD_MANAGER_ROLE) updateReward(address(0)) {
        if (newRate > MAX_REWARD_RATE) revert RewardRateTooHigh(newRate, MAX_REWARD_RATE);
        rewardRate = newRate;
        emit RewardRateUpdated(newRate);
    }

    /// @notice Add tokens to the reward reserve. Caller must approve this contract first.
    function fundRewards(uint256 amount) external nonReentrant onlyRole(REWARD_MANAGER_ROLE) {
        if (amount == 0) revert ZeroAmount();
        rewardReserve += amount;
        token.safeTransferFrom(msg.sender, address(this), amount);
        emit RewardsFunded(msg.sender, amount);
    }

    // --------------------------------------------------------- Emergency stop
    /// @notice Pause staking and reward claims.
    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    /// @notice Resume normal operation.
    function unpause() external onlyRole(PAUSER_ROLE) {
        _unpause();
    }
}
