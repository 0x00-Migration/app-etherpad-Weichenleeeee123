/**
 * Adapt the pinned upstream mixed TypeScript/CommonJS modules to Bun.
 * The stock Node tsx hook cannot be used by Bun. Unmixed TypeScript keeps its
 * original loader. This adapter is for Etherpad's installed source tree only.
 */
import { realpathSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';

type Transform = (code: string, settings: {
  loader: 'ts'; format: 'cjs'; target: 'node24'; sourcefile: string;
}) => { code: string };

const mixedAssignment = /^\s*(?:exports\.[\w$]+|module\.exports)\s*=(?!=)/m;
export const needsCommonJsBridge = (source: string) => mixedAssignment.test(source);
const assignedNames = /\b(?:module\.)?exports\.([\w$]+)\s*=/g;

export function registerEtherpadBridge(root: string, transform: Transform) {
  const sourceRoot = join(realpathSync(root), 'src') + sep;
  const escapedRoot = sourceRoot.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  Bun.plugin({
    name: 'etherpad-commonjs-bridge',
    setup(build) {
      build.onLoad({ filter: new RegExp('^' + escapedRoot + '.*\\.ts$') }, ({path}) => {
        const input = readFileSync(path, 'utf8');
        if (!needsCommonJsBridge(input)) return { contents: input, loader: 'ts' };
        const transformed = transform(input, {
          loader: 'ts', format: 'cjs', target: 'node24', sourcefile: path,
        }).code.replace(/^#![^\n]*\n/, '');
        const names = [...new Set([...input.matchAll(assignedNames)].map(match => match[1]))]
          .filter(name => /^[A-Za-z_$][\w$]*$/.test(name) && name !== 'default');
        const declarations = names.map((name, i) =>
          `const named${i}=out.${name}; export { named${i} as ${name} };`).join('\n');

        // Bun and Node's require-to-ESM interop consume the named module.exports
        // export as the original CommonJS object. This matters for modules
        // such as stats.ts, whose default object is mutable and has methods.
        const contents = `
          import {createRequire as localRequire} from 'node:module';
          import {dirname as getDir} from 'node:path';
          const moduleContainer = {exports: {}};
          const key = Symbol.for('dopame.etherpad.commonjs.instances');
          const registry = globalThis[key] ??= new Map();
          const base = localRequire(import.meta.url);
          const originalRequire = Object.assign(function(name) {
            const cached = registry.get(base.resolve(name));
            return cached ? cached.exports : base(name);
          }, base);
          registry.set(import.meta.path, moduleContainer);
          try {
            (function(require, module, exports, __filename, __dirname) {
            ${transformed}
            })(originalRequire, moduleContainer, moduleContainer.exports,
              import.meta.path, getDir(import.meta.path));
          } catch (error) {
            registry.delete(import.meta.path);
            throw error;
          }
          const out = moduleContainer.exports;
          export { out as 'module.exports' };
          export default out.default ?? out;
          ${declarations}
        `;
        return { contents, loader: 'js' };
      });
    },
  });
}
