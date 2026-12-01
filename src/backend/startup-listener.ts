import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';

export const earlyListener = Symbol.for('dopame.etherpad.early-listener');
const readyPath = '/__dopame_ready';

export async function startListener(port: number) {
  let upstream: RequestListener | undefined;
  let ready = false;
  const server = createServer((req, res) => {
    const url = (req.url || '/').split('?', 1)[0];

    // Keep the readiness endpoint on this listener, including during the
    // Express handover. It never returns data or forwards to another host.
    if (url === readyPath && (req.method === 'GET' || req.method === 'HEAD')) {
      res.writeHead(ready ? 204 : 503, {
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

    const documents = url === '/' || (req.headers.accept || '').includes('text/html');
    if (req.method !== 'GET' || !documents) {
      res.writeHead(503, {'Cache-Control': 'no-store', 'Retry-After': '1'});
      res.end();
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
    if (response.status === 204) { openFreshDocument(); return; }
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
    },
  };
}
