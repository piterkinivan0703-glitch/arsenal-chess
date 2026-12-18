// Run with CHROME_PATH=/path/to/chromium node packages/app/tests/tutorial-layout.mjs
import assert from 'node:assert/strict';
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
  const boxes = await page.evaluate(() => {
    const text = document.querySelector('.tutorial-hint p').getBoundingClientRect();
    const status = document.querySelector('.tutorial-builder-status').getBoundingClientRect();
    return { text: { top: text.top, bottom: text.bottom, left: text.left, right: text.right }, status: { top: status.top, bottom: status.bottom, left: status.left, right: status.right } };
  });
  assert.ok(boxes.text.bottom <= boxes.status.top || boxes.status.bottom <= boxes.text.top || boxes.text.right <= boxes.status.left || boxes.status.right <= boxes.text.left, `text/status overlap: ${JSON.stringify(boxes)}`);
  console.log('360px tutorial text/status bounding boxes:', boxes);
} finally {
  await browser?.close();
  await server.close();
}
