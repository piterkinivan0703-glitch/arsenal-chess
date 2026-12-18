// CHROME_PATH=/path/to/chromium [SCREENSHOT_DIR=./screenshots] node packages/app/tests/tutorial-layout.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';

const executablePath = process.env.CHROME_PATH;
if (!executablePath) throw new Error('Set CHROME_PATH to a Chromium executable');
const server = await createServer({ root: 'packages/app', server: { host: '127.0.0.1', port: 0 } });
await server.listen();
let browser;
try {
  browser = await puppeteer.launch({ executablePath, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 360, height: 800 });
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/tests/tutorial-layout.html`);
  await page.waitForSelector('.tutorial-hint .tutorial-builder-status');
  await page.evaluate(() => new Promise(r => setTimeout(r, 500)));
  const boxes = await page.evaluate(() => {
    const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}; };
    return {text:rect('.tutorial-hint p'), status:rect('.tutorial-builder-status'), hint:rect('.tutorial-hint'), board:rect('.board')};
  });
  const intersects = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  assert.ok(!intersects(boxes.text,boxes.status), `text/status overlap: ${JSON.stringify(boxes)}`);
  assert.ok(!intersects(boxes.hint,boxes.board), `hint/board overlap: ${JSON.stringify(boxes)}`);
  if (process.env.SCREENSHOT_DIR) {
    await mkdir(process.env.SCREENSHOT_DIR,{recursive:true});
    await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/tutorial-360-explanation.png`});
  }
  await page.$eval('[data-tutorial-target="piece-card-archer"]', e => e.scrollIntoView({block:'center'}));
  const settle = () => page.evaluate(() => new Promise(r => setTimeout(r, 150)));
  await settle();
  async function geometry() {
    return page.evaluate(() => {
      const rect = e => { const r=e.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}; };
      const target=document.querySelector('[data-tutorial-target="piece-card-archer"]');
      const spot=document.querySelector('.tutorial-spotlight');
      const obstacles=[...document.querySelectorAll('.tutorial-skip,.tutorial-progress,.bottom-bar')].map(rect);
      return {target:rect(target),spot:spot?rect(spot):null,id:spot?.getAttribute('data-tutorial-spotlight'),obstacles,marks:[...document.querySelectorAll('.tutorial-mark')].map(rect)};
    });
  }
  const check = (g) => {
    assert.equal(g.id,'piece-card-archer');
    assert.ok(Math.abs((g.spot.top+g.spot.bottom)/2-(g.target.top+g.target.bottom)/2)<2, JSON.stringify(g));
    assert.ok(Math.abs((g.spot.left+g.spot.right)/2-(g.target.left+g.target.right)/2)<2, JSON.stringify(g));
    for(const b of [g.spot,...g.marks]) for(const obstacle of g.obstacles) assert.ok(!intersects(b,obstacle),JSON.stringify(g));
  };
  check(await geometry());
  if (process.env.SCREENSHOT_DIR) await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/tutorial-360-target.png`});
  await page.evaluate(() => window.scrollBy(0,-70)); await settle(); check(await geometry());
  await page.$eval('.palette', e => { e.scrollTop += 20; }); await settle(); check(await geometry());
  await page.evaluate(() => window.scrollTo(0,0)); await settle();
  assert.equal(await page.$('.tutorial-spotlight'),null,'offscreen target must not have a spotlight');
  assert.equal(await page.$('.tutorial-hand'),null,'offscreen target must not have a floating hand');
  console.log('360px: text/status/board do not overlap; viewport and nested scroll track the target; offscreen target hidden.');
} finally {
  await browser?.close();
  await server.close();
}
