// The four things the keeper does with money: claim, buy back & burn, sweep-burn, pay out.
// Every function returns ledger entries only for confirmed transactions.
import {
  PublicKey, SystemProgram, Transaction, TransactionInstruction, TransactionMessage,
  VersionedTransaction, AddressLookupTableAccount,
} from '@solana/web3.js';
import { getAssociatedTokenAddressSync, createBurnInstruction, getAccount } from '@solana/spl-token';
import BN from 'bn.js';
import { getCurrentPoint } from '@meteora-ag/dynamic-bonding-curve-sdk';
import { CpAmm, getTokenProgram } from '@meteora-ag/cp-amm-sdk';
import { sendOrSimulate, memoIx, lamportDelta, solStr } from './chain.mjs';
import { splitPartnerClaim, buyMemo, payMemo, proRataPayout } from './core.mjs';

const SOL_MINT = 'So11111111111111111111111111111111111111112';
const JUP = process.env.JUP_API || 'https://lite-api.jup.ag/swap/v1';
const now = () => Math.floor(Date.now() / 1000);

// ---------- claim ----------
/** Claim the partner (reserve) share of this coin's fees: DBC curve, then DAMM v2 after graduation. */
export async function claimFees(ctx, coin, poolState) {
  const { conn, client, reserve, dryRun, cfg, log } = ctx;
  const entries = [];
  const claims = [];

  const pending = BigInt(poolState.partnerQuoteFee.toString());
  if (pending > 0n) {
    const tx = await client.partner.claimPartnerTradingFee({
      pool: new PublicKey(coin.pool), feeClaimer: reserve.pubkey, payer: reserve.pubkey,
      maxBaseAmount: new BN(0), maxQuoteAmount: new BN(pending.toString()), receiver: reserve.pubkey,
    });
    claims.push({ tx, label: `claim curve fees $${coin.ticker} (${solStr(pending)} SOL)`, expected: pending, source: 'curve' });
  }

  if (coin.migrated && coin.dammPool) {
    const amm = new CpAmm(conn);
    const pool = await amm.fetchPoolState(new PublicKey(coin.dammPool));
    const positions = await amm.getUserPositionByPool(new PublicKey(coin.dammPool), reserve.pubkey);
    for (const p of positions) {
      const tx = await amm.claimPositionFee({
        owner: reserve.pubkey, position: p.position, pool: new PublicKey(coin.dammPool), positionNftAccount: p.positionNftAccount,
        tokenAMint: pool.tokenAMint, tokenBMint: pool.tokenBMint, tokenAVault: pool.tokenAVault, tokenBVault: pool.tokenBVault,
        tokenAProgram: getTokenProgram(pool.tokenAFlag), tokenBProgram: getTokenProgram(pool.tokenBFlag),
        receiver: reserve.pubkey, feePayer: reserve.pubkey,
      });
      claims.push({ tx, label: `claim graduated pool fees $${coin.ticker}`, expected: null, source: 'damm-v2' });
    }
    if (!poolState.isPartnerWithdrawSurplus && poolState.isMigrated) {
      const tx = await client.partner.partnerWithdrawSurplus({ feeClaimer: reserve.pubkey, pool: new PublicKey(coin.pool) });
      claims.push({ tx, label: `withdraw curve surplus $${coin.ticker}`, expected: null, source: 'surplus' });
    }
  }

  for (const c of claims) {
    const r = await sendOrSimulate(conn, c.tx, [reserve.kp], { dryRun, label: c.label, payer: reserve.pubkey, log });
    if (!r.sig) continue;
    const { delta } = await lamportDelta(conn, r.sig, reserve.pubkey);
    if (delta <= 0n) continue;
    const split = splitPartnerClaim(delta, cfg.dbc);
    coin.reserveLamports = String(BigInt(coin.reserveLamports) + split.reserve);
    coin.holderPotLamports = String(BigInt(coin.holderPotLamports) + split.holders);
    entries.push({
      type: 'claim', mint: coin.mint, ticker: coin.ticker, source: c.source, lamports: String(delta),
      reserveLamports: String(split.reserve), holderLamports: String(split.holders), sig: r.sig, time: now(),
    });
  }
  return entries;
}

