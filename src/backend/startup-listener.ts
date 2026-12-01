import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type RequestListener, type ServerResponse } from 'node:http';

export const earlyListener = Symbol.for('dopame.etherpad.early-listener');
const readyPath = '/__dopame_ready';

type Result = 'ready' | 'failed' | 'timeout';

function documentError(res: ServerResponse, result: Exclude<Result, 'ready'>) {
  const description = result === 'timeout'
    ? 'Etherpad is taking longer than expected to start. Close and reopen the app to try again.'
    : 'Etherpad could not start. Close and reopen the app to try again.';
  res.writeHead(503, {
    'Cache-Control': 'no-store',
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': "default-src 'none'",
  });
  res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><title>Etherpad could not open</title>
<body><main><h1>Etherpad could not open</h1><p>${description}</p></main></body></html>`);
}

export async function startListener(port: number, {documentWaitMs = 40000} = {}) {
  const usePrivateAppSocket = Boolean(process.env.ACDE_APP_SOCKETS);
  let upstream: RequestListener | undefined;
  let ready = false;
  let failed = false;
  const pendingDocuments = new Set<(result: Result) => void>();
  const server = createServer((req, res) => {
    const url = (req.url || '/').split('?', 1)[0];

    // Keep the readiness endpoint on this listener, including during the
    // Express handover. It never returns data or forwards to another host.
    if (url === readyPath && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(ready ? 204 : failed ? 500 : 503, {
        'Cache-Control': 'no-store',
        ...(ready ? {} : {'Retry-After': '1'}),
      });
      res.end();
      return;
    }
    if (ready && upstream) {
      upstream(req, res);
      return;
    }

    const documents = url === '/' || /^\/p\/[^/]+(?:\/timeslider)?\/?$/.test(url) ||
        (req.headers.accept || '').includes('text/html');
    if (req.method !== 'GET' || !documents) {
      res.writeHead(503, {'Cache-Control': 'no-store', 'Retry-After': '1'});
      res.end();
      return;
    }

    if (failed) {
      documentError(res, 'failed');
      return;
    }

    if (usePrivateAppSocket) {
      // In acdev a main-document navigation can restart the app worker.
      // Hold the existing native request instead of sending a reload page.
      const cancel = () => {
        clearTimeout(timer);
        pendingDocuments.delete(complete);
      };
      const complete = (result: Result) => {
        cancel();
        res.off('close', cancel);
        if (res.destroyed || res.writableEnded) return;
        if (result === 'ready' && upstream) upstream(req, res);
        else documentError(res, result === 'timeout' ? 'timeout' : 'failed');
      };
      const timer = setTimeout(() => complete('timeout'), documentWaitMs);
      pendingDocuments.add(complete);
      res.once('close', cancel);
      return;
    }

    const nonce = randomUUID();
    res.writeHead(200, {
      'Cache-Control': 'no-store',
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': `default-src 'none'; connect-src 'self'; script-src 'nonce-${nonce}'`,
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark">
<title>Starting Etherpad</title></head><body><main><h1>Starting Etherpad</h1>
<p>The first launch prepares Etherpad’s files. This page will open the editor when it’s ready.</p>
<p><a id="reload" href="">Reload manually</a></p></main>
<script nonce="${nonce}">
function openFreshDocument() {
  const url = new URL(location.href);
  url.searchParams.set('__etherpad_start', Date.now().toString());
  location.replace(url.href);
}
document.getElementById('reload').addEventListener('click', (event) => {
  event.preventDefault();
  openFreshDocument();
});
async function check() {
  try {
    const response = await fetch('${readyPath}', {cache: 'no-store'});
    if (response.status === 204 || response.status === 500) { openFreshDocument(); return; }
  } catch (error) {}
  setTimeout(check, 500);
}
check();
</script></body></html>`);
  });
  // acdev's preload maps this host/port to its private Unix socket. The
  // packaged browser control instead binds a disposable loopback port.
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  return {
    adopt(listener: RequestListener) {
      if (upstream) throw new Error('The Etherpad HTTP listener was already attached');
      upstream = listener;
      return server;
    },
    markReady() {
      if (!upstream) throw new Error('Etherpad did not adopt the startup listener');
      ready = true;
      for (const complete of pendingDocuments) complete('ready');
    },
    markFailed() {
      failed = true;
      for (const complete of pendingDocuments) complete('failed');
    },
  };
}
