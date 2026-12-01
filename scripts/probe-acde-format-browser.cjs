#!/usr/bin/env node
// Chromium control for the acdev 0.1.3 user-agent / keyboard-event contract.
// This exercises the packaged editor; it does not launch Dopame.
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
  try {
    const context = await browser.newContext({
      userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) acde/0.1.3',
    });
    const first = await context.newPage();
    const second = await context.newPage();
    const path = origin + '/p/browser-control';
    const editor = (page) => page.locator('#innerdocbody[contenteditable=true]');
    const wait = {timeout: 13000};
    await first.goto(path);
    await editor(first).waitFor(wait);
    await second.goto(path);
    await editor(second).waitFor(wait);
    const author = await first.evaluate(() => window.clientVars.userId);
    assert(author);
    assert.equal(await second.evaluate(() => window.clientVars.userId), author);
    const text = 'Migration checkpoint alpha';
    await editor(first).click();
    await first.keyboard.press('Control+a');
    await first.keyboard.insertText(text);
    await editor(second).getByText(text, {exact: true}).waitFor(wait);

    for (const [key, markup, htmlTag] of [
      ['b', 'b', 'strong'], ['i', 'i', 'em'], ['u', 'u', 'u'],
    ]) {
      await first.keyboard.press('Control+a');
      const report = await first.evaluate((key) => {
        const host = document.getElementById('innerdocbody');
        const selection = document.getSelection();
        // Modern KeyboardEvent fields, without the browser's own trusted
        // formatting action: ACE must handle this on keydown itself.
        const event = new KeyboardEvent('keydown', {
          key, code: 'Key' + key.toUpperCase(), ctrlKey: true,
          bubbles: true, cancelable: true,
        });
        const selected = selection.toString().trim();
        const inside = host.contains(selection.anchorNode) && host.contains(selection.focusNode);
        host.dispatchEvent(event);
        return {selected, inside, prevented: event.defaultPrevented, which: event.which};
      }, key);
      assert.equal(report.selected, text);
      assert.equal(report.inside, true);
      assert.equal(report.which, 0, 'the control must exercise modern event fields only');
      assert.equal(report.prevented, true, `Ctrl+${key} never reached upstream ACE: ${JSON.stringify(report)}`);
      await editor(first).locator(markup).getByText(text, {exact: true}).waitFor(wait);
      await editor(second).locator(markup).getByText(text, {exact: true}).waitFor(wait);
      const response = await first.request.get(path + '/export/html');
      assert(response.ok());
      const styledTextIsExported = await first.evaluate(({html, tag, text}) => {
        const exported = new DOMParser().parseFromString(html, 'text/html');
        return [...exported.body.querySelectorAll(tag)].some((node) => node.textContent === text);
      }, {html: await response.text(), tag: htmlTag, text});
      assert(styledTextIsExported, `the server's ${htmlTag} export element must enclose the selected text`);
    }
    console.log('ACDE_INPUT_BROWSER_CONTROL_PASS: modern Ctrl+B/I/U consumed by ACE; DOM, remote changes and real HTML export agree.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
