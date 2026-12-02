#!/usr/bin/env node
// Chromium control for the Acde keyboard events, including its observed empty
// UA. This exercises the packaged editor; it does not launch Dopame.
const assert = require('node:assert/strict');
const {chromium} = require(process.env.PLAYWRIGHT_MODULE || 'playwright-core');

const cases = [
  {name: 'empty-ua', ua: '', nativeNumericBold: true},
  {name: 'chromium-ua'},
  {name: 'documented-acde-ua', ua: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) acde/0.1.3'},
];

async function checkCase(browser, origin, testCase, index) {
  const context = await browser.newContext(testCase.ua == null ? {} : {userAgent: testCase.ua});
  try {
    if (testCase.ua === '') {
      // Chromium automation may treat an empty HTTP UA as "use the default".
      // Override the JS property before app code runs, where the bug occurred.
      await context.addInitScript(() => {
        Object.defineProperty(navigator, 'userAgent', {configurable: true, get: () => ''});
      });
    }
    const first = await context.newPage();
    const second = await context.newPage();
    const path = origin + '/p/browser-control' + (index ? '-' + testCase.name : '');
    const editor = (page) => page.locator('#innerdocbody[contenteditable=true]');
    const wait = {timeout: 13000};
    await first.goto(path);
    await editor(first).waitFor(wait);
    const ua = await first.evaluate(() => navigator.userAgent);
    if (testCase.ua != null) assert.equal(ua, testCase.ua, testCase.name);
    else assert.match(ua, /\b(?:Headless)?Chrome\//, testCase.name);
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
      const numeric = testCase.nativeNumericBold && key === 'b' ? 66 : 0;
      const report = await first.evaluate(({key, numeric}) => {
        const host = document.getElementById('innerdocbody');
        const selection = document.getSelection();
        // Dispatch keydown only, with no browser-native formatting fallback.
        const event = new KeyboardEvent('keydown', {
          key, code: 'Key' + key.toUpperCase(), ctrlKey: true,
          bubbles: true, cancelable: true,
        });
        if (numeric) {
          Object.defineProperties(event, {which: {value: numeric}, keyCode: {value: numeric}});
        }
        const selected = selection.toString().trim();
        const inside = host.contains(selection.anchorNode) && host.contains(selection.focusNode);
        host.dispatchEvent(event);
        return {selected, inside, prevented: event.defaultPrevented, which: event.which};
      }, {key, numeric});
      assert.equal(report.selected, text);
      assert.equal(report.inside, true);
      assert.equal(report.which, numeric, 'the keyboard control did not match its keydown fixture');
      assert.equal(report.prevented, true,
          `${testCase.name}: Ctrl+${key} was not consumed by ACE: ${JSON.stringify(report)}`);
      await editor(first).locator(markup).getByText(text, {exact: true}).waitFor(wait);
      await editor(second).locator(markup).getByText(text, {exact: true}).waitFor(wait);
      const response = await first.request.get(path + '/export/html');
      assert(response.ok());
      const styledTextIsExported = await first.evaluate(({html, tag, text}) => {
        const exported = new DOMParser().parseFromString(html, 'text/html');
        return [...exported.body.querySelectorAll(tag)].some((node) => node.textContent === text);
      }, {html: await response.text(), tag: htmlTag, text});
      assert(styledTextIsExported, `the server's ${htmlTag} export must enclose the selected text`);
    }
    console.log(`FORMAT_FIXTURE_PASS: ${testCase.name}; Ctrl+B/I/U, both DOMs and real HTML export.`);
  } finally {
    await context.close();
  }
}

(async () => {
  const origin = process.argv[2];
  assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  const browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_BIN || undefined,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    for (const [index, testCase] of cases.entries()) {
      await checkCase(browser, origin, testCase, index);
    }
    console.log('ACDE_INPUT_BROWSER_CONTROL_PASS: empty, ordinary Chromium and documented Acde UA fixtures.');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
