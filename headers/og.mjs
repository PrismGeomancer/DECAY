// Share image, 1200x630. Run from the project root: node headers/og.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const logo = readFileSync(root + 'decay-logo.svg', 'utf8');

function draw() {
  const W = 1200, H = 630, g = document.querySelector('canvas').getContext('2d');
  let seed = 11;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  g.fillStyle = '#0a0f02';
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(600, 250, 0, 600, 250, 620);
  glow.addColorStop(0, 'rgba(180,242,42,.22)');
  glow.addColorStop(1, 'rgba(180,242,42,0)');
  g.fillStyle = glow;
  g.fillRect(0, 0, W, H);
  g.globalCompositeOperation = 'lighter';
  // points drifting off to the right, thickest at the edge, none behind the type
  for (let i = 0; i < 1500; i++) {
    const k = rnd(), x = 760 + k * 450 + rnd() * 40, y = 315 + (rnd() - 0.5) * (240 + k * 460);
    if (x < 1010 && y > 90 && y < 540 && rnd() > k * 0.5) continue;
    const r = 0.8 + rnd() * 3.2 * (1 - k * 0.65);
    g.fillStyle = `rgba(180,242,42,${(0.25 + rnd() * 0.7) * (1 - k * 0.5)})`;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  }
}

const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1200, height: 630 } });
await tab.setContent(`<!doctype html><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@300;800&display=block" rel="stylesheet">
<style>
  *{margin:0;padding:0}
  body{width:1200px;height:630px;overflow:hidden;position:relative;color:#f4ffe0;font-family:Unbounded}
  canvas{position:absolute;inset:0}
  .box{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center}
  svg{width:170px;height:170px;filter:drop-shadow(0 0 24px rgba(180,242,42,.7))}
  h1{font-size:132px;font-weight:800;line-height:1;margin-top:34px;background:linear-gradient(#f8ffe9 20%,#b4f22a);-webkit-background-clip:text;color:transparent}
  p{font-size:32px;font-weight:300;margin-top:24px}
</style>
<canvas width="1200" height="630"></canvas>
<div class="box">${logo}<h1>DECAY</h1><p>Snipers decay. Holders collect.</p></div>`, { waitUntil: 'networkidle' });
const fontsOk = await tab.evaluate(async () => {
  await document.fonts.ready;
  return [...document.fonts].some((f) => f.status === 'loaded' && f.family.includes('Unbounded'));
});
if (!fontsOk) throw new Error('Google Fonts did not load; not exporting with fallback fonts');
await tab.evaluate(draw);
await tab.screenshot({ path: root + 'og.png' });
await browser.close();
console.log('og.png');
