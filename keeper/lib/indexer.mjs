// Reads DBC swaps for a pool from transaction history and turns them into trades.
// Source of truth is the program's own swap event (event CPI): it carries the on-chain
// clock the fee scheduler used (current_timestamp) and the exact fees charged.
import anchor from '@coral-xyz/anchor';
const { BorshCoder } = anchor;
import { PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { DynamicBondingCurveIdl, DYNAMIC_BONDING_CURVE_PROGRAM_ID } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { isTollTrade, secondsAfterLaunch } from './core.mjs';

const coder = new BorshCoder(DynamicBondingCurveIdl);
const EVENT_IX_TAG = Buffer.from('e445a52e51cb9a1d', 'hex'); // sha256("anchor:event")[0..8]
const SWAP_IX = new Map(DynamicBondingCurveIdl.instructions
  .filter(i => /^swap/.test(i.name))
  .map(i => [Buffer.from(i.discriminator).toString('hex'), i]));
const SWAP_EVENTS = new Set(['EvtSwap', 'EvtSwap2', 'EvtSwap3', 'EvtSwap2WithTransferHook', 'EvtSwap3WithTransferHook']);
const EVENT_RANK = n => (/^EvtSwap3/.test(n) ? 3 : /^EvtSwap2/.test(n) ? 2 : 1);
const PAYER_INDEX = 9; // swap / swap2 accounts: ..., base_mint, quote_mint, payer, ...

const num = v => (v === undefined || v === null ? 0n : BigInt(v.toString()));

/** Normalise any EvtSwap* into one shape. trade_direction 1 = QuoteToBase = buy. */
export function normaliseSwapEvent(name, d) {
  const r = d.swap_result || {};
  const tradingFee = num(r.trading_fee ?? d.trading_fee);
  const protocolFee = num(r.protocol_fee ?? d.protocol_fee);
  const referralFee = num(r.referral_fee ?? d.referral_fee);
  return {
    event: name,
    pool: d.pool.toBase58(),
    side: d.trade_direction === 1 ? 'buy' : 'sell',
    ts: Number(d.current_timestamp.toString()),
    totalFee: tradingFee + protocolFee + referralFee,
    tradingFee, protocolFee, referralFee,
  };
}

function decodeEventIx(data) {
  if (data.length < 16 || !data.subarray(0, 8).equals(EVENT_IX_TAG)) return null;
  try { return coder.events.decode(data.subarray(8).toString('base64')); } catch { return null; }
}

function accountKeysOf(tx) {
  const msg = tx.transaction.message;
  const statics = (msg.staticAccountKeys || msg.accountKeys).map(k => (k.pubkey || k).toBase58());
  const loaded = tx.meta?.loadedAddresses;
  return loaded ? [...statics, ...loaded.writable.map(String), ...loaded.readonly.map(String)] : statics;
}

/**
 * Parse one confirmed transaction (getTransaction, maxSupportedTransactionVersion 0)
 * into swaps on DBC pools. Each swap instruction is paired with the event CPI that follows it.
 */
export function parseDbcTx(tx, sig, programId = DYNAMIC_BONDING_CURVE_PROGRAM_ID.toBase58()) {
  if (!tx || tx.meta?.err) return [];
  const keys = accountKeysOf(tx);
  const msg = tx.transaction.message;
  const outer = msg.compiledInstructions || msg.instructions;
  const inner = new Map((tx.meta?.innerInstructions || []).map(g => [g.index, g.instructions]));
  const flat = [];
  outer.forEach((ix, i) => { flat.push(ix); for (const x of inner.get(i) || []) flat.push(x); });

  // One swap emits several versions of the same event (EvtSwap, EvtSwap2, EvtSwap3).
  // Group events by the swap instruction they follow and keep exactly one per swap.
  const out = [];
  let cur = null; // { payer, events: [] }
  const flush = () => {
    if (!cur || !cur.events.length) { cur = null; return; }
    const best = cur.events.sort((a, b) => EVENT_RANK(b.name) - EVENT_RANK(a.name))[0];
    out.push({ ...normaliseSwapEvent(best.name, best.data), sig, ix: out.length, slot: tx.slot, wallet: cur.payer || keys[0] });
    cur = null;
  };
  for (const ix of flat) {
    if (keys[ix.programIdIndex] !== programId) continue;
    const data = typeof ix.data === 'string' ? Buffer.from(bs58.decode(ix.data)) : Buffer.from(ix.data);
    const accts = ix.accountKeyIndexes || ix.accounts;
    if (SWAP_IX.has(data.subarray(0, 8).toString('hex'))) { flush(); cur = { payer: keys[accts[PAYER_INDEX]], events: [] }; continue; }
    const ev = decodeEventIx(data);
    if (!ev || !SWAP_EVENTS.has(ev.name)) continue;
    (cur ||= { payer: null, events: [] }).events.push(ev);
  }
  flush();
  return out;
}

/** Initialize-pool events carry the activation point (unix seconds for Timestamp configs). */
export function parseInitEvents(tx, programId = DYNAMIC_BONDING_CURVE_PROGRAM_ID.toBase58()) {
  if (!tx || tx.meta?.err) return [];
  const keys = accountKeysOf(tx);
  const groups = tx.meta?.innerInstructions || [];
  const out = [];
  for (const g of groups) for (const ix of g.instructions) {
    if (keys[ix.programIdIndex] !== programId) continue;
    const data = typeof ix.data === 'string' ? Buffer.from(bs58.decode(ix.data)) : Buffer.from(ix.data);
    const ev = decodeEventIx(data);
    if (ev && /^EvtInitializePool/.test(ev.name)) out.push({ pool: ev.data.pool.toBase58(), activation: Number(ev.data.activation_point.toString()) });
  }
  return out;
}

/** Apply trades to a coin's running state: toll wallets and first-buy times. */
export function applyTrades(coinState, trades, { activation, window }) {
  const tolls = [];
  for (const t of trades) {
    if (t.pool !== coinState.pool) continue;
    if (isTollTrade(t.ts, activation, window)) {
      coinState.tollWallets[t.wallet] = String(num(coinState.tollWallets[t.wallet]) + t.totalFee);
      tolls.push({
        type: 'toll', mint: coinState.mint, ticker: coinState.ticker, wallet: t.wallet, side: t.side,
        ix: t.ix ?? 0, lamports: String(t.totalFee), secondsAfterLaunch: secondsAfterLaunch(t.ts, activation), sig: t.sig, time: t.ts,
      });
    } else if (t.side === 'buy' && coinState.firstBuyAt[t.wallet] === undefined) {
      coinState.firstBuyAt[t.wallet] = t.ts;
    }
  }
  return tolls;
}

/** All signatures for an address newer than `until`, oldest first. */
export async function signaturesSince(conn, address, until) {
  const all = [];
  let before;
  for (;;) {
    const page = await conn.getSignaturesForAddress(new PublicKey(address), { before, until: until || undefined, limit: 1000 }, 'confirmed');
    all.push(...page);
    if (page.length < 1000) break;
    before = page[page.length - 1].signature;
  }
  return all.filter(s => !s.err).reverse();
}

export async function fetchTx(conn, sig) {
  return conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
}

/**
 * Buyers on a non-DBC venue (the graduated DAMM v2 pool), by token balance change:
 * an owner whose balance of `mint` went up in a tx that touched the pool bought.
 */
export function buyersFromBalances(tx, mint, ignoreOwners) {
  if (!tx || tx.meta?.err) return [];
  const pre = new Map(), post = new Map();
  for (const b of tx.meta.preTokenBalances || []) if (b.mint === mint) pre.set(b.owner, BigInt(b.uiTokenAmount.amount));
  for (const b of tx.meta.postTokenBalances || []) if (b.mint === mint) post.set(b.owner, BigInt(b.uiTokenAmount.amount));
  const out = [];
  for (const [owner, after] of post) {
    if (ignoreOwners.has(owner)) continue;
    if (after > (pre.get(owner) || 0n)) out.push(owner);
  }
  return out;
}
