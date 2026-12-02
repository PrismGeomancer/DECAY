// The keeper's files in ../data. ledger.json and coins.json are what the site reads;
// state.json is the keeper's working memory (cursors, toll wallets, first buys). All of it
// is public chain data, nothing secret.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './config.mjs';
import { ledgerTotals, emptyTotals } from './core.mjs';

export const DATA = process.env.DECAY_DATA_DIR || join(ROOT, 'data');

export const emptyLedger = () => ({ version: 1, updated: null, totals: emptyTotals(), entries: [] });
export const emptyCoins = () => ({ version: 1, updated: null, reserveWallet: null, unclaimedLamports: '0', owedLamports: '0', nextPayoutAt: null, coins: [] });
export const emptyState = () => ({ version: 1, coins: {} });

function read(name, fallback) {
  const p = join(DATA, name);
  if (!existsSync(p)) return fallback();
  return JSON.parse(readFileSync(p, 'utf8'));
}

function write(name, obj) {
  mkdirSync(DATA, { recursive: true });
  const p = join(DATA, name), tmp = p + '.tmp';
  writeFileSync(tmp, JSON.stringify(obj, null, 2) + '\n');
  renameSync(tmp, p); // atomic: the site never reads a half-written file
}

export const loadLedger = () => read('ledger.json', emptyLedger);
export const loadCoins = () => read('coins.json', emptyCoins);
export const loadState = () => read('state.json', emptyState);

export function saveAll({ ledger, coins, state }) {
  const now = new Date().toISOString();
  ledger.totals = ledgerTotals(ledger.entries);  // throws on an entry without a signature
  ledger.updated = now;
  coins.updated = now;
  write('state.json', state);
  write('ledger.json', ledger);
  write('coins.json', coins);
}

/** Add entries, never twice for the same signature + type + wallet. */
export function appendEntries(ledger, entries) {
  const key = e => `${e.sig}|${e.type}|${e.wallet || ''}|${e.mint}|${e.ix ?? ''}`;
  const seen = new Set(ledger.entries.map(key));
  let added = 0;
  for (const e of entries) {
    if (!e.sig) throw new Error(`refusing ledger entry without signature (${e.type})`);
    const k = key(e);
    if (seen.has(k)) continue;
    seen.add(k); ledger.entries.push(e); added++;
  }
  ledger.entries.sort((a, b) => b.time - a.time);
  return added;
}
