#!/usr/bin/env node
// Chromium control with the same cookie sharing as two Dopame windows.
// Pass a disposable loopback worker origin; set ETHERPAD_PROBE_SURFACE=flat
// to exercise the iframe-free editor instead of stock Ace frames.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const origin = process.argv[2];
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/, 'use the isolated loopback worker');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const context = await browser.newContext();
    const first = await context.newPage();
    const second = await context.newPage();
    const pad = origin + '/p/shared-cookie-' + Date.now();
    const editor = (page) => process.env.ETHERPAD_PROBE_SURFACE === 'flat'
      ? page.locator('#innerdocbody[contenteditable="true"]')
      : page.frameLocator('iframe[name="ace_outer"]')
          .frameLocator('iframe[name="ace_inner"]')
          .locator('body[contenteditable="true"]');

    // Open the second window only after the first receives its author cookie.
    // Parallel navigation with a new context could generate different cookies.
    await first.goto(pad);
    await editor(first).waitFor({timeout: 25000});
    assert((await context.cookies(origin)).some((cookie) => cookie.name === 'token' && cookie.httpOnly),
        'the first window must have an HttpOnly author cookie before opening the second');
    await second.goto(pad);
    await editor(second).waitFor({timeout: 25000});
    const author = (page) => page.evaluate(() => window.clientVars.userId);
    const firstAuthor = await author(first);
    assert(firstAuthor, 'the first window must have an Etherpad author');
    assert.equal(await author(second), firstAuthor, 'both windows must use the same Etherpad author');

    await editor(second).click();
    await second.keyboard.insertText('Second window to first');
    await editor(first).getByText(/Second window to first/).waitFor({timeout: 9000});

    await editor(first).click();
    await first.keyboard.insertText('First window to second');
    await editor(second).getByText(/First window to second/).waitFor({timeout: 9000});
    console.log('SHARED_COOKIE_BROWSER_CONTROL_PASS: same author, relative edits in both directions.');
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
