// CHROME_PATH=/path/to/chromium [SCREENSHOT_DIR=./screenshots] node packages/app/tests/tutorial-layout.mjs
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import puppeteer from 'puppeteer-core';

const executablePath=process.env.CHROME_PATH;
if(!executablePath) throw new Error('Set CHROME_PATH to a Chromium executable');
const server=await createServer({root:'packages/app',server:{host:'127.0.0.1',port:0}});
await server.listen();
let browser;
try {
  browser=await puppeteer.launch({executablePath,args:['--no-sandbox']});
  const page=await browser.newPage();
  await page.setViewport({width:360,height:800,isMobile:true,hasTouch:true});
  const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/tutorial-layout.html`;
  await page.evaluateOnNewDocument(()=>{
    const original=Element.prototype.scrollIntoView;
    window.__archerScrolls=0;
    Element.prototype.scrollIntoView=function(...args){if(this.getAttribute('data-tutorial-target')==='piece-card-archer')window.__archerScrolls++;return original.apply(this,args);};
  });
  const wait=()=>page.evaluate(()=>new Promise(r=>setTimeout(r,250)));
  await page.goto(`${url}?step=4`);await page.waitForSelector('.tutorial-css-ring');await wait();
  const status=await page.evaluate(()=>{
    const box=e=>{const r=e.getBoundingClientRect();return {top:r.top,bottom:r.bottom,left:r.left,right:r.right};};
    const archer=document.querySelector('[data-tutorial-target="piece-card-archer"]'),palette=document.querySelector('.palette');
    return {ring:archer.classList.contains('tutorial-css-ring'),card:box(archer),bar:box(document.querySelector('.bottom-bar')),text:box(document.querySelector('.tutorial-hint p')),status:box(document.querySelector('.tutorial-builder-status')),hint:box(document.querySelector('.tutorial-hint')),palette:box(palette),overflow:getComputedStyle(palette).overflowY,overlay:getComputedStyle(document.querySelector('.tutorial-overlay')).pointerEvents,backdrop:!!document.querySelector('.tutorial-dim,.tutorial-spotlight'),calls:window.__archerScrolls};
  });
  const overlap=(a,b)=>a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;
  assert.equal(status.ring,true);assert.equal(status.calls,1,'initial scrollIntoView must run once');
  assert.ok(status.card.top>=status.palette.top&&status.card.bottom<=status.bar.top,JSON.stringify(status));
  assert.equal(status.overlay,'none');assert.equal(status.backdrop,false);assert.notEqual(status.overflow,'hidden');
  assert.equal(overlap(status.text,status.status),false);assert.equal(overlap(status.hint,status.card),false);
  if(process.env.SCREENSHOT_DIR){await mkdir(process.env.SCREENSHOT_DIR,{recursive:true});await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/step5-css-before.png`});}
  const cdp=await page.createCDPSession();
  async function swipe(from,to){
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:180,y:from}]});
    for(let i=1;i<=8;i++){await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:180,y:from+(to-from)*i/8}]});await new Promise(r=>setTimeout(r,25));}
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await wait();
  }
  const before=await page.$eval('.palette',e=>e.scrollTop);
  await swipe(680,580);
  const down=await page.$eval('.palette',e=>e.scrollTop);assert.ok(down>before,`swipe down: ${before} -> ${down}`);
  assert.equal(await page.$eval('[data-tutorial-target="piece-card-archer"]',e=>e.classList.contains('tutorial-css-ring')),true);
  assert.equal(await page.$eval('.palette',e=>getComputedStyle(e).overflowY),status.overflow);
  if(process.env.SCREENSHOT_DIR)await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/step5-css-after.png`});
  await swipe(560,670);
  const up=await page.$eval('.palette',e=>e.scrollTop);assert.ok(up<down,`swipe up: ${down} -> ${up}`);
  assert.equal(await page.$eval('[data-tutorial-target="piece-card-archer"]',e=>e.classList.contains('tutorial-css-ring')),true);
  assert.equal(await page.evaluate(()=>window.__archerScrolls),1,'manual scroll must not trigger autoscroll');
  assert.equal(await page.$('.tutorial-dim,.tutorial-spotlight'),null);
  // Wrong catalog picks cannot alter the selection or illuminate A2.
  await page.$eval('[data-tutorial-target="piece-card-knight"]',e=>e.scrollIntoView({block:'center'}));await wait();
  await page.click('[data-tutorial-target="piece-card-knight"]');await wait();
  assert.equal(await page.$eval('[data-tutorial-target="piece-card-knight"]',e=>e.classList.contains('chosen')),false);
  assert.equal(await page.$('[data-square="a2"].tutorial-css-ring'),null);
  assert.match(await page.$eval('.tutorial-flash',e=>e.textContent),/Выбери лучника/);
  await page.$eval('[data-tutorial-target="piece-card-archer"]',e=>e.scrollIntoView({block:'center'}));await wait();
  await page.click('[data-tutorial-target="piece-card-archer"]');await wait();
  assert.equal(await page.$eval('[data-square="a2"]',e=>e.classList.contains('tutorial-css-ring')),true);
  await page.$eval('[data-tutorial-target="piece-card-knight"]',e=>e.scrollIntoView({block:'center'}));await wait();
  await page.click('[data-tutorial-target="piece-card-knight"]');await wait();
  assert.equal(await page.$eval('[data-tutorial-target="piece-card-archer"]',e=>e.classList.contains('chosen')),true);
  assert.equal(await page.$eval('[data-square="a2"]',e=>e.classList.contains('tutorial-css-ring')),true);
  await page.$eval('[data-square="a2"]',e=>e.scrollIntoView({block:'center'}));await wait();
  await page.click('[data-square="a2"]');
  assert.match(await page.$eval('.tutorial-flash.ok',e=>e.textContent),/Верно/);
  // Existing non-builder steps keep their coordinate spotlight.
  for(const step of [0,1,2,3,5]){await page.goto(`${url}?step=${step}`);await wait();assert.ok(await page.$('.tutorial-spotlight'),`step ${step+1} missing spotlight`);}
  await page.setViewport({width:1280,height:900,isMobile:false,hasTouch:false});
  await page.goto(`${url}?step=4`);await wait();
  assert.equal(await page.$eval('[data-tutorial-target="piece-card-archer"]',e=>e.classList.contains('tutorial-css-ring')),true);
  assert.equal(await page.$('.tutorial-spotlight,.tutorial-dim'),null);
  console.log(`360px: real touch catalog scroll ${before} -> ${down} -> ${up}; ring and selection retained; other steps and desktop OK.`);
} finally {await browser?.close();await server.close();}
