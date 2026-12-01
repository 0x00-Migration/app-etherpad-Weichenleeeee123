#!/usr/bin/env bun
// Native acdev two-window/formatting probe for an already-built Linux package.
// Uses only the official driver; do not run against someone else's session.
import assert from 'node:assert/strict';
import {readdir, readFile} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const pkg = resolve(process.argv[2] || '.acde');
const manifest = JSON.parse(await readFile(resolve(pkg, 'package.json'), 'utf8'));
assert(manifest.acde?.apps?.some((app) => app.id === 'etherpad' && app.multiple),
    'pass an already-built Etherpad package with multiple app windows enabled');
const driver = resolve(process.env.ACDEV_DRIVER ||
    (process.env.HOME + '/.acdev/current/lib/acdev/dist/driver/index.js'));
const {Acde} = await import(pathToFileURL(driver).href);
const archives = (await readdir(resolve(pkg, 'backend')))
    .filter((name) => /^[A-Za-z0-9._-]+\.payload$/.test(name));
assert(archives.length <= 1, 'the package must not contain multiple vendor archives');
const attached = process.env.ETHERPAD_ACDEV_SESSION;
if (attached) assert.match(attached, /^[1-9]\d*$/, 'Etherpad session must be the acdev driver PID');
const acde = attached
  ? await Acde.attach({session: Number(attached)})
  : await Acde.launch({dirs: [pkg], desktop: 'dopame', headless: true, startTimeout: 60000});
const editor = '#innerdocbody[contenteditable=true]';
const text = 'Native format probe alpha';
const secondText = 'Second native window edit';
const id = 'native-format-' + Date.now();
const js = (fn, arg) => `(${fn})(${JSON.stringify(arg)})`;
const pause = (ms) => new Promise((done) => setTimeout(done, ms));

async function waitFor(label, predicate) {
  const end = Date.now() + 15000;
  do {
    if (await predicate()) return;
    await pause(150);
  } while (Date.now() < end);
  throw new Error('Timed out waiting for ' + label);
}
async function newWindow() {
  const before = new Set((await acde.windows()).map(({id}) => id));
  await acde.open('etherpad');
  let match;
  await waitFor('a distinct Etherpad window', async () => {
    match = (await acde.windows()).find((w) => w.app === 'etherpad' && !before.has(w.id));
    return Boolean(match);
  });
  return acde.window({id: match.id});
}
async function openPad(window) {
  await window.locator('#padname').waitFor({timeout: 40000});
  await window.locator('#padname').fill(id);
  await window.locator('#go2Name button[type=submit]').click();
  await window.locator(editor).waitFor({timeout: 25000});
  assert.equal(await window.evaluate(
      'document.querySelectorAll("iframe[name=ace_outer], iframe[name=ace_inner]").length'), 0);
}
const editorContains = (window, value) => window.evaluate(js(
    (word) => document.querySelector('#innerdocbody').textContent.includes(word), value));
const boldContains = (window) => window.evaluate(js(
    (word) => Array.from(document.querySelectorAll('#innerdocbody b, #innerdocbody strong'))
        .some((node) => node.textContent.includes(word)), text));

let first;
const windows = [];
try {
  first = await newWindow();
  windows.push(first);
  await openPad(first);
  if (archives.length) {
    const statuses = await first.evaluate(js(async (name) => {
      const urls = ['/backend/' + name, '/app/etherpad/backend/' + name, '/' + name];
      return await Promise.all(urls.map(async (url) => {
        const response = await fetch(url, {headers: {Range: 'bytes=0-0'}});
        void response.body?.cancel().catch(() => {});
        return response.status;
      }));
    }, archives[0]));
    assert(statuses.every((status) => status === 404 || status === 403),
        'native shell broker served a backend archive path: ' + statuses.join(', '));
  }
  await first.locator(editor).click();
  await first.keyboard.press('Control+a');
  await first.keyboard.type(text);
  await waitFor('first native window text', () => editorContains(first, text));
  const second = await newWindow();
  windows.push(second);
  await openPad(second);
  await waitFor('same pad in second native window', () => editorContains(second, text));
  const author = await first.evaluate('window.clientVars.userId');
  assert(author, 'first window has an Etherpad author');
  assert.equal(await second.evaluate('window.clientVars.userId'), author,
      'both native windows should share one author cookie');

  await first.locator(editor).click();
  await first.keyboard.press('Control+a');
  const selection = await first.evaluate(`(() => {
    const sel = document.getSelection();
    const host = document.querySelector('#innerdocbody');
    window.__formatProbeEvents = [];
    for (const type of ['keydown', 'keypress', 'keyup']) {
      host.addEventListener(type, (e) => {
        if (e.ctrlKey || e.metaKey) window.__formatProbeEvents.push({
          type, key: e.key, code: e.code, which: e.which, keyCode: e.keyCode,
          prevented: e.defaultPrevented,
        });
      });
    }
    return {text: sel.toString().trim(), inEditor: host.contains(sel.anchorNode) && host.contains(sel.focusNode)};
  })()`);
  assert.deepEqual(selection, {text, inEditor: true});
  await first.keyboard.press('Control+b');
  await waitFor('bold markup in both real app windows', async () =>
    (await boldContains(first)) && (await boldContains(second)));
  const html = await first.evaluate(
      'fetch(location.pathname + "/export/html").then(r => { if (!r.ok) throw Error(String(r.status)); return r.text(); })');
  assert.match(html, /<strong>Native format probe alpha<\/strong>/i);
  await second.locator(editor).click();
  await second.keyboard.press('End');
  await second.keyboard.press('Enter');
  await second.keyboard.type(secondText);
  await waitFor('second native edit in first window', () => editorContains(first, secondText));
  console.log('NATIVE_FORMAT_TWO_WINDOW_PASS: one author, real Ctrl+B DOM/export state, mirrored formatting and return edit.');
} catch (error) {
  if (first) {
    try {
      console.error('Native input diagnostics:',
          await first.evaluate('({ua: navigator.userAgent, events: window.__formatProbeEvents || []})'));
    } catch (failure) { console.error('Could not read native input diagnostics:', failure); }
  }
  throw error;
} finally {
  if (attached) {
    // In an explicitly attached session close only the probe's own windows.
    for (const window of windows.reverse()) {
      try { await window.close(); } catch {}
    }
  }
  await acde.close();
}
