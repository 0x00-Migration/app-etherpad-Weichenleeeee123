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
  collaboration protocol. Native Chromium success alone is not a Dopame pass.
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
