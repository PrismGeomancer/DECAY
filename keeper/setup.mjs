#!/usr/bin/env node
// Creates the DECAY partner config on Meteora DBC, once.
//   node setup.mjs --dry-run   validate + simulate, prints the params
//   node setup.mjs             create it (RESERVE_KEYPAIR pays and becomes feeClaimer)
// Paste the printed config key into CONFIG.dbc.partnerConfig and the reserve wallet into
// CONFIG.dbc.reserveWallet in index.html.
import { Keypair, PublicKey } from '@solana/web3.js';
import { NATIVE_MINT } from '@solana/spl-token';
import {
  DynamicBondingCurveClient, validateConfigParameters, calculateFeeSchedulerEndingBaseFeeBps,
} from '@meteora-ag/dynamic-bonding-curve-sdk';
import { getBaseFeeNumerator } from '@meteora-ag/dynamic-bonding-curve-sdk/math';
import BN from 'bn.js';
import { fileURLToPath } from 'node:url';
import { CONFIG } from './lib/config.mjs';
import { buildDecayCurve } from './lib/dbc-config.mjs';
import { connect, reserveIdentity, sendOrSimulate } from './lib/chain.mjs';
import { derivedShares } from './lib/core.mjs';

const dryRun = process.argv.includes('--dry-run');
const cluster = process.env.DECAY_CLUSTER || 'mainnet';

export function describeSchedule(params) {
  const bf = params.poolFees.baseFee;
  const at = s => getBaseFeeNumerator(bf.cliffFeeNumerator, bf.firstFactor, bf.secondFactor, bf.thirdFactor, bf.baseFeeMode, new BN(1000 + s), new BN(1000)).toNumber() / 1e7;
  return [0, 1, 2, 3, 4, 3600].map(s => [s, at(s)]);
}

async function main() {
  const shares = derivedShares(CONFIG.dbc);
  const params = buildDecayCurve();
  const reserve = reserveIdentity({ dryRun, fallbackPubkey: CONFIG.dbc.reserveWallet || Keypair.generate().publicKey.toBase58() });
  validateConfigParameters({ ...params, leftoverReceiver: reserve.pubkey });

  const bf = params.poolFees.baseFee;
  const ending = calculateFeeSchedulerEndingBaseFeeBps(bf.cliffFeeNumerator.toNumber(), bf.firstFactor, bf.secondFactor.toNumber(), bf.thirdFactor.toNumber(), bf.baseFeeMode);
  console.log(`DECAY partner config on ${cluster}${dryRun ? ' (dry-run)' : ''}`);
  console.log(`  fee scheduler: linear, cliff ${bf.cliffFeeNumerator / 1e7}%, ${bf.firstFactor} period of ${bf.secondFactor}s, ending ${ending / 100}%`);
  console.log(`  fee by second after activation: ${describeSchedule(params).map(([s, f]) => `${s}s=${f}%`).join(' ')}`);
  console.log(`  dynamic fee: ${params.poolFees.dynamicFee ? 'ON' : 'off'} · first swap min fee: ${params.enableFirstSwapWithMinFee ? 'ON' : 'off'} · creator share ${params.creatorTradingFeePercentage}%`);
  console.log(`  split of every fee: Meteora ${shares.meteora}% · reserve ${shares.reserve}% · holders ${shares.holders}%`);
  console.log(`  graduation: DAMM v2, pool fee ${params.migratedPoolFee.poolFeeBps / 100}%, partner permanent-locked LP ${params.partnerPermanentLockedLiquidityPercentage}%`);
  console.log(`  token: ${CONFIG.curve.totalSupply.toLocaleString()} supply, 6 decimals, metadata immutable`);

  const conn = connect(cluster);
  const client = new DynamicBondingCurveClient(conn, 'confirmed');
  const configKp = Keypair.generate();
  const tx = await client.partner.createConfig2({
    payer: reserve.pubkey, config: configKp.publicKey, feeClaimer: reserve.pubkey, leftoverReceiver: reserve.pubkey,
    quoteMint: NATIVE_MINT, ...params,
  });
  tx.feePayer = reserve.pubkey;
  if (dryRun) {
    // the config account must sign, so the simulation cannot verify signatures; it still runs the program
    await sendOrSimulate(conn, tx, [], { dryRun, label: 'create config', payer: reserve.pubkey });
    return;
  }
  const r = await sendOrSimulate(conn, tx, [reserve.kp, configKp], { dryRun, label: 'create config' });
  console.log(`\nCONFIG.dbc.partnerConfig = '${configKp.publicKey.toBase58()}'`);
  console.log(`CONFIG.dbc.reserveWallet = '${reserve.pubkey.toBase58()}'`);
  console.log(`tx ${r.sig}`);
}

if (fileURLToPath(import.meta.url) === process.argv[1]) main().catch(e => { console.error(e); process.exit(1); });
