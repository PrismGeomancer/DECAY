#!/usr/bin/env node
// Full DECAY cycle against a local validator running Meteora's real DBC program
// (cloned from mainnet). Not part of `npm test`; run with:
//   solana-test-validator --reset --url https://api.mainnet-beta.solana.com \
//     --clone-upgradeable-program dbcij3LWUppWqq96dh6gJWwBifmcGfLSB5D4DuSMaqN \
//     --clone-upgradeable-program metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s
//   DECAY_DATA_DIR=/tmp/decay-data node test/local-cycle.mjs
// Steps: config -> launch with first buy (toll) -> sniper buy inside window -> buys after
// window -> keeper dry-run -> keeper run (claim, payout) -> dump -> keeper run (buyback & burn).
import { Keypair, PublicKey, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { NATIVE_MINT, getAssociatedTokenAddressSync, getAccount } from '@solana/spl-token';
import { DynamicBondingCurveClient, deriveDbcPoolAddress, getCurrentPoint } from '@meteora-ag/dynamic-bonding-curve-sdk';
import BN from 'bn.js';
import { execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDecayCurve } from '../lib/dbc-config.mjs';
import { connect, sendOrSimulate } from '../lib/chain.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const DATA = process.env.DECAY_DATA_DIR || '/tmp/decay-local-data';
const conn = connect('local');
const client = new DynamicBondingCurveClient(conn, 'confirmed');
const kp = () => Keypair.generate();
const [reserve, creator, sniper, holder, holder2] = [kp(), kp(), kp(), kp(), kp()];
const log = (...a) => console.log(...a);
const sol = n => new BN(Math.round(n * LAMPORTS_PER_SOL));

async function fund(k, n) {
  const sig = await conn.requestAirdrop(k.publicKey, n * LAMPORTS_PER_SOL);
  await conn.confirmTransaction(sig, 'confirmed');
}

async function buy(who, pool, amount, label) {
  const virtualPool = await client.state.getPool(pool);
  const config = await client.state.getPoolConfig(virtualPool.poolState.config);
  const currentPoint = await getCurrentPoint(conn, config.activationType);
  const q = client.pool.swapQuote({ virtualPool, config, swapBaseForQuote: false, amountIn: amount, slippageBps: 5000, hasReferral: false, currentPoint });
  const tx = await client.pool.swap({ owner: who.publicKey, payer: who.publicKey, pool, amountIn: amount, minimumAmountOut: q.minimumAmountOut, swapBaseForQuote: false, referralTokenAccount: null });
  return sendOrSimulate(conn, tx, [who], { dryRun: false, label, log });
}

async function sell(who, pool, mint, label) {
  const ata = getAssociatedTokenAddressSync(mint, who.publicKey);
  const amount = new BN((await getAccount(conn, ata)).amount.toString());
  const tx = await client.pool.swap({ owner: who.publicKey, payer: who.publicKey, pool, amountIn: amount, minimumAmountOut: new BN(0), swapBaseForQuote: true, referralTokenAccount: null });
  return sendOrSimulate(conn, tx, [who], { dryRun: false, label, log });
}

function keeper(args, partnerConfig) {
  const env = { ...process.env, DECAY_CLUSTER: 'local', DECAY_DATA_DIR: DATA, PARTNER_CONFIG: partnerConfig, RESERVE_KEYPAIR: JSON.stringify(Array.from(reserve.secretKey)), JUP_API: 'http://127.0.0.1:1/none' };
  log(`\n$ node run.mjs ${args.join(' ')}`);
  const out = execFileSync(process.execPath, ['run.mjs', ...args], { cwd: join(here, '..'), env, encoding: 'utf8' });
  log(out.trim().split('\n').map(l => '  | ' + l).join('\n'));
  return out;
}

async function main() {
  rmSync(DATA, { recursive: true, force: true }); mkdirSync(DATA, { recursive: true });
  for (const [k, n] of [[reserve, 10], [creator, 10], [sniper, 50], [holder, 20], [holder2, 20]]) await fund(k, n);
  log('funded reserve/creator/sniper/holders');

  // 1. partner config
  const configKp = kp();
  const cfgTx = await client.partner.createConfig2({ payer: reserve.publicKey, config: configKp.publicKey, feeClaimer: reserve.publicKey, leftoverReceiver: reserve.publicKey, quoteMint: NATIVE_MINT, ...buildDecayCurve() });
  await sendOrSimulate(conn, cfgTx, [reserve, configKp], { dryRun: false, label: 'create DECAY config', log });
  const onchain = await client.state.getPoolConfig(configKp.publicKey);
  const bf = onchain.poolFees.baseFee;
  log(`  on-chain base fee: cliff ${bf.cliffFeeNumerator / 1e7}% · periods ${bf.firstFactor} · every ${bf.secondFactor}s · reduction ${bf.thirdFactor / 1e7}% · firstSwapMinFee ${onchain.enableFirstSwapWithMinFee} · creator ${onchain.creatorTradingFeePercentage}%`);

  // 2. launch with a first buy (inside the window: pays the toll)
  const mintKp = kp();
  const launch = await client.creator.createPoolWithFirstBuy({
    createPoolParam: { baseMint: mintKp.publicKey, config: configKp.publicKey, name: 'Local Test', symbol: 'LTST', uri: 'https://example.invalid/m.json#decay:toll=90:window=3:base=1', payer: creator.publicKey, poolCreator: creator.publicKey },
    firstBuyParam: { buyer: creator.publicKey, buyAmount: sol(0.1), minimumAmountOut: new BN(1), referralTokenAccount: null },
  });
  await sendOrSimulate(conn, launch, [creator, mintKp], { dryRun: false, label: 'launch $LTST with 0.1 SOL first buy', log });
  const pool = deriveDbcPoolAddress(NATIVE_MINT, mintKp.publicKey, configKp.publicKey);

  // 3. sniper inside the window
  await buy(sniper, pool, sol(1), 'sniper buys 1 SOL inside the window');
  const ps = await client.state.getPool(pool);
  const activation = Number(ps.poolState.activationPoint.toString());
  // 4. wait for the window to close, then real buyers
  while (Number((await getCurrentPoint(conn, 1)).toString()) < activation + 4) await new Promise(r => setTimeout(r, 300));
  await buy(holder, pool, sol(5), 'holder buys 5 SOL after the window');
  await buy(holder2, pool, sol(2), 'holder2 buys 2 SOL after the window');
  await buy(sniper, pool, sol(10), 'sniper buys 10 SOL more after the window (still excluded)');

  // 5. keeper: dry-run first (writes nothing), then a real cycle
  keeper(['--dry-run'], configKp.publicKey.toBase58());
  keeper([], configKp.publicKey.toBase58());

  // 6. sniper dumps everything -> price falls far under the 24h high -> buyback
  await sell(sniper, pool, mintKp.publicKey, 'sniper dumps everything');
  keeper([], configKp.publicKey.toBase58());

  // 7. report from the files the site reads
  const ledger = JSON.parse(readFileSync(join(DATA, 'ledger.json'), 'utf8'));
  const coins = JSON.parse(readFileSync(join(DATA, 'coins.json'), 'utf8'));
  log('\nledger totals', ledger.totals);
  log('entries', ledger.entries.map(e => `${e.type}${e.wallet ? ' ' + e.wallet.slice(0, 4) : ''} ${e.lamports}${e.secondsAfterLaunch !== undefined ? ' @' + e.secondsAfterLaunch + 's' : ''}`).join(' | '));
  log('wallets', { creator: creator.publicKey.toBase58().slice(0, 4), sniper: sniper.publicKey.toBase58().slice(0, 4), holder: holder.publicKey.toBase58().slice(0, 4), holder2: holder2.publicKey.toBase58().slice(0, 4) });
  const c = coins.coins[0];
  log('coin', { ticker: c.ticker, mintAuthority: c.mintAuthority, freezeAuthority: c.freezeAuthority, reserve: c.reserveLamports, pot: c.holderPotLamports, paid: c.paidLamports, burned: c.tokensBurned, status: c.status, drawdownBps: c.drawdownBps });
  const checks = {
    'creator first buy is a toll trade': ledger.entries.some(e => e.type === 'toll' && e.wallet === creator.publicKey.toBase58()),
    'sniper buy inside window is a toll trade': ledger.entries.some(e => e.type === 'toll' && e.wallet === sniper.publicKey.toBase58()),
    'holder buys are not toll trades': !ledger.entries.some(e => e.type === 'toll' && [holder, holder2].some(h => h.publicKey.toBase58() === e.wallet)),
    'fees were claimed': ledger.entries.some(e => e.type === 'claim'),
    'holders were paid, sniper was not': ledger.entries.some(e => e.type === 'payout') && !ledger.entries.some(e => e.type === 'payout' && e.wallet === sniper.publicKey.toBase58()),
    'buyback & burn happened': ledger.entries.some(e => e.type === 'buyback'),
    'mint authority null on chain': c.mintAuthority === null && c.freezeAuthority === null,
    'every entry has a signature': ledger.entries.every(e => e.sig),
  };
  log('\nchecks'); for (const [k, v] of Object.entries(checks)) log(`  ${v ? 'PASS' : 'FAIL'} ${k}`);
  if (Object.values(checks).some(v => !v)) process.exit(1);
}

main().catch(e => { console.error(e); process.exit(1); });
