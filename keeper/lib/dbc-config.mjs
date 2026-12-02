// Builds the DECAY partner config for Meteora's Dynamic Bonding Curve.
// Every pool launched on DECAY uses this one config key, so these numbers are
// what the chain enforces — the site only displays them.
import {
  buildCurve,
  BaseFeeMode,
  CollectFeeMode,
  MigrationOption,
  MigrationFeeOption,
  ActivationType,
  TokenType,
  TokenDecimal,
  TokenAuthorityOption,
  DammV2BaseFeeMode,
  DammV2DynamicFeeMode,
  MigratedCollectFeeMode,
} from '@meteora-ag/dynamic-bonding-curve-sdk';
import { CONFIG } from './config.mjs';

export function buildDecayCurve() {
  const { toll, baseFee, window } = CONFIG.dbc;
  return buildCurve({
    token: {
      tokenType: TokenType.SPLToken,
      tokenBaseDecimal: TokenDecimal.SIX,
      tokenQuoteDecimal: TokenDecimal.NINE,
      // Immutable metadata; the DBC program creates the mint with no mint or
      // freeze authority left after the fixed supply is minted.
      tokenAuthorityOption: TokenAuthorityOption.Immutable,
      totalTokenSupply: CONFIG.curve.totalSupply,
      leftover: 0,
    },
    fee: {
      baseFeeParams: {
        // Linear scheduler with ONE period of `window` seconds:
        //   fee = cliff - min(floor(elapsed / window), 1) * (cliff - end)
        // so 0 <= elapsed < window pays `toll`, elapsed >= window pays `baseFee`.
        baseFeeMode: BaseFeeMode.FeeSchedulerLinear,
        feeSchedulerParam: {
          startingFeeBps: toll * 100,
          endingFeeBps: baseFee * 100,
          numberOfPeriod: 1,
          totalDuration: window,
        },
      },
      // Off: a volatility fee would push the fee above 1% after the window.
      dynamicFeeEnabled: false,
      // Fees collected in SOL on both buys (input) and sells (output).
      collectFeeMode: CollectFeeMode.QuoteToken,
      creatorTradingFeePercentage: CONFIG.dbc.creatorShare,
      poolCreationFee: 0,
      // Off: when on, the creator's first buy in the create tx pays only the
      // minimum fee. The creator must pay the toll like everyone else.
      enableFirstSwapWithMinFee: false,
    },
    migration: {
      migrationOption: MigrationOption.MET_DAMM_V2,
      // Graduated DAMM v2 pool: 1% fee, collected in SOL (quote), no dynamic fee.
      migrationFeeOption: MigrationFeeOption.Customizable,
      migrationFee: { feePercentage: 0, creatorFeePercentage: 0 },
      migratedPoolFee: {
        collectFeeMode: MigratedCollectFeeMode.QuoteToken,
        dynamicFee: DammV2DynamicFeeMode.Disabled,
        poolFeeBps: CONFIG.dbc.baseFee * 100,
        baseFeeMode: DammV2BaseFeeMode.FeeTimeSchedulerLinear,
      },
    },
    liquidityDistribution: {
      // All graduated LP is permanently locked and owned by the partner
      // (= reserve wallet), so DAMM v2 fees keep flowing to the reserve.
      partnerLiquidityPercentage: 0,
      partnerPermanentLockedLiquidityPercentage: 100,
      creatorLiquidityPercentage: 0,
      creatorPermanentLockedLiquidityPercentage: 0,
    },
    lockedVesting: {
      totalLockedVestingAmount: 0,
      numberOfVestingPeriod: 0,
      cliffUnlockAmount: 0,
      totalVestingDuration: 0,
      cliffDurationFromMigrationTime: 0,
    },
    activationType: ActivationType.Timestamp,
    percentageSupplyOnMigration: CONFIG.curve.percentageSupplyOnMigration,
    migrationQuoteThreshold: CONFIG.curve.migrationQuoteThresholdSol,
  });
}

export { DammV2BaseFeeMode };
