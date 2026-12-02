#!/usr/bin/env bun
// Native acdev formatting and managed collaboration probe for a built Linux package.
// Desktop is the acceptance mode; standalone is a one-window control.
// Uses only the official driver; do not run against someone else's session.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {readdir, readFile, realpath, stat} from 'node:fs/promises';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const pkg = await realpath(resolve(process.argv[2] || '.acde'));
const manifest = JSON.parse(await readFile(resolve(pkg, 'package.json'), 'utf8'));
assert(manifest.acde?.apps?.some((app) => app.id === 'etherpad' && app.multiple),
    'pass an already-built Etherpad package with multiple app windows enabled');
const driver = resolve(process.env.ACDEV_DRIVER ||
    (process.env.HOME + '/.acdev/current/lib/acdev/dist/driver/index.js'));
const {Acde} = await import(pathToFileURL(driver).href);
const archives = (await readdir(resolve(pkg, 'backend')))
    .filter((name) => /^[A-Za-z0-9._-]+\.payload$/.test(name));
assert.equal(archives.length, 1, 'the package must contain exactly one immutable vendor archive');
const [archiveName] = archives;
const archivePath = resolve(pkg, 'backend', archiveName);
const archiveSize = (await stat(archivePath)).size;
assert(archiveSize > 0, 'the vendor archive must not be empty');
const archiveHash = createHash('sha256');
for await (const chunk of createReadStream(archivePath)) archiveHash.update(chunk);
const archiveDigest = archiveHash.digest('hex');
const mode = process.env.ETHERPAD_ACDEV_MODE || 'desktop';
assert(['desktop', 'standalone'].includes(mode), 'choose desktop or standalone');
const standalone = mode === 'standalone';
const attached = process.env.ETHERPAD_ACDEV_SESSION;
if (attached) assert.match(attached, /^[1-9]\d*$/, 'Etherpad session must be the acdev driver PID');
const acde = attached
  ? await Acde.attach({session: Number(attached)})
  : await Acde.launch({
    dirs: [pkg], headless: true, startTimeout: 60000,
    ...(standalone ? {app: 'etherpad'} : {desktop: 'dopame'}),
  });
const editor = '#innerdocbody[contenteditable=true]';
const text = 'Native format probe alpha';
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
  assert.equal(await window.evaluate(
      'document.documentElement.hasAttribute("data-dopame-native-export")'), true,
      'the native worker must mark the pad for picker-based HTML/TXT exports');
}
const editorContains = (window, value) => window.evaluate(js(
    (word) => document.querySelector('#innerdocbody').textContent.includes(word), value));
const boldContains = (window) => window.evaluate(js(
    (word) => Array.from(document.querySelectorAll('#innerdocbody b, #innerdocbody strong'))
        .some((node) => node.textContent.includes(word)), text));
const chatContains = (window, value) => window.evaluate(js(
    (word) => document.querySelector('#chatbox').textContent.includes(word), value));

async function editBetween(from, to, word) {
  assert.equal(await editorContains(to, word), false, 'remote pad already has the test edit');
  await from.locator(editor).click();
  await from.keyboard.press('End');
  await from.keyboard.press('Enter');
  await from.keyboard.type(word);
  await waitFor(`post-open remote edit: ${word}`, () => editorContains(to, word));
}

async function chatBetween(from, to, message) {
  const input = from.locator('#chatinput');
  await input.click();
  await input.fill(message);
  assert.equal(await from.evaluate(js((message) => {
    const field = document.querySelector('#chatinput');
    return document.activeElement === field && field.value === message;
  }, message)), true, 'the real native chat input must be focused with the draft');
  assert.equal(await chatContains(to, message), false, 'remote chat already has the test message');
  await from.keyboard.press('Enter');
  await waitFor(`remote chat: ${message}`, () => chatContains(to, message));
}