// ---------- buyback ----------
const ixFromJup = i => new TransactionInstruction({
  programId: new PublicKey(i.programId),
  keys: i.accounts.map(a => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
  data: Buffer.from(i.data, 'base64'),
});

async function jupiterBuyTx(ctx, coin, lamports) {
  const { conn, reserve } = ctx;
  const q = await fetch(`${JUP}/quote?inputMint=${SOL_MINT}&outputMint=${coin.mint}&amount=${lamports}&slippageBps=100`).then(r => r.json());
  if (!q || q.error || !q.otherAmountThreshold) throw new Error(`jupiter quote: ${q?.error || 'no route'}`);
  const ins = await fetch(`${JUP}/swap-instructions`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ quoteResponse: q, userPublicKey: reserve.pubkey.toBase58(), wrapAndUnwrapSol: true }),
  }).then(r => r.json());
  if (ins.error) throw new Error(`jupiter swap-instructions: ${ins.error}`);
  const minOut = BigInt(q.otherAmountThreshold);
  const ata = getAssociatedTokenAddressSync(new PublicKey(coin.mint), reserve.pubkey);
  const ixs = [
    ...(ins.computeBudgetInstructions || []).map(ixFromJup),
    ...(ins.setupInstructions || []).map(ixFromJup),
    ixFromJup(ins.swapInstruction),
    ...(ins.cleanupInstruction ? [ixFromJup(ins.cleanupInstruction)] : []),
  ];
  const alts = await Promise.all((ins.addressLookupTableAddresses || []).map(async a => {
    const v = await conn.getAddressLookupTable(new PublicKey(a)); return v.value;
  }));
  return { ixs, alts: alts.filter(Boolean), minOut, ata, via: 'jupiter' };
}

async function curveBuyTx(ctx, coin, lamports) {
  const { conn, client, reserve } = ctx;
  const virtualPool = await client.state.getPool(coin.pool);
  const config = await client.state.getPoolConfig(virtualPool.poolState.config);
  const currentPoint = await getCurrentPoint(conn, config.activationType);
  const quote = client.pool.swapQuote({ virtualPool, config, swapBaseForQuote: false, amountIn: new BN(lamports.toString()), slippageBps: 100, hasReferral: false, currentPoint });
  const tx = await client.pool.swap({
    owner: reserve.pubkey, payer: reserve.pubkey, pool: new PublicKey(coin.pool), amountIn: new BN(lamports.toString()),
    minimumAmountOut: quote.minimumAmountOut, swapBaseForQuote: false, referralTokenAccount: null,
  });
  const ata = getAssociatedTokenAddressSync(new PublicKey(coin.mint), reserve.pubkey);
  return { ixs: tx.instructions, alts: [], minOut: BigInt(quote.minimumAmountOut.toString()), ata, via: 'curve' };
}

/** Buy the dump with the coin's reserve, burn what was bought and memo it — one transaction. */
export async function buybackAndBurn(ctx, coin, decision) {
  const { conn, reserve, dryRun, log } = ctx;
  const lamports = decision.spendLamports;
  let plan;
  try { plan = await jupiterBuyTx(ctx, coin, lamports); }
  catch (e) {
    if (coin.migrated) throw e;
    log(`  jupiter unavailable (${e.message}); using the bonding curve`);
    plan = await curveBuyTx(ctx, coin, lamports);
  }
  const memo = buyMemo(coin.mint, lamports, decision.drawdownBps);
  // We burn the guaranteed minimum out in the same tx; any extra from slippage is swept next run.
  plan.ixs.push(createBurnInstruction(plan.ata, new PublicKey(coin.mint), reserve.pubkey, plan.minOut));
  plan.ixs.push(memoIx(memo, reserve.pubkey));
  const { blockhash } = await conn.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: reserve.pubkey, recentBlockhash: blockhash, instructions: plan.ixs }).compileToV0Message(plan.alts);
  const tx = new VersionedTransaction(msg);
  const r = await sendOrSimulate(conn, tx, [reserve.kp], { dryRun, label: `buyback & burn $${coin.ticker} ${solStr(lamports)} SOL via ${plan.via} (${memo})`, payer: reserve.pubkey, log });
  if (!r.sig) return [];
  coin.reserveLamports = String(BigInt(coin.reserveLamports) - lamports);
  coin.boughtBackLamports = String(BigInt(coin.boughtBackLamports || 0) + lamports);
  coin.tokensBurned = String(BigInt(coin.tokensBurned || 0) + plan.minOut);
  coin.lastBuybackAt = now();
  return [{ type: 'buyback', mint: coin.mint, ticker: coin.ticker, lamports: String(lamports), tokensBurned: String(plan.minOut), drawdownBps: decision.drawdownBps, via: plan.via, memo, sig: r.sig, time: now() }];
}

