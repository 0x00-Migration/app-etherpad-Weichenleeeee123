import { expect, test } from 'bun:test';
import { get, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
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
    const upstreamPaths: string[] = [];
    const server = listener.adopt((req, res) => {
      upstreamPaths.push(req.url ?? '');
      res.end('Upstream: ' + req.url);
    });
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    return {
      listener, server, origin, upstreamPaths, count: () => upstreamPaths.length,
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

function observeRequests(server: Server, paths: string[]) {
  const waiting = new Set(paths);
  return new Promise<void>((done) => {
    const watch = (req: IncomingMessage) => {
      waiting.delete(req.url ?? '');
      if (waiting.size) return;
      server.off('request', watch);
      done();
    };
    server.on('request', watch);
  });
}

test('parallel cold documents share handover and an abandoned request never reaches upstream', async () => {
  const {listener, server, origin, upstreamPaths, close} = await setup(3000);
  const paths = ['/', '/p/cold-first?x=kept', '/p/cold-second/timeslider?pos=7'];
  const abortPath = '/p/cold-abandoned';
  const observed = observeRequests(server, [...paths, abortPath]);
  const closed = new Promise<void>((done) => {
    const watch = (req: IncomingMessage, res: ServerResponse) => {
      if (req.url !== abortPath) return;
      server.off('request', watch);
      res.once('close', done);
    };
    server.on('request', watch);
  });
  let returned = 0;
  const pending = paths.map((path) => rawHttp(origin + path).then((result) => {
    returned++;
    return result;
  }));
  const abandoned = get(origin + abortPath, {agent: false});
  abandoned.on('error', () => {}); // Destroying this test request is intentional.
  try {
    await observed;
    abandoned.destroy();
    await closed;
    expect((await rawHttp(origin + '/__dopame_ready')).status).toBe(503);
    expect((await rawHttp(origin + '/static/synthetic.js')).status).toBe(503);
    expect(returned).toBe(0);
    listener.markReady();
    expect(await Promise.all(pending)).toEqual(paths.map((path) =>
      ({status: 200, body: 'Upstream: ' + path})));
    expect([...upstreamPaths].sort()).toEqual([...paths].sort());
    expect((await rawHttp(origin + '/__dopame_ready')).status).toBe(204);
  } finally {
    abandoned.destroy();
    await close();
  }
});

test('a cold document timeout does not prevent later recovery on the same listener', async () => {
  const {listener, origin, upstreamPaths, close} = await setup(100);
  try {
    const early = await rawHttp(origin + '/p/cold-late');
    expect(early.status).toBe(503);
    expect(early.body).toContain('taking longer than expected');
    expect(upstreamPaths).toEqual([]);
    listener.markReady();
    expect(await rawHttp(origin + '/p/cold-late?again=1')).toEqual({
      status: 200, body: 'Upstream: /p/cold-late?again=1',
    });
    expect(upstreamPaths).toEqual(['/p/cold-late?again=1']);
  } finally { await close(); }
});

test('startup failure completes every waiting document without handing it upstream', async () => {
  const {listener, server, origin, upstreamPaths, close} = await setup(2000);
  const paths = ['/', '/p/failed-a', '/p/failed-b/timeslider'];
  const observed = observeRequests(server, paths);
  try {
    const pending = paths.map((path) => rawHttp(origin + path));
    await observed;
    listener.markFailed();
    for (const response of await Promise.all(pending)) {
      expect(response.status).toBe(503);
      expect(response.body).toContain('Etherpad could not start');
    }
    expect(upstreamPaths).toEqual([]);
    expect((await rawHttp(origin + '/__dopame_ready')).status).toBe(500);
  } finally { await close(); }
});
