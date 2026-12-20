// CHROME_PATH=/tmp/chromium [SCREENSHOT_DIR=screenshots] node packages/app/tests/pieces-visual.mjs
import {createServer} from 'vite';
import puppeteer from 'puppeteer-core';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
if(!process.env.CHROME_PATH) throw new Error('Set CHROME_PATH');
const server=await createServer({root:'packages/app',server:{host:'127.0.0.1',port:0}});await server.listen();
let browser;
try {
 browser=await puppeteer.launch({executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
 const page=await browser.newPage();
 const url=`http://127.0.0.1:${server.httpServer.address().port}/tests/pieces-visual.html`;
 if(process.env.SCREENSHOT_DIR) await mkdir(process.env.SCREENSHOT_DIR,{recursive:true});
 const screenshot=async name=>{if(process.env.SCREENSHOT_DIR) await page.screenshot({path:`${process.env.SCREENSHOT_DIR}/${name}.png`,fullPage:true});};
 await page.setViewport({width:1500,height:1450,deviceScaleFactor:1});
 await page.goto(url);await page.waitForSelector('[data-testid="codex-card-queen"]');await new Promise(r=>setTimeout(r,300));
 assert.equal(await page.$$eval('.codex-card',el=>el.length),14);
 const clips=await page.evaluate(()=>['archer','striker'].map(id=>{
   const card=document.querySelector(`[data-testid="codex-card-${id}"]`), glyph=card.querySelector('.glyph'),svg=glyph.querySelector('svg'),shape=svg.querySelector('.glyph-silhouette'),bb=shape.getBBox(),m=shape.getScreenCTM(),rect=card.getBoundingClientRect();
   const tl=new DOMPoint(bb.x,bb.y).matrixTransform(m),br=new DOMPoint(bb.x+bb.width,bb.y+bb.height).matrixTransform(m);
   return {id,overflow:getComputedStyle(card).overflow,glyphOverflow:getComputedStyle(glyph).overflow,svgOverflow:getComputedStyle(svg).overflow,padding:getComputedStyle(glyph).padding,contained:tl.x>rect.left&&br.x<rect.right&&tl.y>rect.top&&br.y<rect.bottom,bb:{x:bb.x,y:bb.y,width:bb.width,height:bb.height}};
 }));
 for(const c of clips){assert.equal(c.overflow,'visible',JSON.stringify(c));assert.equal(c.glyphOverflow,'visible');assert.equal(c.svgOverflow,'visible');assert.equal(c.padding,'3px');assert.equal(c.contained,true);}
 await screenshot('piece-codex-desktop');
 // Расширяем только тестовый просмотр, чтобы вся прокручиваемая сетка вошла в один снимок.
 await page.addStyleTag({content:'.codex-panel { max-height: 1250px !important; }'});
 await screenshot('piece-codex-all-14');
 await page.evaluate(()=>document.querySelector('style:last-of-type')?.remove());
 await page.$eval('.codex-grid',e=>{e.scrollTop=e.scrollHeight}); await screenshot('piece-codex-desktop-bottom');
 await page.goto(`${url}?lang=en`);await page.waitForSelector('[data-testid="codex-card-pawn"]');
 assert.match(await page.$eval('[data-testid="codex-card-pawn"] .codex-card-epithet',e=>e.textContent),/Moves forward, captures diagonally/);
 await page.setViewport({width:360,height:800,isMobile:true,hasTouch:true});await page.goto(url);await page.waitForSelector('.codex-card');await new Promise(r=>setTimeout(r,300));
 assert.equal(await page.$$eval('.codex-card',el=>el.length),14);
 const mobile=await page.evaluate(()=>({columns:getComputedStyle(document.querySelector('.codex-grid')).gridTemplateColumns.split(' ').length,overflow:getComputedStyle(document.querySelector('.codex-card')).overflow,body:document.documentElement.scrollWidth}));
 assert.equal(mobile.columns,2);assert.equal(mobile.overflow,'visible');assert.equal(mobile.body,360);
 await screenshot('piece-codex-mobile');
 await page.$eval('.codex-grid',e=>{e.scrollTop=e.scrollHeight}); await screenshot('piece-codex-mobile-bottom');
 await page.goto(`${url}?mode=builder`);await page.waitForSelector('[data-tutorial-target="piece-card-archer"]');
 for(const id of ['striker','archer']) {
   const result=await page.$eval(`[data-tutorial-target="piece-card-${id}"] .glyph`,e=>{const svg=e.querySelector('svg');return {o:getComputedStyle(e).overflow,p:getComputedStyle(e).padding,so:getComputedStyle(svg).overflow};});
   assert.deepEqual(result,{o:'visible',p:'3px',so:'visible'});
 }
 await page.setViewport({width:1800,height:700});await page.goto(`${url}?mode=art`);await page.waitForSelector('.glyph-knight');
 const boxes=await page.evaluate(()=>Object.fromEntries(['rook','bishop','queen','commander','knight'].map(id=>{const b=document.querySelector(`.glyph-${id} path`).getBBox();return [id,{x:b.x,y:b.y,width:b.width,height:b.height}]})));
 for(const id of ['rook','bishop','queen'])assert.ok(boxes[id].width>=38,`${id}: ${JSON.stringify(boxes[id])}`);
 assert.ok(boxes.knight.y<=3.1&&boxes.knight.height>=47,JSON.stringify(boxes.knight));
 assert.ok(boxes.commander.width>=38);
 await screenshot('piece-classic-detail');
 console.log('14 cards desktop/mobile; archer and striker containment; classic bounds:',JSON.stringify(boxes));
}finally{await browser?.close();await server.close();}
