// X (Twitter) headers, 1500x500. Run from the project root: node headers/make.mjs
// X lays the avatar over the bottom-left corner and can crop the top and bottom edges on narrow
// screens, so all text sits right of x=440 or above the avatar, and between y=70 and y=430.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const logo = readFileSync(here + '../decay-logo.svg', 'utf8');

function draw(variant) {
  const W = 1500, H = 500, TAU = Math.PI * 2;
  const g = document.querySelector('canvas').getContext('2d');
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const lime = (a) => `rgba(180,242,42,${a})`;
  const pale = (a) => `rgba(228,255,170,${a})`;

  const glow = (x, y, r, a) => {
    const s = g.createRadialGradient(x, y, 0, x, y, r);
    s.addColorStop(0, lime(a));
    s.addColorStop(1, lime(0));
    g.fillStyle = s;
    g.fillRect(x - r, y - r, r * 2, r * 2);
  };
  const dot = (x, y, r, fill) => {
    g.fillStyle = fill;
    g.beginPath();
    g.arc(x, y, r, 0, TAU);
    g.fill();
  };
  // darkens an area so type stays readable over the pattern
  const shade = (x, y, rx, ry, a) => {
    g.save();
    g.globalCompositeOperation = 'source-over';
    g.translate(x, y);
    g.scale(rx, ry);
    const s = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    s.addColorStop(0, `rgba(10,15,2,${a})`);
    s.addColorStop(0.55, `rgba(10,15,2,${a * 0.75})`);
    s.addColorStop(1, 'rgba(10,15,2,0)');
    g.fillStyle = s;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
  };

  g.fillStyle = '#0a0f02';
  g.fillRect(0, 0, W, H);

  if (variant === 'dust') {
    // A lattice of points that holds at its core and sheds dust to the right.
    glow(1130, 250, 640, 0.26);
    g.globalCompositeOperation = 'lighter';
    for (let x = 700; x < W + 20; x += 13) {
      for (let y = 20; y < H; y += 13) {
        const k = Math.max(0, (x - 1130) / 370);          // how far gone this column is
        const edge = Math.max(0, 1 - Math.hypot((x - 1100) / 460, (y - 250) / 235));
        if (!edge || rnd() < k * 0.55) continue;
        const px = x + k * k * rnd() * 130, py = y + k * (rnd() - 0.35) * 110;
        const a = Math.min(1, edge * 1.6), hot = rnd() > 0.975;
        if (hot) glow(px, py, 15, 0.55 * a);
        const r = (hot ? 3.4 : 2.1) * (1 - k * 0.55);
        g.fillStyle = hot ? pale(a) : lime((0.35 + rnd() * 0.6) * a);
        g.fillRect(px - r, py - r, r * 2, r * 2);
      }
    }
    shade(630, 255, 470, 210, 0.97);
    shade(1090, 250, 150, 120, 0.9);
  }

  if (variant === 'blocks') {
    
    const ox = 1180, oy = 250, cell = 34;
    glow(ox, oy, 620, 0.26);
    g.globalCompositeOperation = 'lighter';
    for (let x = ox % cell - cell; x < W + cell; x += cell) {
      for (let y = oy % cell - cell; y < H + cell; y += cell) {
        const d = Math.hypot(x - ox, y - oy), fall = Math.max(0, 1 - d / 900);
        if (!fall || rnd() > fall + 0.15) continue;         // blocks go missing further out
        const size = (cell - 6) * (0.25 + 0.75 * fall), drift = (1 - fall) * 16;
        const cx = x + (rnd() - 0.5) * drift, cy = y + (rnd() - 0.5) * drift;
        const lit = fall * Math.pow(rnd(), 2.4);
        g.fillStyle = lime(lit * 0.7);
        g.fillRect(cx - size / 2, cy - size / 2, size, size);
        g.strokeStyle = lit > 0.55 ? pale(lit) : lime(0.07 + 0.4 * fall);
        g.lineWidth = lit > 0.55 ? 1.6 : 1;
        g.strokeRect(cx - size / 2, cy - size / 2, size, size);
        if (lit > 0.5) glow(cx, cy, 24, 0.4 * lit);
      }
    }
    shade(640, 255, 500, 215, 0.97);
    shade(ox, oy, 175, 175, 0.96);
  }

  if (variant === 'wave') {
    // Stacked signal lines: one tall spike (block 0) decaying into smaller ones.
    glow(1000, 330, 700, 0.22);
    const rows = 26;
    for (let i = 0; i < rows; i++) {
      const k = i / (rows - 1), base = 70 + k * 415;
      const pts = [];
      for (let x = -10; x <= W + 10; x += 4) {
        let h = 0;
        [[850, 1, 24], [1050, 0.6, 28], [1220, 0.36, 33], [1370, 0.2, 38]].forEach(([cx, amp, sd], j) => {
          const env = Math.exp(-(((x - cx - Math.sin(i * 0.7 + j) * 16) / sd) ** 2));
          h += env * amp * 150 * Math.sin(Math.PI * Math.min(1, k * 1.15)) ** 1.5;
        });
        h *= 0.7 + rnd() * 0.42;
        h += Math.sin(x * 0.031 + i * 1.9) * 2.4 + rnd() * 2.2;
        pts.push([x, base - h]);
      }
      g.globalCompositeOperation = 'source-over';
      g.beginPath();
      pts.forEach(([x, y], n) => g[n ? 'lineTo' : 'moveTo'](x, y));
      g.lineTo(W + 10, H + 40);
      g.lineTo(-10, H + 40);
      g.fillStyle = '#0a0f02';
      g.globalAlpha = 0.9;
      g.fill();
      g.globalAlpha = 1;
      const line = g.createLinearGradient(0, 0, W, 0);
      line.addColorStop(0, lime(0.1 + 0.18 * k));
      line.addColorStop(0.55, pale(0.35 + 0.6 * k));
      line.addColorStop(1, lime(0.2 + 0.4 * k));
      g.strokeStyle = line;
      g.lineWidth = 1.2 + k * 0.7;
      g.shadowColor = lime(0.9);
      g.shadowBlur = 8;
      g.beginPath();
      pts.forEach(([x, y], n) => g[n ? 'lineTo' : 'moveTo'](x, y));
      g.stroke();
      g.shadowBlur = 0;
    }
    shade(330, 175, 560, 250, 0.98);
  }

  // film grain
  g.globalCompositeOperation = 'source-over';
  const img = g.getImageData(0, 0, W, H);
  for (let i = 0; i < img.data.length; i += 4) {
    const n = (rnd() - 0.5) * 9;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  g.putImageData(img, 0, 0);
}

const word = (size) => `<div class="word" style="font-size:${size}px">DECAY</div>`;
const layouts = {
  dust: `
    <div class="box" style="left:450px;top:132px">
      ${word(88)}
      <div class="line" style="font-size:27px;margin-top:20px">Snipers decay. Holders collect.</div>
      <div class="mono" style="margin-top:22px">90% toll · first 3 seconds · Solana</div>
    </div>
    <div class="mark" style="left:1085px;top:175px;width:150px">${logo}</div>`,
  blocks: `
    <div class="box" style="left:440px;top:136px">
      <div class="line big">The snipers<br><span>pay the holders.</span></div>
      <div class="mono" style="margin-top:28px"><b>DECAY</b> · snipers decay · holders collect</div>
    </div>
    <div class="mark" style="left:1070px;top:140px;width:220px">${logo}</div>`,
  wave: `
    <div class="box" style="left:70px;top:74px">
      <div style="display:flex;align-items:center;gap:22px">
        <div class="mark static" style="width:86px">${logo}</div>${word(68)}
      </div>
      <div class="line" style="font-size:28px;margin-top:22px">Snipers decay. Holders collect.</div>
      <div class="mono" style="margin-top:14px">The snipers pay the holders</div>
    </div>`,
};

const page = (name) => `<!doctype html><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Unbounded:wght@300;500;800&family=JetBrains+Mono:wght@500&display=block" rel="stylesheet">
<style>
  *{margin:0;padding:0;box-sizing:border-box}
  body{width:1500px;height:500px;overflow:hidden;position:relative;color:#f4ffe0}
  canvas{position:absolute;inset:0}
  .box,.mark{position:absolute}
  .mark.static{position:static}
  .mark svg{display:block;width:100%;height:auto;filter:drop-shadow(0 0 22px rgba(180,242,42,.85))}
  .word{font-family:Unbounded;font-weight:800;line-height:1;background:linear-gradient(#f8ffe9 20%,#b4f22a);-webkit-background-clip:text;color:transparent;filter:drop-shadow(0 0 24px rgba(180,242,42,.45))}
  .line{font-family:Unbounded;font-weight:300;line-height:1.25;text-shadow:0 0 18px rgba(10,15,2,.9)}
  .line.big{font-size:54px;font-weight:800;line-height:1.22;letter-spacing:-.01em}
  .line.big span{color:#b4f22a}
  .mono{font-family:'JetBrains Mono';font-weight:500;font-size:16px;letter-spacing:.22em;text-transform:uppercase;color:#c8f76a}
  .mono b{color:#f4ffe0}
</style>
<canvas width="1500" height="500"></canvas>${layouts[name]}`;

const files = { dust: 'decay-header-1-dust', blocks: 'decay-header-2-blocks', wave: 'decay-header-3-signal' };
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 1500, height: 500 } });
for (const [name, file] of Object.entries(files)) {
  await tab.setContent(page(name), { waitUntil: 'networkidle' });
  const fontsOk = await tab.evaluate(async () => {
    await document.fonts.ready;
    const loaded = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
    return loaded.some((f) => f.includes('Unbounded')) && loaded.some((f) => f.includes('JetBrains'));
  });
  if (!fontsOk) throw new Error('Google Fonts did not load; not exporting with fallback fonts');
  await tab.evaluate(draw, name);
  await tab.screenshot({ path: here + file + '.png' });
  console.log(file + '.png');
}
await browser.close();
