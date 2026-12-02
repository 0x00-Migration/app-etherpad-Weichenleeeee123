#!/usr/bin/env node
// Browser-control regression for the private startup page and handover.
const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdirSync, openSync, mkdtempSync, closeSync} = require('node:fs');
const {createServer} = require('node:net');
const {tmpdir} = require('node:os');
const {resolve, join} = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'etherpad-cold-'));
  const data = join(scratch, 'data');
  mkdirSync(data, {mode: 0o700});
  const portPicker = createServer().listen(0, '127.0.0.1');
  await once(portPicker, 'listening');
  const {port} = portPicker.address();
  await new Promise((done) => portPicker.close(done));
  const origin = `http://127.0.0.1:${port}`;
  const nativeControl = process.env.ETHERPAD_NATIVE_MODE_CONTROL === '1';
  const bundle = resolve(process.env.ETHERPAD_PACKAGE_DIR || '.acde', 'backend/server.js');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  let worker;
  let exited;
  try {
    const page = await browser.newPage();
    const fd = openSync(join(scratch, 'startup.log'), 'wx', 0o600);
    worker = spawn(process.env.BUN_BIN || 'bun', [bundle], {
      env: {
        ...process.env, ACDE_APP_DATA: data, PORT: String(port),
        ...(nativeControl ? {ACDE_APP_SOCKETS: join(scratch, 'mode-only')} : {}),
      },
      cwd: scratch, stdio: ['ignore', fd, fd],
    });
    exited = new Promise((done) => worker.once('close', done));
    worker.on('error', (err) => console.error('Cannot run packaged Bun worker:', err));
    closeSync(fd);
    const start = Date.now();
    let early;
    while (Date.now() - start < 4500 && !early && worker.exitCode == null) {
      try { early = await fetch(origin + '/__dopame_ready', {signal: AbortSignal.timeout(200)}); }
      catch { await new Promise((done) => setTimeout(done, 30)); }
    }
    assert.equal(early?.status, 503, 'worker must listen before Etherpad itself is ready');
    let documentRequests = 0;
    page.on('request', (request) => {
      if (request.isNavigationRequest()) documentRequests++;
    });
    const response = await page.goto(origin + '/?keep=sample#original-path',
      {waitUntil: 'domcontentloaded', timeout: 50000});
    assert.equal(response.status(), 200);
    const loading = page.locator('h1').filter({hasText: /^Starting Etherpad$/});
    let startupMs;
    if (nativeControl) {
      assert.equal(await loading.count(), 0, 'do not deliver a reload-page in native mode');
    } else {
      assert.equal(response.headers()['cache-control'], 'no-store');
      // Some headless builds give otherwise visible text a zero-height font
      // box. Check DOM attachment and computed visibility, not text geometry.
      await loading.waitFor({state: 'attached', timeout: 2000});
      startupMs = Date.now() - start;
      assert(startupMs < 5000, 'the loading page must beat the runtime navigation timeout');
      const css = await loading.evaluate((node) => {
        const style = getComputedStyle(node);
        return {display: style.display, visibility: style.visibility};
      });
      assert.notEqual(css.display, 'none');
      assert.equal(css.visibility, 'visible');
    }

    await page.locator('#padname').waitFor({timeout: 90000});
    const readyUrl = new URL(page.url());
    assert.equal(readyUrl.origin, origin);
    assert.equal(readyUrl.pathname, '/');
    assert.equal(readyUrl.searchParams.get('keep'), 'sample');
    assert.equal(readyUrl.hash, '#original-path');
    if (nativeControl) {
      assert.equal(readyUrl.searchParams.has('__etherpad_start'), false);
      assert.equal(documentRequests, 1, 'same native navigation reaches real Etherpad');
    } else {
      assert.match(readyUrl.searchParams.get('__etherpad_start') || '', /^\d+$/);
    }
    assert.equal((await page.request.get(origin + '/__dopame_ready')).status(), 204);
    const padName = page.locator('#padname');
    if (process.env.ETHERPAD_CDP_SEED_HOME === '1') {
      // An explicit fixture for headless builds where home input is a no-op.
      // This tests handler/navigation readiness, not typing in that field.
      await padName.evaluate((input) => { input.value = 'cold-start-control'; });
      console.log('HOME_NAME_FIXTURE_SEEDED: home input typing not tested.');
    } else {
      await padName.click();
      await page.keyboard.type('cold-start-control');
    }
    assert.equal(await padName.inputValue(), 'cold-start-control',
        'the browser must enter the actual name before clicking Submit');
    await Promise.all([
      page.waitForURL(origin + '/p/cold-start-control'),
      page.locator('#go2Name button[type=submit]').click(),
    ]);
    const editor = page.locator('#innerdocbody[contenteditable=true]');
    await editor.waitFor({timeout: 15000});
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('Cold handover edit');
    await editor.getByText('Cold handover edit', {exact: true}).waitFor({timeout: 10000});
    console.log(nativeControl
      ? 'NATIVE_MODE_BROWSER_CONTROL_PASS: one document navigation, real Etherpad and editor, no reload.'
      : `COLD_BROWSER_CONTROL_PASS: loading page at ${startupMs} ms, automatic handover to the actual pad and editor.`);
  } finally {
    await browser.close();
    if (worker != null && worker.exitCode == null) {
      worker.kill('SIGTERM');
      const hardStop = setTimeout(() => worker.kill('SIGKILL'), 6000);
      await exited;
      clearTimeout(hardStop);
    }
    console.log('Cold launch diagnostics: ' + scratch);
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
