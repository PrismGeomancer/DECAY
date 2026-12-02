import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  derivedShares, splitPartnerClaim, splitTotalFee,
  isTollTrade, secondsAfterLaunch,
  eligibleHolders, proRataPayout,
  buybackDecision, ledgerTotals, emptyTotals,
  buyMemo, payMemo, roundId, nextRoundAt,
} from '../lib/core.mjs';

const dbc = { window: 3, toll: 90, baseFee: 1, meteoraShare: 20, reserveShare: 50, holderShare: 50, creatorShare: 0, platformShare: 0 };
const buyback = { trigger: 30, spend: 20, cooldownMin: 60 };

// ---------- fee split ----------
test('derived shares are 20 / 40 / 40 and are computed, not typed', () => {
  assert.deepEqual(derivedShares(dbc), { meteora: 20, reserve: 40, holders: 40, creator: 0, platform: 0 });
  assert.deepEqual(derivedShares({ ...dbc, meteoraShare: 25 }), { meteora: 25, reserve: 37.5, holders: 37.5, creator: 0, platform: 0 });
});

test('derived shares reject splits that do not add up to 100', () => {
  assert.throws(() => derivedShares({ ...dbc, holderShare: 60 }), /add up/);
  assert.throws(() => derivedShares({ ...dbc, creatorShare: 1 }), /creator/);
});

test('partner claim splits 50/50, odd lamport goes to the reserve', () => {
  assert.deepEqual(splitPartnerClaim(1000n, dbc), { reserve: 500n, holders: 500n });
  assert.deepEqual(splitPartnerClaim(1001n, dbc), { reserve: 501n, holders: 500n });
  assert.deepEqual(splitPartnerClaim(0n, dbc), { reserve: 0n, holders: 0n });
});

test('total fee splits like the program: Meteora rounds down, rest is partner', () => {
  // 1 SOL toll: 0.2 to Meteora, 0.4 / 0.4
  assert.deepEqual(splitTotalFee(1_000_000_000n, dbc), { meteora: 200_000_000n, reserve: 400_000_000n, holders: 400_000_000n });
  // 7 lamports: protocol floor(7*20/100)=1, partner 6 -> 3/3
  assert.deepEqual(splitTotalFee(7n, dbc), { meteora: 1n, reserve: 3n, holders: 3n });
});

// ---------- toll window ----------
test('toll window: [0, 3) seconds after activation is toll, 3.000 is not', () => {
  const act = 1_700_000_000;
  assert.equal(isTollTrade(act, act, 3), true);
  assert.equal(isTollTrade(act + 2, act, 3), true);
  assert.equal(isTollTrade(act + 2.999, act, 3), true);
  assert.equal(isTollTrade(act + 3, act, 3), false);          // exactly 3.000 s -> 1%
  assert.equal(isTollTrade(act + 3.000, act, 3), false);
  assert.equal(isTollTrade(act + 3.001, act, 3), false);
  assert.equal(isTollTrade(act + 60, act, 3), false);
});

test('trades before activation are never counted as toll', () => {
  assert.equal(isTollTrade(99, 100, 3), false);
  assert.equal(secondsAfterLaunch(103.4, 100), 3.4);
});

// ---------- eligibility ----------
test('eligibility: bought after window, holds minHold, not toll, not excluded', () => {
  const act = 1000;
  const balances = new Map([
    ['alice', 500_000n], ['bob', 200_000n], ['sniper', 900_000n], ['small', 99_999n],
    ['vault', 9_000_000n], ['gift', 400_000n], ['early', 300_000n], ['exact', 100_000n],
  ]);
  const firstBuyAt = new Map([
    ['alice', act + 10], ['bob', act + 3], ['sniper', act + 1], ['small', act + 50],
    ['vault', act + 100], ['early', act + 2], ['exact', act + 4],
    // 'gift' received tokens by transfer and never bought: not eligible
  ]);
  const out = eligibleHolders({
    balances, firstBuyAt, activation: act, window: 3,
    tollWallets: new Set(['sniper']), excluded: new Set(['vault']), minHoldRaw: 100_000n,
  });
  assert.deepEqual(out.map(h => h.owner).sort(), ['alice', 'bob', 'exact']);
});

