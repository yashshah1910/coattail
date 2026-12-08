use anchor_lang::prelude::*;

#[error_code]
pub enum CoattailError {
    #[msg("Only the vault's caller can do this")]
    NotCaller,
    #[msg("Mandate parameters are out of range")]
    InvalidMandate,
    #[msg("Market is not allowed by this vault's mandate")]
    MarketNotAllowed,
    #[msg("Order price is outside the allowed band around the mark price")]
    OutsidePriceBand,
    #[msg("Trade would exceed the vault's leverage cap")]
    LeverageTooHigh,
    #[msg("Deposit would push the caller below their minimum stake")]
    VaultAtCapacity,
    #[msg("Caller must keep their minimum stake while followers are in the vault")]
    CallerStakeTooLow,
    #[msg("Caller withdrawal is still in its notice period")]
    NoticePeriodActive,
    #[msg("No caller withdrawal has been requested")]
    NoPendingWithdrawal,
    #[msg("Vault is winding down: only position-reducing trades are allowed")]
    WindingDown,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Arithmetic overflow or invalid accounting state")]
    MathError,
    #[msg("Not enough free collateral to pay this withdrawal")]
    InsufficientFreeCollateral,
    #[msg("Phoenix account data could not be read")]
    PhoenixDataError,
    #[msg("Phoenix queued or shortened this withdrawal; nothing was changed, try again shortly")]
    WithdrawalQueued,
    #[msg("Deposits must be at least 1 USDC")]
    BelowMinimumDeposit,
    #[msg("Phoenix couldn't close your whole share of the position inside the price band; nothing was changed")]
    UnwindIncomplete,
    #[msg("The payout would be below the minimum you set; nothing was changed")]
    SlippageExceeded,
    #[msg("This trade would push what fills away from the mark cost the vault in the last 24 hours past its limit")]
    TradeBudgetExceeded,
    #[msg("Closing your share of the open position would cost more than the limit you allowed; nothing was changed")]
    UnwindTooCostly,
    #[msg("A trade may only follow compute-budget instructions in its transaction")]
    TradeNotAlone,
    #[msg("This vault is closed: no more trades or deposits")]
    VaultClosed,
    #[msg("Close the vault's position first; it can only be closed while flat")]
    PositionOpen,
    #[msg("This trade would push what fills away from the mark handed to counterparties in the last 30 days past 1% of the vault")]
    MonthlyBudgetExceeded,
    #[msg("Deposits and withdrawals may only follow compute-budget and token-account setup instructions in their transaction")]
    NotAlone,
    #[msg("A Flight route must use Coattail's builder and Flight's own accounts")]
    InvalidFlightRoute,
    #[msg("A stop must protect the open position: set it below the mark for a long, above it for a short")]
    InvalidStop,
    #[msg("The stop hasn't been reached, or there is no position on the side it protects")]
    StopNotTriggered,
    #[msg("The mark has already passed that stop price")]
    StopAlreadyReached,
    #[msg("A stop on an open position can only move closer to the mark; it is removed when the position closes")]
    StopCanOnlyTighten,
}