let first;
const windows = [];
try {
  if (attached) {
    const observed = await Promise.all(acde.session.dirs.map((dir) =>
      realpath(dir).catch(() => null)));
    assert(observed.includes(pkg),
        'attach only to a dedicated session launched from this exact package directory');
  }
  first = standalone ? acde.window({app: 'etherpad'}) : await newWindow();
  if (!standalone) windows.push(first);
  await openPad(first);

  const prefixes = ['/', '/backend/', '/app/etherpad/backend/'];
  const head = (paths) => first.evaluate(js(async (paths) => {
    return await Promise.all(paths.map(async (path) => {
      const response = await fetch(path, {method: 'HEAD'});
      return {
        path, status: response.status,
        size: response.headers.get('content-length'),
        type: response.headers.get('content-type'),
      };
    }));
  }, paths));
  const privatePaths = prefixes.flatMap((prefix) =>
    ['settings.generated.json', 'pads.rusty.db'].map((name) => prefix + name));
  const privateHeads = await head(privatePaths);
  for (const {path, status} of privateHeads) {
    assert([403, 404].includes(status), `native broker exposed writable app data at ${path}: ${status}`);
  }

  // Pinned acdev may map its immutable shipped asset into the app's own
  // origin. Check metadata only; do not fetch the archive into the renderer.
  const archiveHeads = await head(prefixes.map((prefix) => prefix + archiveName));
  for (const {path, status, size, type} of archiveHeads) {
    if ([403, 404].includes(status)) continue;
    assert.equal(status, 200, `unexpected immutable vendor response at ${path}`);
    assert.equal(Number(size), archiveSize, `wrong immutable vendor length at ${path}`);
    assert.equal(type?.split(';', 1)[0].trim(), 'application/octet-stream',
        `unexpected immutable vendor MIME type at ${path}`);
  }
  console.log('NATIVE_BROKER_METADATA_PASS:', JSON.stringify({
    private: privateHeads.map(({status}) => status),
    immutable: archiveHeads.map(({status}) => status),
    archiveSize, archiveDigest,
  }));

  await first.locator(editor).click();
  await first.keyboard.press('Control+a');
  await first.keyboard.type(text);
  await waitFor('first native window text', () => editorContains(first, text));
  let second;
  if (!standalone) {
    second = await newWindow();
    windows.push(second);
    await openPad(second);
    await waitFor('same pad in second native window', () => editorContains(second, text));
    const author = await first.evaluate('window.clientVars.userId');
    assert(author, 'first window has an Etherpad author');
    assert.equal(await second.evaluate('window.clientVars.userId'), author,
        'both native windows should share one author cookie');
    const firstPath = await first.evaluate('location.pathname');
    assert(firstPath.endsWith('/' + id), 'first window must be on the new pad');
    assert.equal(await second.evaluate('location.pathname'), firstPath,
        'both native windows must be on the same pad path');
    const [a, b] = await Promise.all([first.info(), second.info()]);
    assert.notEqual(a.id, b.id, 'the app manager must expose two distinct native windows');
    console.log('NATIVE_MANAGED_WINDOWS:', JSON.stringify({
      desktop: acde.session.desktop, ids: [a.id, b.id], path: firstPath,
      packageBinding: attached ? 'attached-directory-observed' : 'launched-exact-directory',
    }));
  }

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
  await waitFor(second ? 'bold markup in both real app windows' : 'native bold markup', async () =>
    (await boldContains(first)) && (!second || await boldContains(second)));
  await waitFor('committed HTML export with semantic bold', async () => {
    const html = await first.evaluate(
        'fetch(location.pathname + "/export/html").then(r => { if (!r.ok) throw Error(String(r.status)); return r.text(); })');
    return /<strong>Native format probe alpha<\/strong>/i.test(html);
  });
  if (second) {
    // Seeing the initial text during open could be a snapshot, not a live edit.
    await editBetween(first, second, `First post-open edit ${id}`);
    await editBetween(second, first, `Second post-open edit ${id}`);
    for (const window of [first, second]) {
      await window.locator('#chaticon').click();
      await window.locator('#chatinput').waitFor({timeout: 5000});
    }
    await chatBetween(first, second, `First native chat ${id}`);
    await chatBetween(second, first, `Second native chat ${id}`);
    console.log('NATIVE_FORMAT_TWO_WINDOW_PASS: two managed windows, mirrored bold, committed HTML, post-open edits and chat in both directions.');
  } else {
    console.log('NATIVE_FORMAT_STANDALONE_PASS: native Ctrl+B DOM and committed HTML; no second window checked.');
  }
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
