/**
 * The real network code against servers on 127.0.0.1 only: a fake Eyes key check and a fake CONNECT proxy.
 * Nothing leaves the machine. (TLS needs a certificate, so it is tested through runChecks with a fake network.)
 */
import * as http from 'node:http';
import type { AddressInfo } from 'node:net';
import * as net from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { realNetwork } from './process.js';
import { FAKE_KEY } from './testing.js';

const LOGIN = 'Basic ' + Buffer.from('alice:pw').toString('base64');

let eyes: http.Server;
let proxy: http.Server;
let eyesPort: number;
let proxyPort: number;
let closedPort: number;
const seenKeys: (string | undefined)[] = [];
const tunnels: string[] = [];

function listen(server: net.Server): Promise<number> {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve((server.address() as AddressInfo).port)));
}

beforeAll(async () => {
  eyes = http.createServer((req, res) => {
    const key = req.headers['x-eyes-api-key'] as string | undefined;
    seenKeys.push(key);
    if (req.url !== '/api/v1/auth/api-key-validation') return res.writeHead(404).end();
    if (key !== FAKE_KEY) return res.writeHead(401).end();
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ permissions: ['execute', 'read'] }));
  });
  eyesPort = await listen(eyes);

  // A CONNECT proxy. It lets anyone through without a login, and answers 407 to a wrong login.
  proxy = http.createServer((_req, res) => res.writeHead(405).end());
  proxy.on('connect', (req: http.IncomingMessage, client: net.Socket) => {
    tunnels.push(req.url ?? '');
    const login = req.headers['proxy-authorization'];
    if (login !== undefined && login !== LOGIN) {
      client.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n');
      return;
    }
    const [host, port] = (req.url ?? '').split(':');
    const upstream = net.connect(Number(port), host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      upstream.pipe(client);
      client.pipe(upstream);
    });
    upstream.on('error', () => client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'));
  });
  proxyPort = await listen(proxy);

  const tmp = net.createServer();
  closedPort = await listen(tmp);
  await new Promise((r) => tmp.close(r));
});

afterAll(() => {
  eyes.close();
  proxy.close();
});

const url = () => `http://127.0.0.1:${eyesPort}/api/v1/auth/api-key-validation`;

describe('realNetwork.get', () => {
  it('sends the key in the X-Eyes-Api-Key header and reads the JSON answer', async () => {
    const answer = await realNetwork.get(url(), FAKE_KEY);
    expect(answer).toEqual({ ok: true, status: 200, contentType: 'application/json', json: { permissions: ['execute', 'read'] } });
    expect(seenKeys.at(-1)).toBe(FAKE_KEY);
  });

  it('sends no key header when there is no key', async () => {
    const answer = await realNetwork.get(url(), undefined);
    expect(answer).toMatchObject({ ok: true, status: 401 });
    expect(seenKeys.at(-1)).toBeUndefined();
  });

  it('goes through the proxy with CONNECT', async () => {
    const before = tunnels.length;
    const answer = await realNetwork.get(url(), FAKE_KEY, `http://127.0.0.1:${proxyPort}`);
    expect(answer).toMatchObject({ ok: true, status: 200 });
    expect(tunnels.slice(before)).toEqual([`127.0.0.1:${eyesPort}`]);
  });

  it('reports the proxy status when the proxy refuses', async () => {
    const answer = await realNetwork.get(url(), FAKE_KEY, `http://wrong:login@127.0.0.1:${proxyPort}`);
    expect(answer).toMatchObject({ ok: false, error: { stage: 'proxy', proxyStatus: 407 } });
  });

  it('sends the proxy login from the proxy URL', async () => {
    const answer = await realNetwork.get(url(), FAKE_KEY, `http://alice:pw@127.0.0.1:${proxyPort}`);
    expect(answer).toMatchObject({ ok: true, status: 200 });
  });

  it('says the proxy is unreachable when nothing listens there', async () => {
    const answer = await realNetwork.get(url(), FAKE_KEY, `http://127.0.0.1:${closedPort}`);
    expect(answer).toMatchObject({ ok: false, error: { code: 'ECONNREFUSED', stage: 'proxy' } });
  });

  it('never puts the key in an error', async () => {
    const answer = await realNetwork.get(`http://127.0.0.1:${closedPort}/api/v1/auth/api-key-validation`, FAKE_KEY);
    expect(answer).toMatchObject({ ok: false, error: { code: 'ECONNREFUSED', stage: 'connect' } });
    expect(JSON.stringify(answer)).not.toContain(FAKE_KEY);
  });
});

describe('realNetwork.connect', () => {
  it('connects directly and through the proxy', async () => {
    const target = { host: '127.0.0.1', port: eyesPort, secure: false };
    expect(await realNetwork.connect(target)).toEqual({ ok: true });
    expect(await realNetwork.connect(target, `http://127.0.0.1:${proxyPort}`)).toEqual({ ok: true });
  });

  it('reports a refused connection, and a proxy that cannot reach the server', async () => {
    const target = { host: '127.0.0.1', port: closedPort, secure: false };
    expect(await realNetwork.connect(target)).toMatchObject({ ok: false, error: { code: 'ECONNREFUSED', stage: 'connect' } });
    expect(await realNetwork.connect(target, `http://127.0.0.1:${proxyPort}`)).toMatchObject({
      ok: false,
      error: { stage: 'proxy', proxyStatus: 502 },
    });
  });
});

describe('realNetwork.lookup', () => {
  it('resolves an IP address to itself', async () => {
    expect(await realNetwork.lookup('127.0.0.1')).toEqual({ ok: true, addresses: ['127.0.0.1'] });
  });
});
