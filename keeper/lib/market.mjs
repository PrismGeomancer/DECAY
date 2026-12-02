// Price, 24h high and holder snapshots.
import { PublicKey } from '@solana/web3.js';
import { TOKEN_PROGRAM_ID } from '@solana/spl-token';
import { getPriceFromSqrtPrice } from '@meteora-ag/dynamic-bonding-curve-sdk';

const DAY = 86_400;

/** SOL per token from the bonding curve's sqrt price (6-decimal coin, 9-decimal SOL). */
export function curvePrice(poolState) {
  return Number(getPriceFromSqrtPrice(poolState.sqrtPrice, 6, 9).toString());
}

async function getJson(url) {
  const r = await fetch(url, { headers: { accept: 'application/json' } });
  if (!r.ok) throw new Error(`${r.status} ${url}`);
  return r.json();
}

/** Highs in SOL over the last 24h from GeckoTerminal 15-minute candles. */
export async function geckoHigh24(poolAddress, now) {
  try {
    const j = await getJson(`https://api.geckoterminal.com/api/v2/networks/solana/pools/${poolAddress}/ohlcv/minute?aggregate=15&limit=96&currency=token`);
    const list = j?.data?.attributes?.ohlcv_list || [];
    const highs = list.filter(c => c[0] >= now - DAY).map(c => Number(c[2])).filter(Number.isFinite);
    return highs.length ? Math.max(...highs) : null;
  } catch { return null; }
}

/** SOL price of a graduated coin from DexScreener (priceNative = quote per token). */
export async function dexPrice(mint) {
  try {
    const pairs = await getJson(`https://api.dexscreener.com/tokens/v1/solana/${mint}`);
    const sol = (pairs || []).filter(p => p.quoteToken?.symbol === 'SOL').sort((a, b) => (b.liquidity?.usd || 0) - (a.liquidity?.usd || 0));
    return sol[0] ? Number(sol[0].priceNative) : null;
  } catch { return null; }
}

/**
 * Price and 24h high. The high is the max of GeckoTerminal candles, the keeper's own
 * hourly samples and the current price, so a missing feed can only lower the high
 * (making a buyback less likely), never invent a drawdown.
 */
export async function priceAndHigh({ coin, poolState, now }) {
  const price = coin.migrated ? await dexPrice(coin.mint) : curvePrice(poolState);
  coin.priceSamples = (coin.priceSamples || []).filter(([t]) => t >= now - DAY);
  if (price > 0) coin.priceSamples.push([now, price]);
  const own = coin.priceSamples.map(([, p]) => p);
  const gecko = await geckoHigh24(coin.migrated && coin.dammPool ? coin.dammPool : coin.pool, now);
  const high24 = Math.max(...own, gecko || 0, price || 0);
  return { price, high24: high24 > 0 ? high24 : null };
}

/** owner -> raw balance for every SPL token account of `mint`. */
export async function holderBalances(conn, mint) {
  const accts = await conn.getProgramAccounts(TOKEN_PROGRAM_ID, {
    commitment: 'confirmed',
    filters: [{ dataSize: 165 }, { memcmp: { offset: 0, bytes: mint } }],
    dataSlice: { offset: 32, length: 40 }, // owner (32) + amount (8)
  });
  const out = new Map();
  for (const { account } of accts) {
    const d = account.data;
    const owner = new PublicKey(d.subarray(0, 32)).toBase58();
    const amount = d.readBigUInt64LE(32);
    if (amount > 0n) out.set(owner, (out.get(owner) || 0n) + amount);
  }
  return out;
}

/** Program-owned addresses (pool authorities, vault PDAs, lockers) are off the ed25519 curve. */
export const isWallet = owner => PublicKey.isOnCurve(new PublicKey(owner).toBytes());

/** Metaplex metadata: name, symbol, uri (strings are padded with \0). */
export async function readMetadata(conn, mint) {
  const MPL = new PublicKey('metaqbxxUerdq28cj1RbAWkYQm3ybzjb6a8bt518x1s');
  const [pda] = PublicKey.findProgramAddressSync([Buffer.from('metadata'), MPL.toBuffer(), new PublicKey(mint).toBuffer()], MPL);
  const acc = await conn.getAccountInfo(pda);
  if (!acc) return { name: '', symbol: '', uri: '' };
  const d = acc.data; let o = 1 + 32 + 32;
  const str = () => { const n = d.readUInt32LE(o); o += 4; const s = d.subarray(o, o + n).toString('utf8').replace(/\0+$/, ''); o += n; return s; };
  return { name: str(), symbol: str(), uri: str() };
}

export async function readImage(uri) {
  if (!/^https?:\/\//.test(uri)) return '';
  try { const j = await getJson(uri.split('#')[0]); return typeof j.image === 'string' ? j.image : ''; } catch { return ''; }
}
