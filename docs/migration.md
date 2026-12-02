# Migration and acceptance plan

This is a port of upstream Etherpad, not a look-alike editor with local-only sync.
Keep Etherpad's pad model, operational transform, collaboration and history
on the same backend for every app window. Keep downstream changes small and
reviewable; never add binary builds or live pad data to source control.

## Runtime gates

- Contest template pins Bun 1.4.5 and acdev 0.1.3. Match the workflow before
  introducing a newer tool or relying on a guide-only feature.
- Verify native and runtime-loaded dependencies before choosing a package
  layout. Keep settings and the pad store in app-private writable data, not
  the installation directory. No external hosted instance.
- The contest runtime documents that iframe-based editing surfaces do not work.
  Upstream initializes nested `ace_outer` / `ace_inner` frames. Verify the
  runtime behavior and replace the embedding without replacing Etherpad's
  collaboration protocol; see the iframe-free checkpoint below. Native Chromium success alone is not a Dopame pass.
- Verify same-origin Socket.IO under the runtime, not just separately on TCP.
  Avoid opening a public listener. Two Dopame windows must reach one backend.

## Required review evidence

| Requirement | Check |
| --- | --- |
| Editing | Create a new pad, type text, apply bold and a list. |
| Real-time editing | Open that pad in two windows; edits in each appear in the other without reload. |
| History | Create several edits and move the time slider; a prior document state appears. |
| Exports | Export HTML and plain text and inspect the actual saved files. |
| Chat | Send a message in each window and observe it arrive in the other. |
| Persistence | Close both windows, reopen the same pad and verify content and history. |

Run `bun install --frozen-lockfile`, `acdev check --platform linux`, and
`acdev build` for every review candidate. Record whether verification was
in the contest runtime or a development browser; do not conflate them.

## Baseline findings

Run `scripts/probe-upstream.sh [verified cached .deb]` on Linux x86_64 with
Node 24, Python 3, curl and dpkg-deb. This extracts the named upstream release
asset in a fresh directory, validates its SHA-256 from the release, uses a
loopback-only listener and isolated pad store, then verifies the health route
and actual pad HTML. It leaves diagnostics in the printed temp directory.

- The stock release serves its health route and a document on Node. This is a
  browser-control baseline, not an app compatibility claim.
- Bun 1.4.5 rejects the unmodified upstream entry: it combines ESM imports with
  CommonJS `exports`. Preloading the upstream Node `tsx` hook did not fix it.
- A separate package probe showed that acdev 0.1.3 accepts a manifest with
  `backend.files` but did not copy a declared sample asset into its build.
  Do not rely on that field until a package contains and loads the needed files.
- This workspace denies creating the private Unix socket used by headless
  acdev, even with a short writable runtime path. Build/check results do not
  establish that the app launches on Dopame.

## Bun compatibility checkpoint

The narrow CommonJS bridge in `src/backend/etherpad-bun-bridge.ts` handles
upstream's mixed module files while preserving their circular dependency
semantics. It does not replace Etherpad's storage, socket protocol or editor.
The stock Chromium editor works unchanged against this Bun worker; the Dopame
app still needs a compatible editing surface and real packaging.

To reproduce the browser-control check, provide Playwright Core and a Chromium
binary, then run:

```bash
ETHERPAD_PROBE_ENGINE=bun PLAYWRIGHT_MODULE=/path/to/playwright-core \
  CHROMIUM_BIN=/path/to/chromium \
  ./scripts/probe-upstream.sh /path/to/etherpad_3.3.22-1_amd64.deb \
  "$PWD/scripts/probe-upstream-browser.cjs"
```

This checks isolated two-window editing and remote formatting, HTML and plain
text export responses, chat delivery, pad reopen and the history route. It
does **not** check actual history playback or the Dopame runtime.

## Packaged backend checkpoint

Use the README's source install/check/build sequence. The install prepares
one ignored, digest-verified runtime archive from the pinned Linux x86_64
release. acdev emits it as a private backend-side asset via Bun's file
loader. It is not copied to the web output. The packaged worker does not
contact GitHub or install dependencies at runtime. CI archives its package
rather than uploading files individually.

The worker requires Bun and an absolute `ACDE_APP_DATA`. It prepares a
versioned runtime cache there and writes settings and the RustyDB pad store
under that directory. Update checking and the plugin catalog are disabled.
The optional upstream pnpm version check is skipped; it is not needed by the
pinned production app.

```bash
PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_BIN=/path/to/chromium \
  ./scripts/probe-packaged.sh "$PWD/scripts/probe-upstream-browser.cjs"
```