/** Burn any coin tokens sitting in the reserve wallet (buyback slippage, graduated-pool base fees). */
export async function sweepBurn(ctx, coin) {
  const { conn, reserve, dryRun, log } = ctx;
  const ata = getAssociatedTokenAddressSync(new PublicKey(coin.mint), reserve.pubkey);
  let amount = 0n;
  try { amount = (await getAccount(conn, ata, 'confirmed')).amount; } catch { return []; }
  if (amount === 0n) return [];
  const memo = `decay:burn:${coin.mint}:${amount}`;
  const tx = new Transaction().add(createBurnInstruction(ata, new PublicKey(coin.mint), reserve.pubkey, amount), memoIx(memo, reserve.pubkey));
  tx.feePayer = reserve.pubkey;
  const r = await sendOrSimulate(conn, tx, [reserve.kp], { dryRun, label: `burn ${amount} leftover $${coin.ticker}`, payer: reserve.pubkey, log });
  if (!r.sig) return [];
  coin.tokensBurned = String(BigInt(coin.tokensBurned || 0) + amount);
  return [{ type: 'burn', mint: coin.mint, ticker: coin.ticker, lamports: '0', tokensBurned: String(amount), memo, sig: r.sig, time: now() }];
}

// ---------- payout ----------
export const RECIPIENTS_PER_TX = 18;
export const FEE_PER_TX = 5000n;

/** Pay this coin's holder share pro rata in SOL. Batches that fail roll back into the pot. */
export async function payHolders(ctx, coin, holders, round) {
  const { conn, reserve, dryRun, cfg, log } = ctx;
  const pot = BigInt(coin.holderPotLamports);
  const plan = proRataPayout(pot, holders, {
    dustLamports: BigInt(Math.round(cfg.payout.dustSol * 1e9)), feePerTxLamports: FEE_PER_TX, recipientsPerTx: RECIPIENTS_PER_TX,
  });
  if (!plan.payments.length) { log(`  $${coin.ticker}: nobody to pay this round (${holders.length} eligible), ${solStr(pot)} SOL waits`); return []; }

  const entries = [];
  const memo = payMemo(coin.mint, round);
  let spent = 0n;
  for (let i = 0; i < plan.payments.length; i += RECIPIENTS_PER_TX) {
    const batch = plan.payments.slice(i, i + RECIPIENTS_PER_TX);
    const tx = new Transaction().add(memoIx(memo, reserve.pubkey));
    for (const p of batch) tx.add(SystemProgram.transfer({ fromPubkey: reserve.pubkey, toPubkey: new PublicKey(p.owner), lamports: p.lamports }));
    tx.feePayer = reserve.pubkey;
    const sum = batch.reduce((s, p) => s + p.lamports, 0n);
    try {
      const r = await sendOrSimulate(conn, tx, [reserve.kp], { dryRun, label: `pay ${batch.length} holders of $${coin.ticker} ${solStr(sum)} SOL (${memo})`, payer: reserve.pubkey, log });
      if (!r.sig) continue;
      const { fee } = await lamportDelta(conn, r.sig, reserve.pubkey);
      spent += sum + fee;
      entries.push({ type: 'payout', mint: coin.mint, ticker: coin.ticker, lamports: String(sum), networkFeeLamports: String(fee), round, recipients: batch.length, memo, sig: r.sig, time: now() });
    } catch (e) { log(`  payout batch failed, rolls over: ${e.message}`); }
  }
  coin.holderPotLamports = String(pot - spent);
  coin.paidLamports = String(BigInt(coin.paidLamports || 0) + entries.reduce((s, e) => s + BigInt(e.lamports), 0n));
  return entries;
}