test('a wallet that paid the toll is excluded forever, even if it bought again later', () => {
  const out = eligibleHolders({
    balances: new Map([['s', 1_000_000n]]),
    firstBuyAt: new Map([['s', 5000]]), // later buy recorded, but it is a toll wallet
    activation: 1000, window: 3, tollWallets: new Set(['s']), excluded: new Set(), minHoldRaw: 1n,
  });
  assert.equal(out.length, 0);
});

// ---------- pro-rata payout ----------
test('pro-rata payout by balance, network fee comes out of the pot', () => {
  const r = proRataPayout(1_000_000_000n, [
    { owner: 'a', balance: 300n }, { owner: 'b', balance: 100n },
  ], { dustLamports: 1_000_000n, feePerTxLamports: 5000n, recipientsPerTx: 10 });
  assert.equal(r.networkFee, 5000n);
  const distributable = 1_000_000_000n - 5000n;
  assert.equal(r.payments.find(p => p.owner === 'a').lamports, distributable * 3n / 4n);
  assert.equal(r.payments.find(p => p.owner === 'b').lamports, distributable / 4n);
  const paid = r.payments.reduce((s, p) => s + p.lamports, 0n);
  assert.equal(paid + r.networkFee + r.rollover, 1_000_000_000n); // nothing lost
});

test('payments under dust are dropped and roll over', () => {
  const r = proRataPayout(10_000_000n, [
    { owner: 'whale', balance: 999_000n }, { owner: 'tiny', balance: 1_000n },
  ], { dustLamports: 1_000_000n, feePerTxLamports: 5000n, recipientsPerTx: 10 });
  assert.deepEqual(r.payments.map(p => p.owner), ['whale']);
  const paid = r.payments.reduce((s, p) => s + p.lamports, 0n);
  assert.ok(r.rollover > 0n);
  assert.equal(paid + r.networkFee + r.rollover, 10_000_000n);
});

test('no eligible wallets -> whole pot rolls over, no network fee', () => {
  const r = proRataPayout(5_000_000n, [], { dustLamports: 1_000_000n, feePerTxLamports: 5000n, recipientsPerTx: 10 });
  assert.deepEqual(r, { payments: [], networkFee: 0n, rollover: 5_000_000n });
});

test('pot too small to pay anyone above dust after fees -> everything rolls over', () => {
  const r = proRataPayout(1_500_000n, [
    { owner: 'a', balance: 1n }, { owner: 'b', balance: 1n },
  ], { dustLamports: 1_000_000n, feePerTxLamports: 5000n, recipientsPerTx: 10 });
  // split two ways = ~0.75M each < dust; one recipient alone gets 1.495M >= dust? No: we never
  // pay a wallet more than its pro-rata share, so both drop and the pot waits.
  assert.deepEqual(r.payments, []);
  assert.equal(r.rollover, 1_500_000n);
  assert.equal(r.networkFee, 0n);
});

test('network fee scales with batch count', () => {
  const holders = Array.from({ length: 25 }, (_, i) => ({ owner: 'w' + i, balance: 1000n }));
  const r = proRataPayout(25_000_000_000n, holders, { dustLamports: 1_000_000n, feePerTxLamports: 5000n, recipientsPerTx: 10 });
  assert.equal(r.networkFee, 15000n); // 3 batches
  assert.equal(r.payments.length, 25);
});

