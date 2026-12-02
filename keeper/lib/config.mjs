// CONFIG has one home: the inline script in ../index.html, between the
// CONFIG:BEGIN / CONFIG:END markers. The keeper reads it from there so the
// site and the keeper can never disagree about a number.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(here, '..', '..');

export function loadSiteConfig(html = readFileSync(join(ROOT, 'index.html'), 'utf8')) {
  const m = html.match(/\/\*\s*CONFIG:BEGIN\s*\*\/([\s\S]*?)\/\*\s*CONFIG:END\s*\*\//);
  if (!m) throw new Error('CONFIG block not found in index.html');
  // The block is a plain object literal assigned to `const CONFIG`.
  const body = m[1].replace(/^\s*const\s+CONFIG\s*=\s*/, 'return ').replace(/;\s*$/, '');
  return new Function('Object', body)(Object);
}

const site = loadSiteConfig();

// Keeper-only values (curve shape). They change the price path, not any number
// the site claims.
export const CONFIG = Object.freeze({
  ...site,
  curve: Object.freeze({
    totalSupply: 1_000_000_000,
    percentageSupplyOnMigration: 20,
    migrationQuoteThresholdSol: 85,
  }),
});
