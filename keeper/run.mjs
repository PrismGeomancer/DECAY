#!/usr/bin/env node
// DECAY keeper: one cycle. Run hourly (cron / scheduled Action).
//   node run.mjs            send real transactions (needs RESERVE_KEYPAIR)
//   node run.mjs --dry-run  simulate every transaction, write nothing
// Steps: discover coins -> index trades (tolls, first buys) -> claim fees -> buyback & burn
//        -> sweep-burn -> payout (every roundHours) -> write data/*.json
import { PublicKey } from '@solana/web3.js';
import { getMint } from '@solana/spl-token';
import { DynamicBondingCurveClient, deriveDbcPoolAuthority } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { CpAmm, derivePoolAuthority as deriveDammAuthority } from '@meteora-ag/cp-amm-sdk';
import { CONFIG } from './lib/config.mjs';
import { connect, reserveIdentity, solStr } from './lib/chain.mjs';
import { buybackDecision, eligibleHolders, roundId, nextRoundAt, derivedShares } from './lib/core.mjs';
import { parseDbcTx, applyTrades, signaturesSince, fetchTx, buyersFromBalances } from './lib/indexer.mjs';
import { priceAndHigh, holderBalances, isWallet, readMetadata, readImage } from './lib/market.mjs';
import { claimFees, buybackAndBurn, sweepBurn, payHolders } from './lib/actions.mjs';
import { loadLedger, loadCoins, loadState, saveAll, appendEntries } from './lib/store.mjs';

const args = new Set(process.argv.slice(2));
const dryRun = args.has('--dry-run');
const cluster = process.env.DECAY_CLUSTER || 'mainnet';
const partnerConfig = process.env.PARTNER_CONFIG || CONFIG.dbc.partnerConfig;
const log = (...a) => console.log(...a);
const now = Math.floor(Date.now() / 1000);

function newCoinState(mint, pool, activation) {
  return {
    mint, pool, ticker: '', name: '', uri: '', image: '', activation, lastSig: null, dammPool: null, dammLastSig: null,
    migrated: false, tollWallets: {}, firstBuyAt: {}, reserveLamports: '0', holderPotLamports: '0',
    paidLamports: '0', boughtBackLamports: '0', tokensBurned: '0', lastBuybackAt: 0, lastRound: null,
    priceSamples: [], mintAuthority: null, freezeAuthority: null,
  };
}

