/** Shared Etherpad launcher for the build worker and packaged Dopame backend. */
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, relative } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { registerEtherpadBridge } from './etherpad-bun-bridge';
import { earlyListener, startListener } from './startup-listener';

export function startEtherpadApp(
    installRuntime: (candidate: string) => Promise<void>, cacheToken: string) {
  if (!/^[a-z0-9-]{1,80}$/.test(cacheToken)) throw new Error('Invalid package cache token');
  return launch(installRuntime, cacheToken);
}

async function launch(installRuntime: (candidate: string) => Promise<void>, cacheToken: string) {
  const version = '3.3.22';
  const cacheVersion = version + '-' + cacheToken;
  const dataEnv = process.env.ACDE_APP_DATA;
  if (!dataEnv || !isAbsolute(dataEnv)) throw new Error('A private absolute ACDE_APP_DATA path is required');
  if (!process.versions.bun) throw new Error('This Etherpad port requires Bun');
  const port = Number(process.env.PORT || '3000');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid backend port');

  const parent = join(dataEnv, 'cache');
  const app = join(parent, 'etherpad-' + cacheVersion);
  const marker = join(app, '.dopame-extracted');
  const runtimeSettings = join(dataEnv, 'settings.generated.json');

  process.umask(0o077);
  process.env.NODE_ENV = 'production';
  const listener = await startListener(port);
  const globals = globalThis as unknown as Record<symbol, typeof listener | undefined>;
  globals[earlyListener] = listener;
  async function boot() {
    await mkdir(parent, { recursive: true, mode: 0o700 });
    if (!existsSync(marker)) {
      const candidate = join(parent, '.etherpad-preparing-' + randomUUID());
      try {
        await installRuntime(candidate);
        const packageVersion = JSON.parse(await readFile(join(candidate, 'src/package.json'), 'utf8')).version;
        if (packageVersion !== version) throw new Error('Bundled Etherpad version does not match');
        await mkdir(join(candidate, 'var'), { recursive: true });
        await writeFile(join(candidate, 'var/installed_plugins.json'), '{"plugins":[]}\n', { flag: 'wx' });
        await writeFile(join(candidate, '.dopame-extracted'), cacheVersion + '\n', { flag: 'wx' });
        try { await rename(candidate, app); }
        catch (err) { if (!existsSync(marker)) throw err; } // Another starter may have won.
      } finally {
        await rm(candidate, { recursive: true, force: true });
      }
    }
    const db = join(dataEnv, 'pads.rusty.db');
    await writeFile(runtimeSettings, JSON.stringify({
      ip: '127.0.0.1', port, dbType: 'rustydb', dbSettings: { filename: db },
      requireAuthentication: false, requireAuthorization: false,
      trustProxy: false, minify: false, skinName: 'colibris', suppressErrorsInPadText: true,
      privacy: { updateCheck: false, pluginCatalog: false },
      updates: { tier: 'off' },
    }), { mode: 0o600 });
    process.env.ETHERPAD_DIR = app;
    process.env.ETHERPAD_PRODUCTION = 'true';
    process.env.ETHERPAD_VERSION_STRING = version;
    process.argv.push('--settings', runtimeSettings);
    process.chdir(app);
    const sidecar = JSON.parse(await readFile(join(app, 'dopame-precompiled/server.json'), 'utf8'));
    const require: NodeJS.Require = createRequire(import.meta.url);
    const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
    registerEtherpadBridge(app, (source, options) => {
      const file = relative(app, options.sourcefile);
      const result = sidecar[file];
      if (!result || typeof result.code !== 'string' ||
          result.sourceSha256 !== sha256(source) || result.outputSha256 !== sha256(result.code)) {
        throw new Error('Stale or missing precompiled Etherpad server module: ' + file);
      }
      return {code: result.code};
    });
    const server = require(join(app, 'src/node/server.ts'));
    if (typeof server.start !== 'function' || typeof server.stop !== 'function')
      throw new Error('The bundled Etherpad boot interface changed');
    const httpServer = await server.start();
    // Upstream can record a fatal startup error and return from start() after
    // installing only the early /health hook. Never advertise that as ready.
    if (!httpServer?.listening || process.exitCode) {
      throw new Error('Etherpad did not finish starting its HTTP server');
    }
    return server;
  }

  try {
    const server = await boot();
    listener.markReady();
    for (const signal of ['SIGTERM', 'SIGINT']) {
      process.once(signal, async () => {
        try { await server.stop(); }
        catch (err) { console.error('Etherpad shutdown failed:', err); process.exitCode = 1; }
        process.exit(process.exitCode ?? 0);
      });
    }
  } catch (error) {
    console.error('Etherpad startup failed:', error);
    process.exitCode = 1;
    listener.markFailed();
  } finally {
    delete globals[earlyListener];
  }
}
