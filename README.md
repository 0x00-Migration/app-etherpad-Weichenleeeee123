# Etherpad for Dopame OS

## Build and run from source

**The complete package build is `bun run build`.** Run it on Linux x86_64
with Bun 1.4.5, acdev 0.1.3, curl, GNU binutils (`ar`), GNU tar, patch and
sha256sum. Debian's `dpkg-deb` is an alternative to `ar` for extraction.

```sh
bun install --frozen-lockfile
acdev check --platform linux
bun run build
acdev check .acde --platform linux
```

The build downloads the pinned upstream release and checks its SHA-256
before unpacking it. If you already have the same release asset, pass
`bun run build /path/to/etherpad_3.3.22-1_amd64.deb` instead. The checkout's
upstream submodule is a source reference, not an additional download
needed by this build. The app itself needs no external server or network.

The pinned acdev's bare `acdev build` checks and generates the app shell,
**but does not copy the Etherpad runtime into the package**. The command
above runs acdev and then assembles that runtime and its verified bundles.
GitHub Actions runs that same complete build. Install or launch the
resulting `.acde` directory, not a fresh acdev build from the source root:

```sh
acdev install .acde
# Or open the assembled package in the local Dopame developer desktop:
acdev dev .acde --desktop dopame
```

Use the regular Dopame desktop for the two-window test. A headless machine
needs a supported graphics driver and private Unix sockets. When
transferring a package, keep it in a tar archive so its relative links and
file permissions survive extraction.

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
- Patch 0006 and the package script: prebuild browser and Bun bridge code,
  verify source and output digests, and disable on-device esbuild helpers.

The numbered patches are in [patches/](patches/). The app uses Etherpad's
own changesets, operational transform, chat, history, and export routines.

## Services

- **Shipped:** Etherpad 3.3.22 with the RustyDB Node-API storage dependency,
  running in the app's Bun worker. The shell and Socket.IO use same-origin
  requests through the private acdev listener
  `$ACDE_APP_SOCKETS/3000.sock`. There is no public app listener.
- **Installed on site:** no additional application service, database, or
  accounts. App data stays in `$ACDE_APP_DATA`; opening a pad offline is
  supported once bundled.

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
   HTML and Plain Text, and open both saved files. Both must contain the
   final pad text; the HTML must also show the formatting.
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

An earlier native WSL2 acdev 0.1.3 run with the same cold handover passed
native cold launch, typing, and saved text. The latest package has passed
Chromium controls for editing, formatting, two-page collaboration, chat,
downloads, history, and persistence. These are not a native Dopame
acceptance result. The latest package's full native checklist remains
unverified. See [migration notes](docs/migration.md) for automated probes,
including a two-window acdev driver test.
