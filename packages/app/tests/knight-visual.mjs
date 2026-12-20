// CHROME_PATH=/tmp/chromium SCREENSHOT_DIR=screenshots node packages/app/tests/knight-visual.mjs
import {createServer} from 'vite';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
if(!process.env.CHROME_PATH) throw new Error('Set CHROME_PATH');
const server=await createServer({root:'packages/app',server:{host:'127.0.0.1',port:0}});await server.listen();let browser;
try {
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
 const page=await browser.newPage();const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/knight-visual.html`;
 const dir=process.env.SCREENSHOT_DIR;if(dir) await mkdir(dir,{recursive:true});
 const path='M11 51 L18 45 C20 40 15 34 16 25 C17 17 22 12 30 11 L32 3 L36 9 L41 5 L42 14 L50 18 L55 24 L53 29 L46 31 L38 26 C38 32 41 38 47 43 L52 51 Z';
 const check=async selector=>{
  const result=await page.$eval(`${selector} .glyph-knight path`,el=>{const b=el.getBBox();return {d:el.getAttribute('d'),x:b.x,y:b.y,width:b.width,height:b.height}});
  assert.equal(result.d,path,selector);assert.ok(result.y<=3.1&&result.height>=47&&result.width>=42,JSON.stringify(result));
 };
 const shot=async name=>{if(dir) await page.screenshot({path:`${dir}/${name}.png`});};
 const crop=async (selector,name)=>{if(dir) await (await page.$(selector)).screenshot({path:`${dir}/${name}.png`});};
 for (const width of [360,1280]) {
  await page.setViewport({width,height:800,deviceScaleFactor:3,isMobile:width===360,hasTouch:width===360});
  await page.goto(url);await page.waitForSelector('[data-testid="codex-card-knight"]');await new Promise(r=>setTimeout(r,250));
  const selector='[data-testid="codex-card-knight"]';await check(selector);await crop(selector,`knight-codex-${width}`);
 }
 await page.goto(`${url}?mode=builder`);await page.waitForSelector('[data-tutorial-target="piece-card-knight"]');
 await check('[data-tutorial-target="piece-card-knight"]');await crop('[data-tutorial-target="piece-card-knight"]','knight-builder');
 await page.setViewport({width:1280,height:850,deviceScaleFactor:1});await page.goto(`${url}?mode=game`);await page.waitForSelector('[data-square="b1"] .glyph-knight');
 await check('[data-square="b1"]');await shot('knight-board');
 await page.click('[data-square="d7"]');await page.click('[data-square="d8"]');await page.waitForSelector('[data-promotion="knight"] .glyph-knight');
 await check('[data-promotion="knight"]');await shot('knight-promotion');
 await page.click('[data-promotion="knight"]');await page.waitForSelector('[data-square="d8"] .glyph-knight');await check('[data-square="d8"]');
 console.log('Same classic knight path in 360/1280 codex, builder, game board, promotion picker and promoted piece.');
} finally {await browser?.close();await server.close();}
