/**
 * Every network call eyes-doctor makes is in this file: a DNS lookup, TCP/TLS connections (directly or through an
 * HTTP CONNECT tunnel to the proxy) and one GET to the key check. Nothing here changes anything in Eyes.
 * Proxying uses only node:http and node:tls, so there is no dependency to patch.
 */
import { lookup as dnsLookup } from 'node:dns/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import * as net from 'node:net';
import type { Duplex } from 'node:stream';
import * as tls from 'node:tls';
import {
  API_KEY_HEADER,
  authority,
  bareHost,
  formatCertDate,
  formatIssuer,
  type Certificate,
  type ConnectOutcome,
  type DnsOutcome,
  type HttpOutcome,
  type NetError,
  type Network,
  type Target,
} from './plan.js';

const TIMEOUT_MS = 15_000;
/** The key check answers with a few hundred bytes; anything far bigger is not Eyes. */
const MAX_BODY_BYTES = 256 * 1024;

type Stage = NonNullable<NetError['stage']>;

/** An error that already says where it happened. Its message never holds the key: the key is only ever a header. */
class NetFailure extends Error {
  constructor(readonly netError: NetError) {
    super(netError.message);
  }
}

function failure(code: string, message: string, stage: Stage, proxyStatus?: number): NetFailure {
  return new NetFailure(proxyStatus ? { code, message, stage, proxyStatus } : { code, message, stage });
}

function toNetError(e: unknown, stage: Stage): NetError {
  if (e instanceof NetFailure) return e.netError;
  const err = e as NodeJS.ErrnoException | undefined;
  return { code: err?.code ?? 'ERROR', message: err?.message ?? String(e), stage };
}

function asFailure(e: unknown, stage: Stage): NetFailure {
  return e instanceof NetFailure ? e : new NetFailure(toNetError(e, stage));
}

const seconds = `${TIMEOUT_MS / 1000}s`;

// ---------------------------------------------------------------- sockets

function tcpConnect(host: string, port: number): Promise<Duplex> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(failure('ETIMEDOUT', `no connection after ${seconds}`, 'connect')));
    socket.once('connect', () => {
      socket.setTimeout(0);
      resolve(socket);
    });
    socket.once('error', (e) => reject(asFailure(e, 'connect')));
  });
}

/** Opens a tunnel to host:port through an HTTP(S) proxy with CONNECT, sending the proxy's login if its URL has one. */
function tunnel(proxyUrl: string, host: string, port: number): Promise<Duplex> {
  const proxy = new URL(proxyUrl);
  const secure = proxy.protocol === 'https:';
  const headers: http.OutgoingHttpHeaders = { Host: authority(host, port) };
  if (proxy.username || proxy.password) {
    const login = `${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`;
    headers['Proxy-Authorization'] = `Basic ${Buffer.from(login).toString('base64')}`;
  }
  return new Promise((resolve, reject) => {
    const req = (secure ? https : http).request({
      host: bareHost(proxy.hostname),
      port: Number(proxy.port) || (secure ? 443 : 80),
      method: 'CONNECT',
      path: authority(host, port),
      headers,
      agent: false,
      timeout: TIMEOUT_MS,
    });
    req.once('connect', (res: http.IncomingMessage, socket: Duplex, head: Buffer) => {
      (socket as net.Socket).setTimeout?.(0);
      if (res.statusCode === 200) {
        if (head.length) socket.unshift(head);
        resolve(socket);
      } else {
        socket.destroy();
        const status = res.statusCode ?? 0;
        reject(failure(`PROXY_HTTP_${status}`, `the proxy answered HTTP ${status}`, 'proxy', status));
      }
    });
    req.once('timeout', () => req.destroy(failure('ETIMEDOUT', `the proxy didn't answer within ${seconds}`, 'proxy')));
    req.once('error', (e) => reject(asFailure(e, 'proxy')));
    req.end();
  });
}

function openRaw(target: Target, proxyUrl?: string): Promise<Duplex> {
  return proxyUrl ? tunnel(proxyUrl, target.host, target.port) : tcpConnect(target.host, target.port);
}

