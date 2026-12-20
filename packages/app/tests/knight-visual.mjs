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
 await page.setViewport({width:1500,height:550,deviceScaleFactor:1});await page.goto(`${url}?mode=art`);await page.waitForSelector('.glyph-knight');
 if(dir) await page.screenshot({path:`${dir}/knight-staunton-comparison.png`});
 const path='M17 46 C20 40 27 35 28 27 L22 30 L13 30 L8 27 L10 22 L17 17 L19 7 L23 11 L28 5 L31 12 C38 11 41 14 39 17 C45 16 47 20 44 23 C50 23 51 27 47 30 C52 31 51 35 47 37 C49 40 46 43 47 46 Z';
 const check=async selector=>{
  const result=await page.$eval(`${selector} .glyph-knight path`,el=>{const b=el.getBBox();return {d:el.getAttribute('d'),x:b.x,y:b.y,width:b.width,height:b.height}});
  assert.equal(result.d,path,selector);assert.ok(result.y<=5.1&&result.y>=4&&result.x<=8.1&&result.x>=7&&result.height>=40&&result.width>=40,JSON.stringify(result));
 };
 const shot=async name=>{if(dir) await page.screenshot({path:`${dir}/${name}.png`});};
 const crop=async (selector,name)=>{if(dir) await (await page.$(selector)).screenshot({path:`${dir}/${name}.png`});};
 for (const width of [360,1280]) {
  await page.setViewport({width,height:800,deviceScaleFactor:3,isMobile:width===360,hasTouch:width===360});
  await page.goto(url);await page.waitForSelector('[data-testid="codex-card-knight"]');await new Promise(r=>setTimeout(r,250));
  const selector='[data-testid="codex-card-knight"]';await check(selector);await crop(selector,`knight-staunton-codex-${width}`);
 }
 await page.goto(`${url}?mode=builder`);await page.waitForSelector('[data-tutorial-target="piece-card-knight"]');
 await check('[data-tutorial-target="piece-card-knight"]');await crop('[data-tutorial-target="piece-card-knight"]','knight-staunton-builder');
 await page.setViewport({width:1280,height:850,deviceScaleFactor:1});await page.goto(`${url}?mode=game`);await page.waitForSelector('[data-square="b1"] .glyph-knight');
 await check('[data-square="b1"]');await shot('knight-staunton-board');
 await page.click('[data-square="d7"]');await page.click('[data-square="d8"]');await page.waitForSelector('[data-promotion="knight"] .glyph-knight');
 await check('[data-promotion="knight"]');await shot('knight-staunton-promotion');
 await page.click('[data-promotion="knight"]');await page.waitForSelector('[data-square="d8"] .glyph-knight');await check('[data-square="d8"]');
 console.log('Same classic knight path in 360/1280 codex, builder, game board, promotion picker and promoted piece.');
} finally {await browser?.close();await server.close();}
