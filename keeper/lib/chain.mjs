// Connection, keys and transaction sending. Keys only ever come from env.
import {
  Connection, Keypair, PublicKey, Transaction, TransactionInstruction,
  VersionedTransaction, TransactionMessage, ComputeBudgetProgram,
} from '@solana/web3.js';
import bs58 from 'bs58';

export const MEMO_PROGRAM_ID = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');
export const LAMPORTS = 1_000_000_000n;

export function rpcUrl(cluster = process.env.DECAY_CLUSTER || 'mainnet') {
  if (process.env.RPC_URL) return process.env.RPC_URL;
  if (cluster === 'local') return 'http://127.0.0.1:8899';
  const key = process.env.HELIUS_KEY;
  if (cluster === 'devnet') return key ? `https://devnet.helius-rpc.com/?api-key=${key}` : 'https://api.devnet.solana.com';
  return key ? `https://mainnet.helius-rpc.com/?api-key=${key}` : 'https://api.mainnet-beta.solana.com';
}

export function connect(cluster) {
  return new Connection(rpcUrl(cluster), { commitment: 'confirmed' });
}

/** RESERVE_KEYPAIR as a JSON byte array ([12,34,...]) or a base58 secret key. */
export function loadKeypair(value = process.env.RESERVE_KEYPAIR, name = 'RESERVE_KEYPAIR') {
  if (!value) throw new Error(`${name} is not set (see keeper/.env.example)`);
  const v = value.trim();
  const bytes = v.startsWith('[') ? Uint8Array.from(JSON.parse(v)) : bs58.decode(v);
  return Keypair.fromSecretKey(bytes);
}

export function memoIx(text, signer) {
  return new TransactionInstruction({
    programId: MEMO_PROGRAM_ID,
    keys: signer ? [{ pubkey: signer, isSigner: true, isWritable: false }] : [],
    data: Buffer.from(text, 'utf8'),
  });
}

export const solStr = lamports => {
  const v = BigInt(lamports);
  const neg = v < 0n, a = neg ? -v : v;
  const s = `${a / LAMPORTS}.${String(a % LAMPORTS).padStart(9, '0')}`.replace(/\.?0+$/, '');
  return (neg ? '-' : '') + s;
};

/**
 * Send (or, in dry-run, simulate) a legacy or versioned transaction.
 * Returns { sig } on a confirmed send, { simulated: true, logs, err } in dry-run.
 * Never returns a signature for anything that was not confirmed.
 */
export async function sendOrSimulate(conn, tx, signers, { dryRun, label, payer, log = console.log }) {
  const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash('confirmed');
  if (dryRun) {
    // Simulate unsigned: a dry run needs only public keys, never a secret.
    let vtx = tx;
    if (!(tx instanceof VersionedTransaction)) {
      const msg = new TransactionMessage({ payerKey: tx.feePayer || payer, recentBlockhash: blockhash, instructions: tx.instructions }).compileToV0Message();
      vtx = new VersionedTransaction(msg);
    }
    const sim = await conn.simulateTransaction(vtx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'confirmed' });
    const { err, logs, unitsConsumed } = sim.value;
    log(`  [dry-run] ${label}: ${err ? 'WOULD FAIL ' + JSON.stringify(err) : 'ok'} (${unitsConsumed ?? '?'} CU)`);
    if (err && logs) log(logs.slice(-8).map(l => '    ' + l).join('\n'));
    return { simulated: true, err, logs };
  }
  if (tx instanceof VersionedTransaction) {
    tx.message.recentBlockhash = blockhash;
    tx.sign(signers);
  } else {
    tx.recentBlockhash = blockhash;
    tx.feePayer = tx.feePayer || signers[0].publicKey;
    tx.sign(...signers);
  }
  const raw = tx.serialize();
  const sig = await conn.sendRawTransaction(raw, { skipPreflight: false, maxRetries: 5 });
  const res = await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, 'confirmed');
  if (res.value.err) throw new Error(`${label} failed on chain: ${JSON.stringify(res.value.err)} (${sig})`);
  log(`  ${label}: ${sig}`);
  return { sig };
}

export function withPriority(tx, microLamports = Number(process.env.PRIORITY_MICROLAMPORTS || 0)) {
  if (microLamports > 0 && tx instanceof Transaction) {
    tx.instructions.unshift(ComputeBudgetProgram.setComputeUnitPrice({ microLamports }));
  }
  return tx;
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

/** Signer if RESERVE_KEYPAIR is set; otherwise (dry-run only) just the public key. */
export function reserveIdentity({ dryRun, fallbackPubkey }) {
  if (process.env.RESERVE_KEYPAIR) { const kp = loadKeypair(); return { kp, pubkey: kp.publicKey }; }
  const pk = process.env.RESERVE_PUBKEY || fallbackPubkey;
  if (dryRun && pk) return { kp: null, pubkey: new PublicKey(pk) };
  throw new Error('RESERVE_KEYPAIR is not set (dry-run also accepts RESERVE_PUBKEY or CONFIG.dbc.reserveWallet)');
}

/** SOL change of `owner` in a confirmed tx, with the network fee added back if it paid it. */
export async function lamportDelta(conn, sig, owner) {
  const tx = await conn.getTransaction(sig, { maxSupportedTransactionVersion: 0, commitment: 'confirmed' });
  const keys = tx.transaction.message.staticAccountKeys || tx.transaction.message.accountKeys;
  const i = keys.findIndex(k => k.toBase58() === owner.toBase58());
  if (i < 0) return { delta: 0n, fee: BigInt(tx.meta.fee) };
  const delta = BigInt(tx.meta.postBalances[i]) - BigInt(tx.meta.preBalances[i]);
  return { delta: i === 0 ? delta + BigInt(tx.meta.fee) : delta, fee: BigInt(tx.meta.fee) };
}
