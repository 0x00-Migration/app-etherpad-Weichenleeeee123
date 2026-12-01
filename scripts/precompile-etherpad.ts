/** Build-only generation for the pinned Etherpad package. No runtime compiler. */
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, readdir, writeFile, copyFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { needsCommonJsBridge } from '../src/backend/etherpad-bun-bridge';

const [vendorArg, workArg] = process.argv.slice(2);
if (!vendorArg || !workArg) throw new Error('Pass the vendor source directory and a private build directory');
const root = resolve(vendorArg);
const work = resolve(workArg);
const precompiled = join(root, 'dopame-precompiled');
const virtual = join(root, 'node_modules/.pnpm');
const compiler = (await readdir(virtual)).filter(s => s.startsWith('esbuild@')).sort()[0];
if (!compiler) throw new Error('The verified release is missing its build-time compiler');
const require = createRequire(import.meta.url);
const { transformSync } = require(join(virtual, compiler, 'node_modules/esbuild/lib/main.js'));
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const modules: Record<string, {code: string; sourceSha256: string; outputSha256: string}> = {};

async function compile(directory: string) {
  const entries = await readdir(directory, {withFileTypes: true});
  for (const entry of entries.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
    const full = join(directory, entry.name);
    if (entry.isDirectory() && entry.name !== 'node_modules') await compile(full);
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    const source = await readFile(full, 'utf8');
    if (!needsCommonJsBridge(source)) continue;
    const file = relative(root, full);
    const {code} = transformSync(source, {loader: 'ts', format: 'cjs', target: 'node24', sourcefile: file});
    modules[file] = {code, sourceSha256: sha256(source), outputSha256: sha256(code)};
  }
}

await mkdir(precompiled, {mode: 0o755});
await chmod(precompiled, 0o755);
await compile(join(root, 'src'));
if (!modules['src/node/server.ts']) throw new Error('No precompiled Etherpad server entry');
const serverSidecar = join(precompiled, 'server.json');
await writeFile(serverSidecar, JSON.stringify(modules), {flag: 'wx'});
await chmod(serverSidecar, 0o644);
const browserOut = join(work, 'browser');
const home = join(work, 'home');
await mkdir(browserOut, {mode: 0o700});
await mkdir(home, {mode: 0o700});
const socket = Bun.serve({port: 0, hostname: '127.0.0.1', fetch: () => new Response('')});
const port = socket.port;
await socket.stop(true);

// This isolated build worker renders the same EEJS bootstraps as the real
// package. Its pad data and the reserved build flag never ship in the app.
const launcher = fileURLToPath(new URL('./precompile-worker.ts', import.meta.url));
const worker = Bun.spawn([process.execPath, launcher, root], {
  cwd: work,
  env: {
    PATH: process.env.PATH || '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8',
    PORT: String(port), ACDE_APP_DATA: join(work, 'data'), DOPAME_BUILD_BUNDLES: browserOut,
  },
  stdout: 'inherit', stderr: 'inherit',
});
try {
  const origin = 'http://127.0.0.1:' + port;
  const end = Date.now() + 120000;
  let ready = false;
  while (Date.now() < end && worker.exitCode == null) {
    const response = await fetch(origin + '/__dopame_ready', {signal: AbortSignal.timeout(2000)})
        .catch(() => null);
    if (response?.status === 500) throw new Error('The isolated browser bundle build failed');
    if (response?.status === 204) {
      ready = true;
      break;
    }
    await Bun.sleep(250);
  }
  if (!ready) throw new Error('The isolated browser bundle worker did not finish');
  for (const name of ['index', 'pad', 'history']) {
    for (const extension of ['js', 'json']) {
      const file = name + '.' + extension;
      const destination = join(precompiled, file);
      await copyFile(join(browserOut, file), destination);
      await chmod(destination, 0o644);
    }
  }
} finally {
  if (worker.exitCode == null) worker.kill('SIGTERM');
  const timer = setTimeout(() => {
    if (worker.exitCode == null) worker.kill('SIGKILL');
  }, 6000);
  try { await worker.exited; } finally { clearTimeout(timer); }
}

// The wrapper packages remain so third-party module resolution is intact.
// Disable every shipped esbuild helper, including the Linux x64 executable.
let disabled = 0;
async function disableCompiler(directory: string) {
  for (const entry of await readdir(directory, {withFileTypes: true})) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) await disableCompiler(full);
    if (entry.isFile() && entry.name === 'esbuild') {
      await chmod(full, 0o644);
      disabled++;
    }
  }
}
await disableCompiler(root);
if (!disabled) throw new Error('Could not verify that shipped compiler helpers are disabled');
console.log(`Precompiled ${Object.keys(modules).length} mixed server modules and 3 browser bundles; disabled ${disabled} compiler helpers.`);
