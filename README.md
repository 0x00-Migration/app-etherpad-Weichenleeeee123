# Etherpad for Dopame OS

Migration of [Etherpad](https://github.com/ether/etherpad), v3.3.22, pinned to
`6fd6a8715c1a196087fb21859135e67a0e9125ec` in `upstream/`. The upstream
Apache-2.0 license is preserved in [LICENSE](LICENSE).

**Review checkpoint (Linux x86_64):** the packaged Bun backend runs upstream
Etherpad with an iframe-free editor. The acceptance checks pass in Chromium;
the Dopame shell is not yet verified. See [migration notes](docs/migration.md).

```sh
bun install --frozen-lockfile
bun run build
./scripts/probe-packaged.sh
```

The build uses acdev 0.1.3, Bun 1.4.5, dpkg-deb and patch. CI preserves the
package’s relative links and executable bits in a tarball. Extract it before
inspecting or installing `.acde` with `acdev install .acde`. Run the build
script first; a direct source-tree install omits the bundled vendor files.
The build precompiles the mixed server sources and browser bundles; the
packaged worker does not run esbuild on-device.
No binary or pad data is committed.

## AI tools

OpenAI ChatGPT was used for migration analysis and development. Human review
and actual runtime verification are separate from that disclosure.