This runs the **built** worker from a clean working directory and limited
PATH. It checks package routes, private storage and, with the Chromium
control, that document text remains after worker restart. It does not test
the app's Unix socket bridge or shell.

## Shared-cookie windows

Dopame windows of the same app share cookies. Stock Etherpad interprets a
second anonymous tab sharing the author's cookie as a stale tab and disconnects
the first socket. The downstream package keeps both authorized sockets in
the pad room, preserving a shared author and independent live connections.
`scripts/probe-shared-cookie.cjs` verifies the same HttpOnly author cookie,
the same author identity, and editing in both directions against a disposable
loopback worker.


## Iframe-free editing and history

The downstream port mounts upstream Ace directly in the pad page, using a
scroll container instead of the two editor frames. It retains Etherpad's
document model, changesets, storage and collaboration protocol. History opens
as an ordinary page rather than an in-pad history iframe, preserving
Etherpad's previous/next controls and revision rendering.

```bash
PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_BIN=/path/to/chromium \
  ./scripts/probe-packaged.sh "$PWD/scripts/probe-flat-browser.cjs"
```

The control uses two Chromium pages sharing the same cookie partition, verifies
bidirectional editing and chat, bold and list formatting, saved HTML and text
downloads, visibly earlier and later revisions, reopening, and worker restart.
The final Dopame review still needs the native shell: install the built package
with `acdev install .acde` on Linux x86_64 with Bun 1.4.5, then follow the
acceptance table in two app windows. Check that keyboard input, same-origin
Socket.IO, file downloads and persistence behave there too. The old import
dialog retains upstream's hidden iframe transport; file import is not part of
this verification.

## Cold-start handover

The first run copies the pinned runtime tree into private app storage. On
slower disks this can exceed the native shell's first-connection timeout,
so the worker binds the existing app listener before copying. In the
native acdev Unix-socket mode it holds the initial HTTP document request
for up to 40 seconds and hands that same request to Etherpad after Express
and Socket.IO attach. It does not return a document that reloads the app:
on acdev 0.1.3 that reload can restart the worker and repeat the initial
navigation indefinitely. Other native modes are not asserted by this
probe. The native renderer may have its own shorter read timeout.

In the isolated browser mode, the worker still returns a no-cache loading
page that polls a same-origin readiness route and opens a fresh URL when
ready. Neither path opens a separate port or exposes a proxy.

```bash
bun test src/backend/startup-listener.test.ts
PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_BIN=/path/to/chromium \
  ./scripts/probe-cold-browser.cjs
PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_BIN=/path/to/chromium \
  ETHERPAD_NATIVE_MODE_CONTROL=1 ./scripts/probe-cold-browser.cjs
```

The raw HTTP test holds an original request for more than 10 seconds and
checks bounded timeout and explicit startup failure. The second browser
control selects the native request-handling branch, but still uses Chromium
on loopback. It confirms one document navigation, not actual acdev
startup. On WSL, extracting the package onto the Linux filesystem instead
of a mounted Windows directory can also reduce first-run copy time.

## Home action readiness

The original home document exposed both actions before its browser
bootstrap bound the click and submit handlers. Clicking the named Submit
in that interval could navigate back to the home form, not a pad. Patch
0009 renders the named Submit and random Generate buttons disabled, then
enables each after registering its existing handler.

```sh
PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_BIN=/path/to/chromium \
  ./scripts/probe-packaged.sh "$PWD/scripts/probe-home-readiness-browser.cjs"
```

This control delays the actual home bundle, asserts that both controls are
disabled, releases it and makes actual clicks open named and random pads.
The older runtime `840f6ab` fails that disabled-state assertion. A minimized
headless Chromium fixture failed to populate even a plain text input on
a standalone HTML page. If using that fixture for the home and cold
controls, set `ETHERPAD_CDP_SEED_HOME=1`: this explicitly seeds the name
field and labels the output. It tests navigation and handler readiness, not
typing in that field. The cold controls still verify the initial loading
response/timing and the one-navigation branch, then edit the actual pad.

Binary runtime `840f6ab` remains the independently verified WSL standalone
baseline. The package containing patch 0009 has not been tested in the
native shell.

## Native keyboard formatting checkpoint

A genuine WSL2 acdev 0.1.3 standalone window passed cold-open, typing and
persistence. Before the event-key patch Ctrl+A selected the intended text
but Ctrl+B did not produce formatter markup. The updated key handling
passed native standalone Ctrl+B. This is not a desktop two-window result.

