// Pure DECAY accounting rules. No network, no keys — everything here is unit tested.
// Amounts are BigInt lamports (SOL) or raw token units; ledger JSON stores them as strings.

// ---------- fee split ----------
/** Percent of the *total* fee going to each bucket. Derived from CONFIG, never typed. */
export function derivedShares(dbc) {
  if (dbc.reserveShare + dbc.holderShare !== 100) throw new Error('reserveShare + holderShare must add up to 100');
  if (dbc.creatorShare !== 0) throw new Error('creatorShare must be 0: no creator cut on DECAY');
  if (dbc.platformShare !== 0) throw new Error('platformShare must be 0: DECAY takes nothing');
  const rest = 100 - dbc.meteoraShare;
  return {
    meteora: dbc.meteoraShare,
    reserve: (rest * dbc.reserveShare) / 100,
    holders: (rest * dbc.holderShare) / 100,
    creator: 0,
    platform: 0,
  };
}

/** Split a claimed partner fee (already net of Meteora) into reserve / holder share. */
export function splitPartnerClaim(lamports, dbc) {
  const holders = (lamports * BigInt(dbc.holderShare)) / 100n;
  return { reserve: lamports - holders, holders };
}

/** Split a total swap fee the way the DBC program does (protocol share rounds down). */
export function splitTotalFee(totalLamports, dbc) {
  const meteora = (totalLamports * BigInt(dbc.meteoraShare)) / 100n;
  return { meteora, ...splitPartnerClaim(totalLamports - meteora, dbc) };
}

// ---------- toll window ----------
/**
 * The pool's fee scheduler uses period = floor((now - activation) / window), so
 * elapsed in [0, window) pays the toll and elapsed >= window pays the base fee.
 * `tradeTs` must be the on-chain clock the program saw (EvtSwap.current_timestamp).
 */
export function isTollTrade(tradeTs, activationTs, window) {
  const elapsed = tradeTs - activationTs;
  return elapsed >= 0 && elapsed < window;
}

export function secondsAfterLaunch(tradeTs, activationTs) {
  return Math.round((tradeTs - activationTs) * 1000) / 1000;
}

// ---------- eligibility ----------
/**
 * Wallets that get a holder payout: first buy after the window, still hold >= minHold,
 * never paid the toll on this coin, and not an excluded address (pool vaults, reserve).
 * A wallet with no recorded buy (tokens received by transfer) does not qualify.
 */
export function eligibleHolders({ balances, firstBuyAt, activation, window, tollWallets, excluded, minHoldRaw }) {
  const out = [];
  for (const [owner, balance] of balances) {
    if (excluded.has(owner) || tollWallets.has(owner)) continue;
    if (balance < minHoldRaw) continue;
    const first = firstBuyAt.get(owner);
    if (first === undefined || first - activation < window) continue;
    out.push({ owner, balance });
  }
  return out;
}

// ---------- payout ----------
/**
 * Pro-rata by balance against the total of ALL eligible wallets. A wallet whose share is
 * under dust is dropped and its share rolls over (it is never handed to the others).
 * Network fees come out of the pot. Invariant: sum(payments) + networkFee + rollover == pot.
 */
export function proRataPayout(potLamports, holders, { dustLamports, feePerTxLamports, recipientsPerTx }) {
  const none = { payments: [], networkFee: 0n, rollover: potLamports };
  if (!holders.length || potLamports <= 0n) return none;
  const total = holders.reduce((s, h) => s + h.balance, 0n);
  if (total <= 0n) return none;

  let set = holders;
  for (;;) {
    const batches = BigInt(Math.ceil(set.length / recipientsPerTx));
    const networkFee = batches * feePerTxLamports;
    const distributable = potLamports - networkFee;
    if (distributable <= 0n) return none;
    const priced = set.map(h => ({ owner: h.owner, lamports: (distributable * h.balance) / total }));
    const kept = priced.filter(p => p.lamports >= dustLamports);
    if (!kept.length) return none;
    if (kept.length === set.length) {
      const paid = kept.reduce((s, p) => s + p.lamports, 0n);
      return { payments: kept, networkFee, rollover: potLamports - paid - networkFee };
    }
    const keep = new Set(kept.map(p => p.owner));
    set = set.filter(h => keep.has(h.owner));
  }
}

// ---------- buyback ----------
export function buybackDecision({ price, high24, reserveLamports, lastBuybackAt, now, cfg }) {
  if (!(price > 0) || !(high24 > 0)) return { act: false, reason: 'no price' };
  if (reserveLamports <= 0n) return { act: false, reason: 'empty reserve' };
  const drawdownBps = Math.max(0, Math.floor((1 - price / high24) * 10_000 + 1e-6));
  if (drawdownBps < cfg.trigger * 100) return { act: false, drawdownBps, reason: 'calm' };
  if (lastBuybackAt && now - lastBuybackAt < cfg.cooldownMin * 60) return { act: false, drawdownBps, reason: 'cooldown' };
  const spendLamports = (reserveLamports * BigInt(cfg.spend)) / 100n;
  if (spendLamports <= 0n) return { act: false, drawdownBps, reason: 'empty reserve' };
  return { act: true, drawdownBps, spendLamports, reason: 'armed' };
}

// ---------- ledger ----------
export function emptyTotals() {
  return { inReserves: '0', paidToHolders: '0', boughtBack: '0', tokensBurned: '0', snipersPaid: '0', snipersTaxed: 0, biggestToll: '0', entries: 0 };
}

export function ledgerTotals(entries) {
  let reserveIn = 0n, boughtBack = 0n, paid = 0n, burned = 0n, snipers = 0n, biggest = 0n;
  const wallets = new Set();
  for (const e of entries) {
    if (!e.sig) throw new Error(`ledger entry without a signature: ${e.type} ${e.mint}`);
    const v = BigInt(e.lamports);
    switch (e.type) {
      case 'claim': reserveIn += BigInt(e.reserveLamports); break;
      case 'buyback': boughtBack += v; burned += BigInt(e.tokensBurned || 0); break;
      case 'payout': paid += v; break;
      case 'toll': snipers += v; wallets.add(e.wallet); if (v > biggest) biggest = v; break;
      case 'burn': burned += BigInt(e.tokensBurned || 0); break;
      default: throw new Error(`unknown ledger entry type ${e.type}`);
    }
  }
  return {
    inReserves: String(reserveIn - boughtBack),
    paidToHolders: String(paid),
    boughtBack: String(boughtBack),
    tokensBurned: String(burned),
    snipersPaid: String(snipers),
    snipersTaxed: wallets.size,
    biggestToll: String(biggest),
    entries: entries.length,
  };
}

// ---------- memos & rounds ----------
export const buyMemo = (mint, lamports, drawdownBps) => `decay:buy:${mint}:${lamports}:${drawdownBps}`;
export const payMemo = (mint, round) => `decay:pay:${mint}:${round}`;
export const roundId = (nowSec, roundHours) => Math.floor(nowSec / (roundHours * 3600));
export const nextRoundAt = (nowSec, roundHours) => (roundId(nowSec, roundHours) + 1) * roundHours * 3600;
