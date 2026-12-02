import { test } from 'node:test';
import assert from 'node:assert/strict';
import anchor from '@coral-xyz/anchor';
import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { DynamicBondingCurveIdl as idl, DYNAMIC_BONDING_CURVE_PROGRAM_ID } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { parseDbcTx, applyTrades, buyersFromBalances } from '../lib/indexer.mjs';

const { BorshCoder, BN } = anchor;
const coder = new BorshCoder(idl);
const TAG = Buffer.from('e445a52e51cb9a1d', 'hex');
const PROGRAM = DYNAMIC_BONDING_CURVE_PROGRAM_ID.toBase58();
const pool = Keypair.generate().publicKey;
const JUP = Keypair.generate().publicKey.toBase58();

function swapEvent(ts, dir, trading, protocol) {
  const data = coder.types.encode('EvtSwap2', {
    pool, config: pool, trade_direction: dir, has_referral: false,
    swap_parameters: { amount_0: new BN(1), amount_1: new BN(0), swap_mode: 0 },
    swap_result: {
      included_fee_input_amount: new BN(0), excluded_fee_input_amount: new BN(0), amount_left: new BN(0),
      output_amount: new BN(0), next_sqrt_price: new BN(1), trading_fee: new BN(trading), protocol_fee: new BN(protocol), referral_fee: new BN(0),
    },
    quote_reserve_amount: new BN(0), migration_threshold: new BN(0), current_timestamp: new BN(ts),
  });
  const disc = Buffer.from(idl.events.find(e => e.name === 'EvtSwap2').discriminator);
  return bs58.encode(Buffer.concat([TAG, disc, data]));
}
const swap2Data = bs58.encode(Buffer.concat([Buffer.from(idl.instructions.find(i => i.name === 'swap2').discriminator), Buffer.alloc(17)]));

// account keys: 0 feePayer(trader A), 1 program, 2 traderB, 3 jupiter, 4..13 filler
function makeTx({ traders, viaJupiter = false }) {
  const keys = [traders[0], PROGRAM, traders[1] || traders[0], JUP, ...Array.from({ length: 10 }, () => Keypair.generate().publicKey.toBase58())];
  const accounts = payerIdx => [4, 5, 6, 7, 8, 9, 10, 11, 12, payerIdx, 13, 13, 13, 13, 1];
  const outer = [], inner = [];
  traders.forEach((t, i) => {
    const payerIdx = keys.indexOf(t);
    if (viaJupiter) {
      outer.push({ programIdIndex: 3, accounts: [], data: '' });
      inner.push({ index: i, instructions: [
        { programIdIndex: 1, accounts: accounts(payerIdx), data: swap2Data },
        { programIdIndex: 1, accounts: [], data: t.ev },
      ] });
    } else {
      outer.push({ programIdIndex: 1, accounts: accounts(payerIdx), data: swap2Data });
      inner.push({ index: i, instructions: [{ programIdIndex: 1, accounts: [], data: t.ev }] });
    }
  });
  return { slot: 1, transaction: { message: { accountKeys: keys.map(k => ({ toBase58: () => String(k) })), instructions: outer } }, meta: { err: null, innerInstructions: inner } };
}

function trader(ts, dir, trading, protocol) {
  const s = new String(Keypair.generate().publicKey.toBase58()); // String object so we can hang the event on it
  s.ev = swapEvent(ts, dir, trading, protocol);
  return s;
}

test('parses a direct swap and its event: trader, side, total fee, on-chain clock', () => {
  const a = trader(1002, 1, 720, 180);
  const [s] = parseDbcTx(makeTx({ traders: [a] }), 'sigA');
  assert.equal(s.wallet, String(a));
  assert.equal(s.side, 'buy');
  assert.equal(s.ts, 1002);
  assert.equal(s.totalFee, 900n);
  assert.equal(s.sig, 'sigA');
  assert.equal(s.pool, pool.toBase58());
});

test('pairs each event with its own swap when routed through an aggregator', () => {
  const a = trader(1001, 1, 8, 2), b = trader(1001, 0, 80, 20);
  const swaps = parseDbcTx(makeTx({ traders: [a, b], viaJupiter: true }), 'sigJ');
  assert.equal(swaps.length, 2);
  assert.deepEqual(swaps.map(s => [s.wallet, s.side, s.totalFee]), [[String(a), 'buy', 10n], [String(b), 'sell', 100n]]);
});