async function main() {
  derivedShares(CONFIG.dbc); // refuse to run on a split the site would misstate
  if (!partnerConfig) { log('CONFIG.dbc.partnerConfig is empty: nothing launched yet. Run setup.mjs first.'); return; }

  const conn = connect(cluster);
  const client = new DynamicBondingCurveClient(conn, 'confirmed');
  const reserve = reserveIdentity({ dryRun, fallbackPubkey: CONFIG.dbc.reserveWallet });
  const ctx = { conn, client, reserve, dryRun, cfg: CONFIG, log };
  log(`DECAY keeper ${dryRun ? '(dry-run) ' : ''}on ${cluster} · config ${partnerConfig} · reserve ${reserve.pubkey.toBase58()}`);

  // Dry runs work on copies: nothing is written.
  const ledger = loadLedger(), coinsFile = loadCoins(), state = loadState();
  const newEntries = [];

  // 1. discover every pool made with the DECAY config
  const pools = await client.state.getPoolsByConfig(partnerConfig);
  log(`${pools.length} coin(s)`);
  const dbcAuthority = deriveDbcPoolAuthority().toBase58();

  for (const { publicKey, account } of pools) {
    const ps = account.poolState;
    const mint = ps.baseMint.toBase58();
    const pool = publicKey.toBase58();
    const coin = state.coins[mint] ||= newCoinState(mint, pool, Number(ps.activationPoint.toString()));

    if (!coin.ticker) {
      const md = await readMetadata(conn, mint);
      Object.assign(coin, { ticker: md.symbol, name: md.name, uri: md.uri, image: await readImage(md.uri) });
      const m = await getMint(conn, ps.baseMint, 'confirmed');
      coin.mintAuthority = m.mintAuthority ? m.mintAuthority.toBase58() : null;
      coin.freezeAuthority = m.freezeAuthority ? m.freezeAuthority.toBase58() : null;
      coin.supply = m.supply.toString();
    }
    log(`\n$${coin.ticker} ${mint}`);

    // 2. index trades on the curve
    const sigs = await signaturesSince(conn, pool, coin.lastSig);
    let tolls = [];
    for (const s of sigs) {
      const tx = await fetchTx(conn, s.signature);
      tolls = tolls.concat(applyTrades(coin, parseDbcTx(tx, s.signature), { activation: coin.activation, window: CONFIG.dbc.window }));
      coin.lastSig = s.signature;
    }
    if (tolls.length) log(`  ${tolls.length} toll trade(s): ${tolls.map(t => `${t.wallet.slice(0, 4)}… ${solStr(t.lamports)} SOL @${t.secondsAfterLaunch}s`).join(', ')}`);
    newEntries.push(...tolls);

    // graduated: find the DAMM v2 pool through the reserve's locked LP position, index buyers there
    coin.migrated = !!ps.isMigrated;
    if (coin.migrated && !coin.dammPool) {
      const pos = await new CpAmm(conn).getPositionsByUserAndTokenMint(reserve.pubkey, ps.baseMint).catch(() => []);
      coin.dammPool = pos[0]?.positionState?.pool?.toBase58() || null;
    }
    if (coin.migrated && coin.dammPool) {
      const ignore = new Set([deriveDammAuthority().toBase58(), dbcAuthority, reserve.pubkey.toBase58()]);
      for (const s of await signaturesSince(conn, coin.dammPool, coin.dammLastSig)) {
        const tx = await fetchTx(conn, s.signature);
        for (const w of buyersFromBalances(tx, mint, ignore)) if (coin.firstBuyAt[w] === undefined) coin.firstBuyAt[w] = tx.blockTime;
        coin.dammLastSig = s.signature;
      }
    }

    // 3. claim fees
    newEntries.push(...await claimFees(ctx, coin, ps));
    const fresh = (await client.state.getPool(pool))?.poolState; // after claims
    coin.unclaimedLamports = fresh ? fresh.partnerQuoteFee.toString() : '0';

    // 4. buyback & burn
    const { price, high24 } = await priceAndHigh({ coin, poolState: fresh || ps, now });
    const d = buybackDecision({ price, high24, reserveLamports: BigInt(coin.reserveLamports), lastBuybackAt: coin.lastBuybackAt, now, cfg: CONFIG.buyback });
    Object.assign(coin, { price, high24, drawdownBps: d.drawdownBps ?? null, status: d.drawdownBps >= CONFIG.buyback.trigger * 100 ? 'armed' : 'calm' });
    log(`  price ${price ?? '—'} SOL · 24h high ${high24 ?? '—'} · ${d.reason}${d.act ? ` · spend ${solStr(d.spendLamports)} SOL` : ''}`);
    if (d.act) {
      try { newEntries.push(...await buybackAndBurn(ctx, coin, d)); }
      catch (e) { log(`  buyback skipped: ${e.message}`); }
    }

    // 5. burn anything left in the reserve's token account
    newEntries.push(...await sweepBurn(ctx, coin));

    // 6. payout round
    const round = roundId(now, CONFIG.payout.roundHours);
    if (coin.lastRound !== round) {
      const balances = await holderBalances(conn, mint);
      const excluded = new Set([reserve.pubkey.toBase58(), dbcAuthority, deriveDammAuthority().toBase58()]);
      for (const owner of balances.keys()) if (!isWallet(owner)) excluded.add(owner);
      const minHoldRaw = BigInt(CONFIG.payout.minHold) * 10n ** 6n; // 6-decimal coin
      const holders = eligibleHolders({
        balances, firstBuyAt: new Map(Object.entries(coin.firstBuyAt)), activation: coin.activation, window: CONFIG.dbc.window,
        tollWallets: new Set(Object.keys(coin.tollWallets)), excluded, minHoldRaw,
      });
      log(`  round ${round}: ${holders.length} eligible holder(s), pot ${solStr(coin.holderPotLamports)} SOL`);
      newEntries.push(...await payHolders(ctx, coin, holders, round));
      if (!dryRun) coin.lastRound = round;
    }
  }

  // 7. write
  const added = appendEntries(ledger, newEntries);
  const list = Object.values(state.coins);
  const sum = k => String(list.reduce((s, c) => s + BigInt(c[k] || 0), 0n));
  Object.assign(coinsFile, {
    reserveWallet: reserve.pubkey.toBase58(),
    unclaimedLamports: sum('unclaimedLamports'),
    owedLamports: String(BigInt(sum('reserveLamports')) + BigInt(sum('holderPotLamports'))),
    nextPayoutAt: nextRoundAt(now, CONFIG.payout.roundHours),
    coins: list.map(c => ({
      mint: c.mint, pool: c.pool, dammPool: c.dammPool, ticker: c.ticker, name: c.name, image: c.image,
      launchedAt: c.activation, migrated: c.migrated, mintAuthority: c.mintAuthority, freezeAuthority: c.freezeAuthority, supply: c.supply || null,
      reserveLamports: c.reserveLamports, holderPotLamports: c.holderPotLamports, paidLamports: c.paidLamports,
      boughtBackLamports: c.boughtBackLamports, tokensBurned: c.tokensBurned, unclaimedLamports: c.unclaimedLamports || '0',
      tollLamports: String(Object.values(c.tollWallets).reduce((s, v) => s + BigInt(v), 0n)), tollWallets: Object.keys(c.tollWallets).length,
      price: c.price ?? null, high24: c.high24 ?? null, drawdownBps: c.drawdownBps ?? null, status: c.status || 'calm', lastBuybackAt: c.lastBuybackAt || null,
      buybacks: ledger.entries.filter(e => e.type === 'buyback' && e.mint === c.mint).map(e => ({ time: e.time, lamports: e.lamports })),
      priceSamples: (c.priceSamples || []).slice(-48),
    })).sort((a, b) => b.launchedAt - a.launchedAt),
  });

  if (dryRun) { log(`\n[dry-run] would add ${added} ledger entr${added === 1 ? 'y' : 'ies'}; nothing written.`); return; }
  saveAll({ ledger, coins: coinsFile, state });
  log(`\nwrote data/ (${added} new ledger entr${added === 1 ? 'y' : 'ies'})`);
}

main().catch(e => { console.error(e); process.exit(1); });