/** TLS over an open socket. With `verify` false it finishes the handshake even for an untrusted certificate, so it can be read. */
function handshake(raw: Duplex, host: string, verify: boolean): Promise<tls.TLSSocket> {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({
      socket: raw,
      host,
      servername: net.isIP(host) ? undefined : host,
      rejectUnauthorized: verify,
      ALPNProtocols: ['http/1.1'],
    });
    socket.setTimeout(TIMEOUT_MS, () => socket.destroy(failure('ETIMEDOUT', `the TLS handshake took longer than ${seconds}`, 'tls')));
    socket.once('secureConnect', () => {
      socket.setTimeout(0);
      resolve(socket);
    });
    socket.once('error', (e) => {
      raw.destroy();
      reject(asFailure(e, 'tls'));
    });
  });
}

function describeCertificate(socket: tls.TLSSocket): Certificate {
  const cert = socket.getPeerCertificate();
  const reason: unknown = socket.authorizationError;
  const trustError =
    socket.authorized
      ? undefined
      : typeof reason === 'string'
        ? reason
        : ((reason as NodeJS.ErrnoException | undefined)?.code ?? (reason as Error | undefined)?.message ?? 'UNKNOWN');
  return {
    issuer: formatIssuer(cert?.issuer as unknown as Record<string, unknown> | undefined),
    validTo: formatCertDate(cert?.valid_to),
    trusted: socket.authorized,
    ...(trustError ? { trustError } : {}),
  };
}

// ---------------------------------------------------------------- the three calls

async function lookup(host: string): Promise<DnsOutcome> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(failure('ETIMEDOUT', `no DNS answer within ${seconds}`, 'connect')), TIMEOUT_MS);
  });
  try {
    const found = await Promise.race([dnsLookup(host, { all: true }), timeout]);
    return { ok: true, addresses: [...new Set(found.map((a) => a.address))] };
  } catch (e) {
    return { ok: false, error: toNetError(e, 'connect') };
  } finally {
    clearTimeout(timer);
  }
}

async function connect(target: Target, proxyUrl?: string): Promise<ConnectOutcome> {
  let socket: Duplex | undefined;
  try {
    socket = await openRaw(target, proxyUrl);
    if (!target.secure) return { ok: true };
    const secured = await handshake(socket, target.host, false);
    socket = secured;
    return { ok: true, cert: describeCertificate(secured) };
  } catch (e) {
    return { ok: false, error: toNetError(e, 'connect') };
  } finally {
    socket?.destroy();
  }
}

/** Reads the answer, giving up past MAX_BODY_BYTES. Returns undefined when it was too big. */
function readCapped(res: http.IncomingMessage): Promise<string | undefined> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    res.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        res.destroy();
        resolve(undefined);
      } else chunks.push(chunk);
    });
    res.once('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    res.once('error', (e) => reject(asFailure(e, 'http')));
  });
}

function parseJson(text: string | undefined): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** One GET, with the key in the X-Eyes-Api-Key header (never in the URL). Rejects certificates Node doesn't trust. */
async function get(url: string, apiKey: string | undefined, proxyUrl?: string): Promise<HttpOutcome> {
  const u = new URL(url);
  const secure = u.protocol === 'https:';
  const host = bareHost(u.hostname);
  const port = u.port ? Number(u.port) : secure ? 443 : 80;
  let socket: Duplex | undefined;
  try {
    const raw = await openRaw({ host, port, secure }, proxyUrl);
    socket = raw;
    const conn: Duplex = secure ? await handshake(raw, host, true) : raw;
    socket = conn;

    const headers: http.OutgoingHttpHeaders = {
      Host: u.port ? authority(host, port) : host.includes(':') ? `[${host}]` : host,
      Accept: 'application/json',
      'User-Agent': 'eyes-doctor',
      Connection: 'close',
    };
    if (apiKey) headers[API_KEY_HEADER] = apiKey;

    const res = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const req = http.request({ host, port, method: 'GET', path: u.pathname + u.search, headers, createConnection: () => conn });
      req.setTimeout(TIMEOUT_MS, () => req.destroy(failure('ETIMEDOUT', `no answer within ${seconds}`, 'http')));
      req.once('response', resolve);
      req.once('error', (e) => reject(asFailure(e, 'http')));
      req.end();
    });
    const contentType = res.headers['content-type'];
    const body = await readCapped(res);
    return {
      ok: true,
      status: res.statusCode ?? 0,
      ...(contentType ? { contentType } : {}),
      json: parseJson(body),
    };
  } catch (e) {
    return { ok: false, error: toNetError(e, 'http') };
  } finally {
    socket?.destroy();
  }
}

export const realNetwork: Network = { lookup, connect, get };