Upstream ACE renders bold as `<b>` and HTML export uses `<strong>`.
In the WSL2 test, the native renderer reported an empty user agent and
dispatched Ctrl+B as a modern `keydown` with `key="b"` and numeric code
66, without a `keypress`. The prior Acde user-agent check did not match
that runtime. The editor now uses recognized event keys on `keydown`
regardless of user agent, while retaining the numeric path for legacy
events that have no recognized key.

```sh
PLAYWRIGHT_MODULE=/path/to/playwright-core CHROMIUM_BIN=/path/to/chromium \
  ./scripts/probe-packaged.sh "$PWD/scripts/probe-acde-format-browser.cjs"
```

The control verifies that Ctrl+B/I/U events are consumed with an empty
user agent, Chromium's ordinary user agent and the documented Acde user
agent. It checks both shared-author editor DOMs and the server's actual
HTML export. It does not substitute for a native input test.

### Managed native collaboration probe

Use the official driver, an authorized isolated Linux acdev environment and
the built package. Verify the candidate archive hash before extracting it.
The default requests a managed Dopame desktop and two app windows:

```sh
export ACDEV_DRIVER="$HOME/.acdev/current/lib/acdev/dist/driver/index.js"
bun ./scripts/probe-acdev-format.mjs /absolute/path/to/.acde
```

Set the absolute driver path before changing HOME. Use a dedicated scratch
HOME and XDG data/config/runtime settings, not the default user app data.
The runtime directory must be short enough for the Unix listener. If the
Dopame desktop is only installed in the ordinary XDG data directory, launch
it explicitly from its known package path in the isolated test session.

For a single-window control, run:

```sh
ETHERPAD_ACDEV_MODE=standalone \
  bun ./scripts/probe-acdev-format.mjs /absolute/path/to/.acde
```

Standalone mode does not have an app manager. On WSL2 an explicit desktop
may fail without the manager transport (`ACDE_MANAGER_FD`); that is an
unavailable test venue, not a managed pass. For an already running,
dedicated test session, set `ETHERPAD_ACDEV_SESSION` to its acdev PID.
The probe requires its recorded project directories to include the exact
real path of the built package; this is a path observation, not a hash of
running assets. Do not attach to a user's unrelated session.

Both modes check the native export marker, broker HEAD metadata and
native Ctrl+B, and wait for the semantic bold to reach the committed
server HTML response. Desktop mode also records two distinct manager
window IDs and their shared pad path, verifies mirrored bold, then types
new text in each already-open window and checks the other window for it
without reload. It opens both real chat panels, focuses each actual chat
input, presses Enter, and verifies each unique sent message in the other
window. A single window, a server's self-echo, or Chromium is not a pass
for those managed checks.

The automated probe fetches HTML only to confirm commit. It does not test
bullets, actual saved files, history Play or durability after window
closure. Those were independently checked in standalone and still need
the complete README checklist in a genuine desktop session for full
acceptance: use the native list toolbar, step to a visibly older revision
and press Play, use the actual filename picker for HTML and TXT, and
close both windows before reopening the pad after the worker stops.
For a headless picker check pre-answer the next picker with the driver
`chooseSaveFile`, then read both files from test-owned scratch; do not
replace the export click handler or count a fetch as a saved file.

## Native HTML and plain-text exports

A standalone acdev test of the original attachment navigation lost the
editor. Patch 0007 uses a constant template marker only when the worker
has `ACDE_APP_SOCKETS`. When that marker and `showSaveFilePicker` are
present, only the existing HTML/TXT links invoke the picker directly from
their click, then fetch and write the same-origin upstream response bytes.
No new filesystem capability is requested. Cancelling the picker is quiet;
a save failure is visible. Chromium without the marker retains the
original attachment links.

On genuine WSL2 acdev 0.1.3, the packaged editor's actual HTML and TXT
controls saved both files and their bytes matched upstream, including
`<strong>` markup in HTML. The editor stayed open unchanged after save and
after cancellation. The cloud fixture tests the marker, picker activation,
names, bytes, cancellation and write errors using Chromium and a mock
picker, not as extra native-file evidence.

## Chat keyboard handling

A native standalone renderer produced Enter keydown/keyup in the focused
chat input but no keypress. Stock chat listened only for keypress. Patch
0008 sends on Enter keydown and uses the numeric code only when the key
name is absent or unidentified. Shift+Enter remains multiline and
composition Enter is not treated as a send. The packaged Chromium control
exercises both ordinary chat directions, a keydown-only fixture and the
legacy numeric fallback, and confirms Shift+Enter and composition don't
send a draft.

