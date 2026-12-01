/** Dopame's private vendored release is emitted by Bun's file loader. */
import { createHash } from 'node:crypto';
import runtimePath from './.release-runtime/etherpad.payload' with {type: 'file'};
import expectedDigest from './.release-runtime/digest';
import { startEtherpadApp } from './src/backend/etherpad-app';

const runtimeUrl = new URL(runtimePath, import.meta.url);
await startEtherpadApp(async (candidate) => {
  const bytes = await Bun.file(runtimeUrl).bytes();
  if (createHash('sha256').update(bytes).digest('hex') !== expectedDigest) {
    throw new Error('The private Etherpad runtime archive did not match its SHA-256');
  }
  await new Bun.Archive(bytes).extract(candidate);
}, 'dopame-' + expectedDigest.slice(0, 20));
