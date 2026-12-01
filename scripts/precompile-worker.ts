/** Launch the pinned vendor tree for build-time CSS/JS bootstrap emission. */
import { cp } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { startEtherpadApp } from '../src/backend/etherpad-app';
const vendor = process.argv[2];
if (!vendor || !isAbsolute(vendor) || !process.env.DOPAME_BUILD_BUNDLES) {
  throw new Error('The build worker requires a private bundle output and an absolute vendor directory');
}
await startEtherpadApp((candidate) => cp(vendor, candidate, {recursive: true, verbatimSymlinks: true}),
    'bundle-build-worker');
