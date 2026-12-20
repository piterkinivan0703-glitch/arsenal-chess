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
  await page.setViewport({ width: 360, height: 800, isMobile: true, hasTouch: true });
  const url = `http://127.0.0.1:${server.httpServer.address().port}/tests/tutorial-layout.html`;
  // Exercise event-driven updates, not the periodic 400ms fallback.
  await page.evaluateOnNewDocument(() => {
    const original = window.setInterval.bind(window);
    window.setInterval = (handler, timeout, ...args) => timeout === 400 ? 0 : original(handler, timeout, ...args);
  });
  const settle = () => page.evaluate(() => new Promise(r => setTimeout(r, 250)));
  const rect = e => { const r=e.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}; };
  const intersects = (a,b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  await page.goto(`${url}?step=4`); await page.waitForSelector('.tutorial-hint .tutorial-builder-status'); await settle();
  const boxes = await page.evaluate(() => {
    const rect = selector => { const r = document.querySelector(selector).getBoundingClientRect(); return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}; };
    return {text:rect('.tutorial-hint p'), status:rect('.tutorial-builder-status'), hint:rect('.tutorial-hint'), board:rect('.board')};
  });
  assert.ok(!intersects(boxes.text,boxes.status), `text/status overlap: ${JSON.stringify(boxes)}`);
  assert.ok(!intersects(boxes.hint,boxes.board), `hint/board overlap: ${JSON.stringify(boxes)}`);
  async function geometry() {
    return page.evaluate(() => {
      const rect = e => { const r=e.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}; };
      const target=document.querySelector('[data-tutorial-target="piece-card-archer"]');
      const spot=document.querySelector('.tutorial-spotlight');
      return {target:rect(target),spot:spot?rect(spot):null,id:spot?.getAttribute('data-tutorial-spotlight'),bar:rect(document.querySelector('.bottom-bar'))};
    });
  }
  function check(g) {
    assert.equal(g.id,'piece-card-archer',JSON.stringify(g));
    assert.ok(Math.abs((g.spot.top+g.spot.bottom)/2-(g.target.top+g.target.bottom)/2)<2,JSON.stringify(g));
    assert.ok(Math.abs((g.spot.left+g.spot.right)/2-(g.target.left+g.target.right)/2)<2,JSON.stringify(g));
  }
  check(await geometry()); // initial autoscroll reaches the real card inside the palette
  const initial = await page.evaluate(() => ({ y: scrollY, palette: document.querySelector('.palette').scrollTop }));
  // Move the card completely out of the nested scroller, then restore it.
  await page.$eval('.palette', e => { e.scrollTop = e.scrollHeight; }); await settle();
  assert.equal((await geometry()).spot, null, 'offscreen catalog target must hide');
  await page.$eval('.palette', (e, y) => { e.scrollTop = y; }, initial.palette); await settle();
  check(await geometry());
  if (process.env.SCREENSHOT_DIR) {
    await mkdir(process.env.SCREENSHOT_DIR,{recursive:true});
    await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/step5-after-return.png`});
  }
  // Page scroll must also hide and restore the same target without sticky state.
  await page.evaluate(() => window.scrollTo(0, 0)); await settle();
  assert.equal((await geometry()).spot, null, 'offscreen page target must hide');
  await page.evaluate(y => window.scrollTo(0, y), initial.y); await settle();
  check(await geometry());
  // Bring catalog rows through the top of the screen; the explanation must
  // remain in document flow and never cover any catalog card.
  await page.evaluate(() => { const r=document.querySelector('.palette').getBoundingClientRect(); window.scrollBy(0,r.top-100); }); await settle();
  const layout = await page.evaluate(() => {
    const box = e => { const r=e.getBoundingClientRect(); return {top:r.top,bottom:r.bottom,left:r.left,right:r.right}; };
    return { hint:box(document.querySelector('.tutorial-hint')), position:getComputedStyle(document.querySelector('.tutorial-hint')).position, cards:[...document.querySelectorAll('.palette .unit-card')].map(box) };
  });
  for (const card of layout.cards) assert.ok(!intersects(layout.hint,card), `hint covers catalog: ${JSON.stringify({hint:layout.hint,card})}`);
  assert.equal(layout.position,'relative');
  if (process.env.SCREENSHOT_DIR) await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/step5-after-no-overlap.png`});
  await page.evaluate(y => window.scrollTo(0, y), initial.y); await settle(); check(await geometry());
  assert.deepEqual(await page.evaluate(() => ['.tutorial-overlay','.tutorial-spotlight'].map(s=>getComputedStyle(document.querySelector(s)).pointerEvents)),['none','none']);
  // Bring 5% of the target under the sticky bar: a minor edge touch must not hide it.
  await page.evaluate(() => { const t=document.querySelector('[data-tutorial-target="piece-card-archer"]').getBoundingClientRect(); const b=document.querySelector('.bottom-bar').getBoundingClientRect(); window.scrollBy(0,t.top-(b.top-t.height*0.95)); });
  await settle(); check(await geometry());
  // 50% overlap: hide the spotlight rather than drawing it over the button.
  await page.evaluate(() => { const t=document.querySelector('[data-tutorial-target="piece-card-archer"]').getBoundingClientRect(); const b=document.querySelector('.bottom-bar').getBoundingClientRect(); window.scrollBy(0,t.top-(b.top-t.height*0.5)); });
  await settle(); const hidden=await geometry();
  const overlap=Math.max(0,hidden.target.bottom-hidden.bar.top)/(hidden.target.bottom-hidden.target.top);
  assert.ok(overlap > 0.3,JSON.stringify(hidden)); assert.equal(hidden.spot,null,JSON.stringify(hidden));
  // Return to the card and send genuine touch input through the overlay.
  await page.$eval('[data-tutorial-target="piece-card-archer"]',e=>e.scrollIntoView({block:'center'})); await settle(); check(await geometry());
  const touch=await page.$eval('.palette',e=>{const r=e.getBoundingClientRect(); const x=r.left+r.width/2,y=r.top+r.height/2; const hit=document.elementFromPoint(x,y); return {x,y,before:e.scrollTop,hit:hit?.closest('.palette')===e};});
  assert.equal(touch.hit,true,'overlay intercepts the catalog hit-test');
  const cdp=await page.createCDPSession();
  await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:touch.x,y:touch.y}]});
  for(let i=1;i<=6;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:touch.x,y:touch.y-i*20}]}); await new Promise(r=>setTimeout(r,20));}
  await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]}); await settle();
  assert.ok(await page.$eval('.palette',e=>e.scrollTop)>touch.before,'touch swipe did not scroll catalog');
  // Outside the viewport the dim layer must not capture touch either.
  await page.evaluate(()=>window.scrollTo(0,0)); await settle();
  assert.equal(await page.$('.tutorial-spotlight'),null);
  assert.equal(await page.$eval('.tutorial-dim',e=>getComputedStyle(e).pointerEvents),'none');
  assert.equal(await page.evaluate(()=>document.elementFromPoint(180,400)?.closest('.tutorial-overlay')!==null),false);
  // After choosing the archer, the target is A2 and it must return after page scroll too.
  await page.$eval('[data-tutorial-target="piece-card-archer"]',e=>e.scrollIntoView({block:'center'})); await settle();
  await page.click('[data-tutorial-target="piece-card-archer"]'); await settle();
  assert.equal(await page.$eval('.tutorial-spotlight',e=>e.getAttribute('data-tutorial-spotlight')),'square-a2');
  const boardY=await page.evaluate(()=>scrollY);
  await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight)); await settle();
  assert.equal(await page.$('.tutorial-spotlight'),null);
  await page.evaluate(y=>window.scrollTo(0,y),boardY); await settle();
  assert.equal(await page.$eval('.tutorial-spotlight',e=>e.getAttribute('data-tutorial-spotlight')),'square-a2');
  // Other starting steps still illuminate their own visible targets at 360px.
  for (const step of [0,1,2,3,5]) {
    await page.goto(`${url}?step=${step}`); await settle();
    assert.ok(await page.$('.tutorial-spotlight'),`step ${step+1}: missing spotlight`);
  }
  console.log('360px: scroll-away/return for catalog and A2, no hint overlap, touch and other steps passed.');
} finally {
  await browser?.close();
  await server.close();
}
