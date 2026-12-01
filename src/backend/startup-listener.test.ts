import { expect, test } from 'bun:test';
import { get } from 'node:http';
import type { AddressInfo } from 'node:net';
import { startListener } from './startup-listener';

const rawHttp = (url: string) => new Promise<{status?: number; body: string}>((ok, fail) => {
  get(url, (res) => {
    res.setEncoding('utf8');
    let body = '';
    res.on('data', (part) => { body += part; });
    res.on('end', () => ok({status: res.statusCode, body}));
    res.on('error', fail);
  }).on('error', fail);
});

async function setup(documentWaitMs?: number) {
  // This selects the native behavior but does not load acdev's socket
  // remapper: these tests use a disposable 127.0.0.1 HTTP listener.
  const before = process.env.ACDE_APP_SOCKETS;
  process.env.ACDE_APP_SOCKETS = '/native-mode-only';
  try {
    const listener = await startListener(0, {documentWaitMs});
    let upstreamRequests = 0;
    const server = listener.adopt((req, res) => {
      upstreamRequests++;
      res.end('Upstream: ' + req.url);
    });
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    return {
      listener, origin, count: () => upstreamRequests,
      close: () => new Promise<void>((ok) => server.close(() => ok())),
    };
  } finally {
    if (before == null) delete process.env.ACDE_APP_SOCKETS;
    else process.env.ACDE_APP_SOCKETS = before;
  }
}

test('retains the original native document request through a >10 s startup', async () => {
  const {listener, origin, count, close} = await setup();
  try {
    let gotResponse = false;
    const request = rawHttp(origin + '/p/startup?keep=original')
      .then((response) => { gotResponse = true; return response; });
    expect((await rawHttp(origin + '/__dopame_ready')).status).toBe(503);
    await new Promise((done) => setTimeout(done, 11100));
    expect(gotResponse).toBe(false);
    expect(count()).toBe(0);
    listener.markReady();
    expect(await request).toEqual({status: 200, body: 'Upstream: /p/startup?keep=original'});
    expect(count()).toBe(1);
  } finally { await close(); }
}, 16000);

test('returns a readable page on bounded wait expiration', async () => {
  const {origin, count, close} = await setup(50);
  try {
    const result = await rawHttp(origin + '/');
    expect(result.status).toBe(503);
    expect(result.body).toContain('taking longer than expected');
    expect(count()).toBe(0);
  } finally { await close(); }
});

test('returns a readable page when startup signals failure', async () => {
  const {listener, origin, count, close} = await setup();
  try {
    const pending = rawHttp(origin + '/');
    listener.markFailed();
    const result = await pending;
    expect(result.status).toBe(503);
    expect(result.body).toContain('Etherpad could not start');
    expect(count()).toBe(0);
  } finally { await close(); }
});
