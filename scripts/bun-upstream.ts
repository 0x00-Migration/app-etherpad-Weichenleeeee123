// Development launcher for the probe. It does not configure a production app.
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { registerEtherpadBridge } from '../src/backend/etherpad-bun-bridge';

const app = process.env.ETHERPAD_DIR;
const compiler = process.env.ETHERPAD_ESBUILD_MODULE;
if (!app || !compiler || process.versions.bun !== '1.4.5')
  throw new Error('Provide the pinned Etherpad app, esbuild module and Bun 1.4.5');
const require = createRequire(import.meta.url);
const { transformSync } = require(realpathSync(compiler));
registerEtherpadBridge(app, transformSync);
const server = require(join(realpathSync(app), 'src/node/server.ts'));
if (typeof server.start !== 'function' || typeof server.stop !== 'function')
  throw new Error('The pinned Etherpad boot interface changed');
await server.start();
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, async () => {
    try { await server.stop(); }
    catch (err) { console.error('Could not stop Etherpad cleanly:', err); process.exitCode = 1; }
    process.exit(process.exitCode ?? 0);
  });
}