In genuine standalone acdev 0.1.3 on runtime commit `840f6ab`, Shift+Enter
inserted a newline without sending. A subsequent real Enter sent the
multiline message, the server echoed it to the window, and the input
cleared. On that same native-tested package a new worker reopened saved formatted
text; the native editor displayed real bullets and the timeslider stepped
back and played forward. Genuine chat across two managed Dopame app
windows still needs the desktop acceptance run.

## Readiness on an upstream startup failure

Etherpad can install its own health route, then catch a failure in a later
startup hook and return without a listening upstream server. The Dopame
launcher does not use that partial state as its readiness signal. With a
built package, `./scripts/probe-boot-failure.sh` injects a failure in a
disposable copy, then verifies the app signal stays failed and the home
request returns a readable HTTP 503. Normal package startup is checked
separately.


## Build-time compiler checkpoint

The prior formatting checkpoint ran esbuild on-device. WSL2 proved the
compiler could start in that environment; it did not establish the contest
runtime's constraints. See the build-time compiler checkpoint below.

Production packaging applies the pinned patches first, then precompiles the
mixed CommonJS/TypeScript sources selected by the port's Bun bridge. It
renders the three production browser bootstraps (home, pad, timeslider)
through the actual upstream startup hooks in an isolated loopback build
worker with temporary private data. None of that data is packaged. The
Linux release compiler runs only on the build machine.

The packaged Bun worker checks both source and generated-code SHA-256 for
loaded mixed server modules. Etherpad's production browser routes check
the currently rendered EEJS bootstrap source, its bundled source
dependencies, and emitted JavaScript before using the packaged bundle. A mismatched or incomplete package fails
closed rather than using stale output or silently falling back to
runtime compilation. Dynamic plugin installation and changes to bootstrap
inputs are outside this frozen package profile; rebuild after such changes.

`bun run build` disables all packaged esbuild helper executables after
precompiling. The wrappers remain for upstream package resolution. To
repeat the isolated failures and normal behavior with the fresh package:

```sh
for mode in frontend-source frontend-dependency frontend-output backend-source backend-output; do
  ./scripts/probe-boot-failure.sh "$mode"
done
./scripts/probe-packaged.sh
```

Run the browser-control commands above with this same package to verify
that cold launch, collaboration, chat, formatting, file export, revision
playback and persistence still work with no executable esbuild in the
app tree. This does not certify the Dec 4 native runtime or other native
dependencies such as the x86-64 RustyDB Node-API binary.

## Standard acdev build checkpoint

The assigned template runs frozen Bun install, `acdev check`, then bare
`acdev build`. Framework mode remains `none` so the native-tested
backend-rendered slash entry survives. The root install generates an
ignored compressed runtime input and its SHA-256. Bun's documented
`type: 'file'` import then gives acdev a relocatable hashed asset beside
the bundled backend. A fresh source checkout needs the install step before
building. It is not sufficient to run source check alone.

In the local proof the prepared input and final package were each about
46 MiB; an extracted runtime cache was about 240 MiB. Build-time precompilation
uses a disposable input and worker copy, so allow about 550 MiB of scratch
space plus existing project data. The app verifies the complete digest
before extraction and publishes a digest-named cache only after successful
extraction. An interrupted partial directory is ignored on next boot; it
is not removed automatically, because another process might own it. Each
normal app instance uses one worker with multiple windows. Two independent
workers on one private RustyDB file are not a supported configuration.

`./scripts/probe-private-runtime.sh` kills a disposable worker during
fresh extraction, restarts against the same private data, checks that an
older cache is untouched, and verifies that a warm restart reuses
the published cache. It also requests the hashed archive across plausible
paths on the Etherpad HTTP server and requires 404 or 403. The native shell's
same-origin broker is separate. Native acdev 0.1.3 returned 404 for all six
HEAD combinations of `settings.generated.json` and `pads.rusty.db` under
`/`, `/backend/`, and `/app/etherpad/backend/`. The compiled immutable
payload returned 200 with its exact packaged size and
`application/octet-stream` under the two backend prefixes, and 404 at the
root. The native probe checks that distinction using HEAD, never fetching
the full archive. The archive contains shipped code and compiled assets,
not generated settings or live pad data.

`./scripts/probe-boot-failure.sh archive-corrupt` tests the outer archive
digest. The existing negative probes deliberately re-sign their
scratch copies (never the shipped artifact) to exercise the inner source
and generated-code drift checks independently.
