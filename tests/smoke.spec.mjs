// Smoke test of the static site: empty data, slot cycling, wheel hand-off, empty states,
// 320 px layout, no console errors. Optional: a run against real keeper output.
import { test, expect } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function watchErrors(page) {
  const errors = [];
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push('console: ' + m.text()); });
  return errors;
}
const NAMES = ['SNIPE', 'CLIFF', 'VAULT', 'DUMP', 'PAYOUT'];

test('loads with empty data, every section shows its empty state, no console errors', async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto('index.html?nointro');
  await expect(page).toHaveTitle('DECAY — Snipers decay. Holders collect');
  await expect(page.locator('#name')).toHaveText('SNIPE', { timeout: 3000 });
  await expect(page.locator('#online')).toHaveText('0');
  await expect(page.locator('.sb-online')).toContainText('sniper wallets taxed · the first toll opens at the first launch');
  await expect(page.locator('#lvNote')).toHaveText('Nothing has launched yet. The first toll opens at the first launch.');
  for (const id of ['#lvNewest', '#lvReserves', '#lvPaid', '#lvSnipers', '#lvNext']) await expect(page.locator(id)).toHaveText('—');
  await expect(page.locator('#coinsBody')).toHaveText('No coins yet. Launch the first one and its toll opens the second it goes live.');
  await expect(page.locator('#wallBody')).toHaveText('The wall is empty. It fills the first time a bot tries.');
  await expect(page.locator('#ledgerBody')).toHaveText('No entries yet. The first one is written at the first launch.');
  await expect(page.locator('#pumpRate')).toHaveText('Set by pump.fun');
  await expect(page.locator('#launchLabel')).toHaveText('Launches open soon.');
  await expect(page.locator('#faqToken')).toBeHidden();
  await expect(page.locator('#proof')).toBeHidden();
  await expect(page.locator('.risk')).toHaveText('Not financial advice. Meme coins can lose all their value. Verify the contract on the official X before you buy.');
  // numbers rendered from CONFIG
  await expect(page.locator('#rules .rule').first()).toContainText('3 s');
  await expect(page.locator('#compare')).toContainText("40% to the coin's reserve, 40% to its holders, 20% to Meteora");
  await page.waitForTimeout(800);
  expect(errors).toEqual([]);
});

test('header Twitter button sits left of Launch a coin and stays put while the link is empty', async ({ page }) => {
  for (const width of [1440, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto('index.html?nointro');
    const tw = page.locator('#twLink'), launch = page.locator('.head-actions .launch:not(.tw)');
    await expect(tw).toHaveText('Twitter');
    const a = await tw.boundingBox(), b = await launch.boundingBox();
    expect(a.x + a.width).toBeLessThan(b.x);
    expect(b.x + b.width).toBeLessThanOrEqual(width);
    await tw.click();
    expect(await page.evaluate(() => location.hash + scrollY)).toBe('0');
  }
});

test('all five slots cycle with their HUD labels', async ({ page }) => {
  await page.goto('index.html?nointro');
  const labels = [['Window', 'Toll', 'Exempt'], ['Before', 'After', 'At'], ['Meteora', 'Reserve', 'Holders'], ['Trigger', 'Spend', 'Cooldown'], ['Holders', 'Round', 'Creator']];
  for (let i = 0; i < 5; i++) {
    await expect(page.locator('#name')).toHaveText(NAMES[i], { timeout: 3000 });
    await expect(page.locator('#counter')).toHaveText('0' + (i + 1));
    await expect(page.locator('#stK0')).toHaveText(labels[i][0]);
    await expect(page.locator('#stK2')).toHaveText(labels[i][2]);
    await expect(page.locator('#deployLabel')).toHaveText('Launch a coin');
    if (i < 4) await page.locator('#next').click();
  }
  await expect(page.locator('#stLat')).toHaveText('0', { timeout: 3000 });
  await page.locator('#next').click();                        // wraps by button
  await expect(page.locator('#name')).toHaveText('SNIPE', { timeout: 3000 });
});

test('wheel: changes slot, slot 01 up does nothing, slot 05 down scrolls to the live bar', async ({ page }) => {
  await page.goto('index.html?nointro');
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, -200);
  await page.waitForTimeout(400);
  await expect(page.locator('#counter')).toHaveText('01');
  expect(await page.evaluate(() => scrollY)).toBe(0);
  await page.mouse.wheel(0, 200);
  await expect(page.locator('#counter')).toHaveText('02');
  expect(await page.evaluate(() => scrollY)).toBe(0);          // hijacked, page did not move
  await page.locator('.nav-item').nth(4).click();
  await expect(page.locator('#counter')).toHaveText('05');
  await page.waitForTimeout(1200);
  await page.mouse.move(700, 450);
  await page.mouse.wheel(0, 200);
  await expect.poll(() => page.evaluate(() => Math.round(document.getElementById('live').getBoundingClientRect().top)), { timeout: 4000 }).toBeLessThan(120);
  await expect(page.locator('#counter')).toHaveText('05');      // did not wrap to 01
});

