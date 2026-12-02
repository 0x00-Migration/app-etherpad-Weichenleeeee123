#!/usr/bin/env node
// Browser-control acceptance test for the installed files, not the Dopame shell.
const assert = require('node:assert/strict');
const {readFile} = require('node:fs/promises');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

(async () => {
  const origin = process.argv[2];
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/, 'test only an isolated loopback instance');
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const context = await browser.newContext({
      acceptDownloads: true,
      viewport: {width: 1440, height: 900},
    });
    const a = await context.newPage();
    const b = await context.newPage();
    const path = '/p/browser-control';
    const base = origin + path;
    const editor = (page) => page.locator('#innerdocbody[contenteditable=true]');
    // The toolbar's labeled wrapper is the clickable target. An empty glyph
    // button can have a zero-size bounding box in some headless Chromium builds.
    const toolbar = (page, id) => page.locator(`a[data-l10n-id="pad.toolbar.${id}.title"]`);
    const wait = {timeout: 15000};
    await a.goto(base);
    await editor(a).waitFor(wait);
    assert.equal(await a.locator('iframe[name=ace_outer], iframe[name=ace_inner]').count(), 0);
    assert((await context.cookies(origin)).some((c) => c.name === 'token' && c.httpOnly));
    await b.goto(base);
    await editor(b).waitFor(wait);
    const author = (page) => page.evaluate(() => window.clientVars.userId);
    const aId = await author(a);
    assert(aId);
    assert.equal(await author(b), aId);

    const text = 'Migration checkpoint alpha';
    await editor(a).click();
    await a.keyboard.press('Control+a');
    await a.keyboard.insertText(text);
    await editor(b).getByText(text, {exact: true}).waitFor(wait);
    await a.keyboard.press('Control+a');
    await toolbar(a, 'bold').click();
    await editor(b).locator('b').getByText(text, {exact: true}).waitFor(wait);
    await editor(b).click();
    await b.keyboard.press('End');
    await b.keyboard.press('Enter');
    const later = 'A later revision from window two';
    await b.keyboard.insertText(later);
    await editor(a).getByText(later, {exact: true}).waitFor(wait);
    await toolbar(b, 'ul').click();
    await editor(a).locator('ul li').getByText(later, {exact: true}).waitFor(wait);

    const downloadText = async (id) => {
      await toolbar(a, 'import_export').click();
      const [download] = await Promise.all([
        a.waitForEvent('download', wait),
        a.locator(id).click(),
      ]);
      const content = await readFile(await download.path(), 'utf8');
      await a.keyboard.press('Escape');
      return content;
    };
    const html = await downloadText('#exporthtmla');
    const txt = await downloadText('#exportplaina');
    for (const artifact of [html, txt]) {
      assert(artifact.includes(text));
      assert(artifact.includes(later));
    }
    assert.match(html, /<strong>Migration checkpoint alpha<\/strong>/i);
    assert.match(html, /<ul[ >]/);

    for (const page of [a, b]) await page.locator('#chaticon').click();
    const sendChat = async (from, to, message) => {
      await from.locator('#chatinput').fill(message);
      await from.locator('#chatinput').press('Enter');
      await to.locator('#chatbox').getByText(message, {exact: false}).waitFor(wait);
    };
    await sendChat(a, b, 'First window hello');
    await sendChat(b, a, 'Second window hello');

    const chatInput = a.locator('#chatinput');
    await chatInput.fill('Unsent chat draft');
    await chatInput.press('End');
    await chatInput.press('Shift+Enter');
    assert.equal(await chatInput.inputValue(), 'Unsent chat draft\n');
    assert.equal(await b.locator('#chatbox').getByText('Unsent chat draft').count(), 0);

    const keydown = (key, isComposing = false) => chatInput.evaluate((node, data) => {
      // Acde 0.1.3 can send keydown/keyup with no keypress.
      const evt = new KeyboardEvent('keydown', {
        key: data.key, code: 'Enter', isComposing: data.isComposing,
        bubbles: true, cancelable: true,
      });
      Object.defineProperties(evt, {which: {value: 13}, keyCode: {value: 13}});
      node.dispatchEvent(evt);
      return evt.defaultPrevented;
    }, {key, isComposing});
    assert.equal(await keydown('Enter', true), false, 'IME Enter must be left alone');
    assert.equal(await b.locator('#chatbox').getByText('Unsent chat draft').count(), 0);
    for (const [key, message] of [
      ['Enter', 'Modern keydown chat'],
      ['Unidentified', 'Numeric fallback chat'],
    ]) {
      await chatInput.fill(message);
      assert.equal(await keydown(key), true, `${key} keydown must send without a keypress`);
      await b.locator('#chatbox').getByText(message).waitFor(wait);
    }

    await Promise.all([
      a.waitForURL('**/timeslider', wait),
      toolbar(a, 'timeslider').click(),
    ]);
    const history = a.locator('#innerdocbody');
    await history.getByText(later, {exact: true}).waitFor(wait);
    assert.equal(await a.locator('#history-frame').count(), 0);
    // Step back to an older displayed revision, then play it forward with
    // the actual Play control rather than stepping forward manually.
    for (let i = 0; i < 12 && await history.getByText(later).count(); i++) {
      await a.locator('#leftstep').click();
      try { await history.getByText(later).waitFor({state: 'hidden', timeout: 700}); } catch {}
    }
    assert.equal(await history.getByText(later).count(), 0, 'history must show the pre-edit text');
    await history.getByText(text, {exact: true}).waitFor(wait);
    await a.locator('button#playpause_button_icon').click();
    await history.getByText(later, {exact: true}).waitFor(wait);

    await a.close();
    await b.close();
    const reopened = await context.newPage();
    await reopened.goto(base);
    await editor(reopened).locator('b').getByText(text, {exact: true}).waitFor(wait);
    await editor(reopened).locator('ul li').getByText(later, {exact: true}).waitFor(wait);
    console.log('FLAT_BROWSER_CONTROL_PASS: no editor iframe; shared-cookie edits both ways, bold, list, saved HTML/TXT downloads, bidirectional chat, revision playback, reopen.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
