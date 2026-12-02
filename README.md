# Etherpad for Dopame OS

## Build and run from source

Use the organizer template's install, check and build sequence on Linux
x86_64 with Bun 1.4.5, acdev 0.1.3, curl, GNU binutils (`ar`), GNU
tar/gzip, patch and sha256sum. Debian's `dpkg-deb` can replace `ar` for
unpacking the upstream release.

```sh
bun install --frozen-lockfile
acdev check --platform linux
acdev build
acdev check .acde --platform linux
```

The root install script downloads and SHA-256-checks the pinned release,
precompiles it and prepares one ignored local asset. The submodule is a
source reference, not an additional build download. `acdev check` alone
does not prepare the asset. Run the install first on a clean checkout;
`acdev build` then emits the runtime bundle beside its server code, not in
the web directory. It also works with an explicit `acdev build --out DIR`.

For a cached, verified release file, install the SDK without the automatic
preparation and run the convenience wrapper:

```sh
bun install --frozen-lockfile --ignore-scripts
bun run build /path/to/etherpad_3.3.22-1_amd64.deb
```

Install or launch the resulting package:

```sh
acdev install .acde
# Or open the assembled package in the local Dopame developer desktop:
acdev dev .acde --desktop dopame
# A single renderer window, for a supplemental local check:
acdev dev .acde --app etherpad
```

Use the regular Dopame desktop session and its app manager for the two-window
test. Standalone development mode opens one app window and does not prove
desktop collaboration. A headless machine needs a supported graphics driver
and private Unix sockets. Transfer the whole package as a tar archive rather
than picking individual files. No outside server or network is needed at
app runtime.

## Upstream

- [Etherpad](https://github.com/ether/etherpad), v3.3.22, commit
  `6fd6a8715c1a196087fb21859135e67a0e9125ec`.
- Apache-2.0; the upstream [LICENSE](LICENSE) and source attribution are kept.

## Changes

- Patch 0001 and the Bun bridge: preserve upstream's mixed-module behavior
  without requiring a package manager at app launch.
- Patch 0002: keep two windows with the same author cookie
  connected to the same pad.
- Patch 0003: mount the original Ace editor in the page without editing
  iframes, and open upstream history as a standalone app page.
- Patch 0004: keep the first native document request on the original
  listener while the app prepares its private data.
- Patch 0005: recognize the native renderer's modern keyboard events for
  the B/I/U formatting shortcuts.
- Patch 0006 and the package scripts: prebuild browser and Bun bridge
  code, verify source and output digests, and disable on-device esbuild.
  Bun bundles the prepared runtime as one digest-checked backend asset.
- Patch 0007: HTML and plain-text exports in the native shell use its save
  picker and leave the current editor open. Ordinary browsers retain the
  upstream download links.
- Patch 0008: chat sends on Enter keydown, including in renderers without
  keypress. Shift+Enter still inserts a newline and Enter during input
  composition does not send.
- Patch 0009: the two home-page actions stay disabled until the existing
  named-pad and random-pad handlers have been installed.

The numbered patches are in [patches/](patches/). The app uses Etherpad's
own changesets, operational transform, chat, history, and export routines.

## Services

- **Shipped:** Etherpad 3.3.22 with the RustyDB Node-API storage dependency,
  running in the app's Bun worker. The shell and Socket.IO use same-origin
  requests through the private acdev listener
  `$ACDE_APP_SOCKETS/3000.sock`. There is no public app listener.
- **Installed on site:** no additional application service, database, or
  accounts. On first launch Bun extracts the verified runtime only under
  `$ACDE_APP_DATA`, and the live database stays outside the archive.
  Opening a pad offline is supported once bundled.
- The native shell's same-origin broker can expose the immutable archive of
  bundled application code. Live pad data and generated settings are never
  placed in that archive or in the package asset tree.

## Checking the core features

Use disposable text and a new pad name, such as `hunter-check-01`.

1. **Edit and format:** Open a new pad by name. Type two lines. Select
   text on the first line and click **Bold** (or press Ctrl+B), then put
   the second line in a bulleted list using the toolbar. Confirm bold
   text and a list marker are both visible.
2. **Live editing:** Launch Etherpad again in the **same Dopame desktop
   session** and open the same pad name. Keep both windows open. Type a
   different short phrase in each window; each must appear in the other
   without a reload.
3. **Play history:** Once both edits are visible, open the clock/history
   toolbar control. Step back until the later phrase disappears. Press
   **Play** and check that it reappears.
4. **Export:** Return to the live pad. Open **Import/Export**, export as
   HTML and Plain Text, and choose where to save each file. Open both files:
   both must contain the final pad text, and the HTML must retain formatting.
   The native save picker must leave the live pad open, including on cancel.
5. **Chat:** Open the chat panel in both windows. Send a distinct message
   from each window; the messages must be visible in the other window.

For a persistence check, close both windows, reopen the same pad, and
verify the text is still there.

## New features and Manager AI

No optional new-feature or Manager AI bonus is claimed. The checklist
above covers the migration's required features.

## AI tools

OpenAI ChatGPT and its coding tools assisted with migration analysis,
patches, test development and documentation. The verification status
below distinguishes actual runtime testing from browser controls.

## Verification status

Genuine acdev 0.1.3 standalone tests on Linux x86_64 under WSL2 verified
cold launch, typing, formatting, native export and local chat on exact
runtime commit `840f6ab`. The HTML/TXT controls saved files whose bytes
matched their upstream responses, including semantic HTML bold. Cancel
left the editor unchanged. Shift+Enter kept the chat draft multiline and
Enter sent it and received proof from the server. That same package
displayed lists, stepped back and played history, and reopened saved bold
text after restarting the worker.

The subsequent home action readiness patch has passed a deliberately
delayed Chromium bootstrap control, but has not been rerun in native
acdev. Its cloud form-navigation fixture did not test typing in the
home name field.

Packaged Chromium passed two-page live editing and chat, formatting, real
downloads, history Play and worker restart persistence. A standalone renderer
is not a managed Dopame desktop. Two-window editing and chat remain
unverified in the genuine desktop session. See the
[migration notes](docs/migration.md) for standalone and desktop driver
commands, native broker observations, and the browser controls.
