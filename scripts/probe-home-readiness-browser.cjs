#!/usr/bin/env node
// Chromium loopback control, not a native run. Pause the home bootstrap to
// prove the server-rendered controls cannot act before the handlers bind.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const origin = process.argv[2];
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  let allowBootstrap;
  let closing = false;
  try {
    const context = await browser.newContext({viewport: {width: 1440, height: 900}});
    const page = await context.newPage();
    const blocked = new Promise((done) => { allowBootstrap = done; });
    const bootstrap = /\/indexBootstrap-[A-Za-z0-9]+\.min\.js(?:\?.*)?$/;
    await page.route(bootstrap, async (route) => {
      await blocked;
      try { await route.continue(); } catch (err) { if (!closing) throw err; }
    });
    await Promise.all([
      page.waitForRequest(bootstrap, {timeout: 12000}),
      page.goto(origin + '/', {waitUntil: 'commit'}),
    ]);
    const submit = page.locator('#go2Name button[type=submit]');
    const random = page.locator('#button');
    await Promise.all([submit.waitFor({state: 'attached'}), random.waitFor({state: 'attached'})]);
    assert(await submit.isDisabled(), 'named Submit must start disabled before bootstrap');
    assert(await random.isDisabled(), 'random Generate must start disabled before bootstrap');

    allowBootstrap();
    await page.waitForFunction(() =>
      !document.querySelector('#go2Name button[type=submit]').disabled &&
      !document.querySelector('#button').disabled);
    const name = page.locator('#padname');
    if (process.env.ETHERPAD_CDP_SEED_HOME === '1') {
      // An explicit fixture for headless builds where home input is a no-op.
      // This tests handler/navigation readiness, not typing in that field.
      await name.evaluate((input) => { input.value = 'browser-control'; });
      console.log('HOME_NAME_FIXTURE_SEEDED: home input typing not tested.');
    } else {
      await name.click();
      await page.keyboard.type('browser-control');
    }
    assert.equal(await name.inputValue(), 'browser-control');
    await Promise.all([page.waitForURL(origin + '/p/browser-control'), submit.click()]);
    const editor = page.locator('#innerdocbody[contenteditable=true]');
    await editor.waitFor({timeout: 15000});
    await editor.click();
    await page.keyboard.press('Control+a');
    await page.keyboard.insertText('Migration checkpoint alpha');
    await editor.getByText('Migration checkpoint alpha', {exact: true}).waitFor();
    await page.waitForFunction(() => window.pad?.collabClient?.getCurrentRevisionNumber() > 0);

    const second = await context.newPage();
    await second.goto(origin + '/');
    await Promise.all([
      second.waitForURL((url) => url.origin === origin &&
        /^\/p\/[^/]+$/.test(url.pathname) && url.pathname !== '/p/browser-control'),
      second.locator('#button').click(),
    ]);
    await second.locator('#innerdocbody[contenteditable=true]').waitFor({timeout: 15000});
    console.log('HOME_READINESS_BROWSER_GATE_PASS: both actions disabled before script, then open named and random pads.');
  } finally {
    closing = true;
    allowBootstrap?.();
    await browser.close();
  }
})().catch((err) => { console.error(err); process.exitCode = 1; });