function swap3Event(ts, trading, protocol) {
  const data = coder.types.encode('EvtSwap3', {
    pool, config: pool, trade_direction: 1, swap_mode: 0, has_referral: false, fee_on_base_token: false,
    included_transfer_fee_amount_in: new BN(0), excluded_transfer_fee_amount_in: new BN(0),
    included_transfer_fee_amount_out: new BN(0), excluded_transfer_fee_amount_out: new BN(0),
    trading_fee: new BN(trading), protocol_fee: new BN(protocol), referral_fee: new BN(0),
    next_sqrt_price: new BN(1), quote_reserve: new BN(0), current_timestamp: new BN(ts),
  });
  return bs58.encode(Buffer.concat([TAG, Buffer.from(idl.events.find(e => e.name === 'EvtSwap3').discriminator), data]));
}

test('one swap emitting EvtSwap2 + EvtSwap3 counts once (seen on the real program)', () => {
  const a = trader(1001, 1, 720, 180);
  const tx = makeTx({ traders: [a] });
  tx.meta.innerInstructions[0].instructions.push({ programIdIndex: 1, accounts: [], data: swap3Event(1001, 720, 180) });
  const swaps = parseDbcTx(tx, 'dup');
  assert.equal(swaps.length, 1);
  assert.equal(swaps[0].event, 'EvtSwap3');
  assert.equal(swaps[0].totalFee, 900n);
});

test('failed transactions produce no trades', () => {
  const tx = makeTx({ traders: [trader(1000, 1, 1, 1)] });
  tx.meta.err = { InstructionError: [0, 'Custom'] };
  assert.deepEqual(parseDbcTx(tx, 'x'), []);
});

test('applyTrades: toll window by on-chain clock, 3.000 s edge, first buys after window', () => {
  const coin = { mint: 'M', ticker: 'TST', pool: pool.toBase58(), tollWallets: {}, firstBuyAt: {} };
  const P = pool.toBase58();
  const trades = [
    { pool: P, wallet: 'creator', side: 'buy', ts: 1000, totalFee: 900n, sig: 's0' },   // 0 s, creator pays too
    { pool: P, wallet: 'bot', side: 'buy', ts: 1002, totalFee: 450n, sig: 's1' },       // 2 s
    { pool: P, wallet: 'edge', side: 'buy', ts: 1003, totalFee: 5n, sig: 's2' },        // exactly 3 s -> not toll
    { pool: P, wallet: 'bot', side: 'sell', ts: 1001, totalFee: 90n, sig: 's3' },       // sells pay the toll too
    { pool: P, wallet: 'late', side: 'buy', ts: 1100, totalFee: 1n, sig: 's4' },
    { pool: P, wallet: 'late', side: 'buy', ts: 1200, totalFee: 1n, sig: 's5' },        // first buy stays 1100
    { pool: 'other', wallet: 'x', side: 'buy', ts: 1000, totalFee: 1n, sig: 's6' },
  ];
  const tolls = applyTrades(coin, trades, { activation: 1000, window: 3 });
  assert.deepEqual(tolls.map(t => [t.wallet, t.lamports, t.secondsAfterLaunch, t.side]), [
    ['creator', '900', 0, 'buy'], ['bot', '450', 2, 'buy'], ['bot', '90', 1, 'sell'],
  ]);
  assert.deepEqual(coin.tollWallets, { creator: '900', bot: '540' });
  assert.deepEqual(coin.firstBuyAt, { edge: 1003, late: 1100 });
});

test('buyersFromBalances finds owners whose balance went up, ignoring the pool', () => {
  const tx = { meta: { err: null,
    preTokenBalances: [{ mint: 'M', owner: 'pool', uiTokenAmount: { amount: '1000' } }, { mint: 'M', owner: 'seller', uiTokenAmount: { amount: '50' } }],
    postTokenBalances: [{ mint: 'M', owner: 'pool', uiTokenAmount: { amount: '900' } }, { mint: 'M', owner: 'buyer', uiTokenAmount: { amount: '100' } }, { mint: 'M', owner: 'seller', uiTokenAmount: { amount: '0' } }],
  } };
  assert.deepEqual(buyersFromBalances(tx, 'M', new Set(['pool'])), ['buyer']);
});
