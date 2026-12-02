// The 5 s intro: plays once per session, ends on its own, can be skipped, never blocks deep links or reduced motion.
import { test, expect } from '@playwright/test';

const shots = process.env.INTRO_SHOTS;

test('plays: 90% counts down, cliff to 1%, decay, gone at 5 s, hero takes over', async ({ page }) => {
  // Fake clock: the timeline is checked at exact moments, independent of machine load.
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 1000));   // time moves only when the test says so
  await page.goto('index.html');
  const intro = page.locator('#intro');
  await expect(intro).toBeVisible();
  await expect(page.locator('#introFx')).toHaveAttribute('data-shape', 'core');
  expect(await page.evaluate(() => document.documentElement.classList.contains('intro-on'))).toBe(true);

  await page.clock.runFor(1700);                                // 1.5 s into the 3 s window
  const clock = parseFloat(await page.locator('#inClock').textContent());
  expect(clock).toBeGreaterThan(1.2);
  expect(clock).toBeLessThan(1.8);
  await expect(page.locator('#inLabel')).toContainText('toll open');
  await expect(page.locator('#introFx')).toHaveAttribute('data-shape', 'toll');
  if (shots) await page.screenshot({ path: `${shots}/intro-1-countdown.png` });

  await page.clock.runFor(1600);                                // 3.3 s: past the cliff at 3.2 s
  await expect(page.locator('#inLabel')).toHaveText('toll closed');
  await expect(page.locator('#introFx')).toHaveAttribute('data-shape', 'base');
  if (shots) await page.screenshot({ path: `${shots}/intro-2-cliff.png` });

  await page.clock.runFor(800);                                 // 4.1 s: the decay (starts at 4.0 s)
  await expect(page.locator('#introFx')).toHaveAttribute('data-shape', 'decay');
  if (shots) await page.screenshot({ path: `${shots}/intro-3-decay.png` });

  await page.clock.runFor(1100);                                // 5.2 s: gone
  await expect(intro).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.classList.contains('intro-on'))).toBe(false);
  await expect(page.locator('#counter')).toHaveText('01');      // autoplay waited for the intro
  expect(errors).toEqual([]);
});

test('skip button ends it at once; it does not replay in the same session', async ({ page }) => {
  await page.goto('index.html');
  await expect(page.locator('#intro')).toBeVisible();
  await page.locator('#inSkip').click();
  await expect(page.locator('#intro')).toHaveCount(0, { timeout: 1500 });
  await page.reload();
  await expect(page.locator('#intro')).toHaveCount(0);
});

test('Escape skips', async ({ page }) => {
  await page.goto('index.html');
  await expect(page.locator('#intro')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#intro')).toHaveCount(0, { timeout: 1500 });
});

test('deep links skip the intro', async ({ page }) => {
  await page.goto('index.html#launch');
  await expect(page.locator('#intro')).toHaveCount(0);
});

test('reduced motion skips the intro', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto('http://127.0.0.1:8737/index.html');
  await expect(page.locator('#intro')).toHaveCount(0);
  await ctx.close();
});
