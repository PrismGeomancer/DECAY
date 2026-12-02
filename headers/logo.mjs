// Logo PNGs. Run from the project root: node headers/logo.mjs
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
const logo = readFileSync(here + '../decay-logo.svg', 'utf8');
const browser = await chromium.launch();
const tab = await browser.newPage({ viewport: { width: 2048, height: 2048 } });

// size of the mark as a share of the canvas; the avatar leaves room for X's circle crop
for (const [file, size, bg] of [
  ['decay-logo.png', 90, 'transparent'],
  ['decay-avatar.png', 68, 'radial-gradient(circle,#26380a 0%,#0a0f02 70%)'],
]) {
  await tab.setContent(`<style>
    body{margin:0;width:2048px;height:2048px;display:grid;place-items:center;background:${bg}}
    svg{width:${size}vw;height:${size}vw}
  </style>${logo}`);
  await tab.screenshot({ path: here + file, omitBackground: true });
  console.log(file);
}
await browser.close();