// ---------- buyback ----------
test('buyback arms at exactly 30% under the 24h high', () => {
  const base = { high24: 1.0, reserveLamports: 10_000_000_000n, lastBuybackAt: 0, now: 100_000, cfg: buyback };
  assert.equal(buybackDecision({ ...base, price: 0.71 }).act, false);
  const d = buybackDecision({ ...base, price: 0.70 });
  assert.equal(d.act, true);
  assert.equal(d.drawdownBps, 3000);
  assert.equal(d.spendLamports, 2_000_000_000n); // 20% of reserve
  assert.equal(buybackDecision({ ...base, price: 0.5 }).drawdownBps, 5000);
});

test('buyback respects the cooldown', () => {
  const base = { price: 0.5, high24: 1.0, reserveLamports: 1_000_000_000n, cfg: buyback };
  assert.equal(buybackDecision({ ...base, lastBuybackAt: 10_000, now: 10_000 + 59 * 60 }).act, false);
  assert.match(buybackDecision({ ...base, lastBuybackAt: 10_000, now: 10_000 + 59 * 60 }).reason, /cooldown/);
  assert.equal(buybackDecision({ ...base, lastBuybackAt: 10_000, now: 10_000 + 60 * 60 }).act, true);
});

test('buyback does nothing without a reserve or a price', () => {
  assert.equal(buybackDecision({ price: 0.1, high24: 1, reserveLamports: 0n, lastBuybackAt: 0, now: 1e6, cfg: buyback }).act, false);
  assert.equal(buybackDecision({ price: null, high24: 1, reserveLamports: 1n, lastBuybackAt: 0, now: 1e6, cfg: buyback }).act, false);
  assert.equal(buybackDecision({ price: 1, high24: 0, reserveLamports: 1n, lastBuybackAt: 0, now: 1e6, cfg: buyback }).act, false);
});

// ---------- ledger ----------
test('ledger totals', () => {
  const entries = [
    { type: 'toll', mint: 'M', lamports: '900', wallet: 'w1', sig: 's1', time: 1 },
    { type: 'toll', mint: 'M', lamports: '1800', wallet: 'w2', sig: 's2', time: 1 },
    { type: 'toll', mint: 'N', lamports: '50', wallet: 'w1', sig: 's3', time: 1 },
    { type: 'claim', mint: 'M', lamports: '2000', reserveLamports: '1000', holderLamports: '1000', sig: 's4', time: 2 },
    { type: 'buyback', mint: 'M', lamports: '200', tokensBurned: '12345', drawdownBps: 3100, sig: 's5', time: 3 },
    { type: 'payout', mint: 'M', lamports: '700', networkFeeLamports: '10', round: 7, recipients: 3, sig: 's6', time: 4 },
  ];
  const t = ledgerTotals(entries);
  assert.equal(t.inReserves, '800');        // 1000 claimed to reserve - 200 bought back
  assert.equal(t.paidToHolders, '700');
  assert.equal(t.boughtBack, '200');
  assert.equal(t.tokensBurned, '12345');
  assert.equal(t.snipersPaid, '2750');
  assert.equal(t.snipersTaxed, 2);          // unique wallets
  assert.equal(t.biggestToll, '1800');
  assert.equal(t.entries, 6);
});

test('ledger refuses entries without a signature', () => {
  assert.throws(() => ledgerTotals([{ type: 'payout', mint: 'M', lamports: '1', time: 1 }]), /signature/);
});

test('empty ledger totals are zeros', () => {
  assert.deepEqual(ledgerTotals([]), emptyTotals());
});

// ---------- memos & rounds ----------
test('memo formats', () => {
  assert.equal(buyMemo('Mint1', 123n, 3050), 'decay:buy:Mint1:123:3050');
  assert.equal(payMemo('Mint1', 42), 'decay:pay:Mint1:42');
});

test('rounds are fixed 6h buckets', () => {
  assert.equal(roundId(0, 6), 0);
  assert.equal(roundId(6 * 3600 - 1, 6), 0);
  assert.equal(roundId(6 * 3600, 6), 1);
  assert.equal(nextRoundAt(1, 6), 6 * 3600);
  assert.equal(nextRoundAt(6 * 3600, 6), 12 * 3600);
});