test('320 px: no horizontal overflow, screenshot', async ({ page }) => {
  const errors = watchErrors(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto('index.html?nointro');
  await page.waitForTimeout(1200);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  await page.screenshot({ path: 'test-results/decay-320.png', fullPage: true });
  expect(errors).toEqual([]);
});

test('reduced motion: page works, countdown text still renders', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = watchErrors(page);
  await page.goto('http://127.0.0.1:8737/index.html?nointro');
  await expect(page.locator('#name')).toHaveText('SNIPE');
  await expect(page.locator('#stSync')).toHaveText('90');
  expect(errors).toEqual([]);
  await ctx.close();
});

// Real keeper output from test/local-cycle.mjs, when it exists.
const LOCAL = process.env.DECAY_FIXTURE_DIR;
test('renders real keeper output (local validator cycle)', async ({ page }) => {
  test.skip(!LOCAL || !existsSync(join(LOCAL || '', 'ledger.json')), 'set DECAY_FIXTURE_DIR to a keeper data dir');
  const errors = watchErrors(page);
  const ledger = readFileSync(join(LOCAL, 'ledger.json'), 'utf8'), coins = readFileSync(join(LOCAL, 'coins.json'), 'utf8');
  await page.route('**/data/ledger.json', r => r.fulfill({ body: ledger, contentType: 'application/json' }));
  await page.route('**/data/coins.json', r => r.fulfill({ body: coins, contentType: 'application/json' }));
  await page.goto('index.html?nointro');
  const L = JSON.parse(ledger), C = JSON.parse(coins);
  await expect(page.locator('#online')).toHaveText(String(L.totals.snipersTaxed));
  await expect(page.locator('#lvNote')).toBeHidden();
  await expect(page.locator('#lvNewest')).toContainText('$' + C.coins[0].ticker);
  await expect(page.locator('#coinsBody tbody tr')).toHaveCount(C.coins.length);
  await expect(page.locator('#wallBody tbody tr')).toHaveCount(L.entries.filter(e => e.type === 'toll').length);
  await expect(page.locator('#ledgerBody tbody tr')).toHaveCount(L.entries.length);
  await page.locator('#coinsBody tbody tr').first().click();
  await expect(page.locator('#coinview')).toBeVisible();
  await expect(page.locator('#coinviewBody')).toContainText('Who paid the toll on $' + C.coins[0].ticker);
  await page.screenshot({ path: 'test-results/decay-coin.png', fullPage: false });
  await page.setViewportSize({ width: 320, height: 720 });
  await page.locator('#ledger').scrollIntoViewIfNeeded();
  await page.screenshot({ path: 'test-results/decay-ledger-320.png' });
  expect(errors.filter(e => !/Failed to load resource/.test(e))).toEqual([]);
});

test('launch libraries (pinned esm.sh builds) load in the browser', async ({ page }) => {
  test.skip(!process.env.DECAY_NET, 'needs network: set DECAY_NET=1');
  await page.goto('index.html?nointro');
  const ok = await page.evaluate(async () => {
    const L = await window.decayLoadLaunchLibs();
    const conn = new L.web3.Connection('https://api.mainnet-beta.solana.com');
    const c = new L.sdk.DynamicBondingCurveClient(conn, 'confirmed');
    return { client: !!c.creator?.createPoolWithFirstBuy, wallets: typeof L.ws.getWallets, bn: new L.BN(5).toString() };
  });
  expect(ok).toEqual({ client: true, wallets: 'function', bn: '5' });
});
