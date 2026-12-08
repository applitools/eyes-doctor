import { describe, expect, it } from 'vitest';
import { resolveSettings, type CheckResult, type Settings } from './plan.js';
import { runChecks } from './run.js';
import { FAKE_KEY, FAKE_PROXY, FAKE_SERVER, fakeNetwork, refused, trusted, untrusted } from './testing.js';

function settings(env: Record<string, string> = {}): Settings {
  const r = resolveSettings({}, { APPLITOOLS_SERVER_URL: FAKE_SERVER, APPLITOOLS_API_KEY: FAKE_KEY, ...env });
  if ('error' in r) throw new Error(r.error);
  return r.settings;
}

const byId = (results: CheckResult[]) => Object.fromEntries(results.map((r) => [r.id, r]));
const statuses = (results: CheckResult[]) => results.map((r) => `${r.id}:${r.status}`);

describe('runChecks', () => {
  it('passes everything on a healthy machine, sending the key only to the key check', async () => {
    const net = fakeNetwork();
    const results = await runChecks(settings(), net);
    expect(statuses(results)).toEqual(['dns:pass', 'tls:pass', 'proxy:skip', 'server:pass', 'key:pass']);
    const r = byId(results);
    expect(r.dns?.found).toContain('192.0.2.10');
    expect(r.tls?.found).toContain('Example Issuing CA 1');
    expect(r.tls?.found).toContain('2027-03-01');
    expect(r.key?.found).toContain('execute');
    expect(net.calls.get).toEqual([{ url: `${FAKE_SERVER}/api/v1/auth/api-key-validation`, apiKey: FAKE_KEY }]);
    expect(JSON.stringify(results)).not.toContain(FAKE_KEY);
  });

  it('skips everything after a DNS failure', async () => {
    const net = fakeNetwork({ dns: { ok: false, error: { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' } } });
    const results = await runChecks(settings(), net);
    expect(statuses(results)).toEqual(['dns:fail', 'tls:skip', 'proxy:skip', 'server:skip', 'key:skip']);
    expect(byId(results).dns?.fix).toBeTruthy();
    expect(net.calls.connect).toEqual([]);
    expect(net.calls.get).toEqual([]);
  });

  it('reports a TLS error with the NODE_EXTRA_CA_CERTS fix and skips the server', async () => {
    const net = fakeNetwork({ direct: untrusted });
    const results = await runChecks(settings(), net);
    expect(statuses(results)).toEqual(['dns:pass', 'tls:fail', 'proxy:skip', 'server:skip', 'key:skip']);
    const tls = byId(results).tls;
    expect(tls?.found).toContain('unable to get local issuer certificate');
    expect(tls?.found).toContain('Example Inspection Root');
    expect(tls?.fix).toContain('NODE_EXTRA_CA_CERTS');
    expect(net.calls.get).toEqual([]);
  });

  it('reports a blocked port with a firewall or proxy fix', async () => {
    const results = await runChecks(settings(), fakeNetwork({ direct: refused }));
    const tls = byId(results).tls;
    expect(tls?.status).toBe('fail');
    expect(tls?.found).toContain('ECONNREFUSED');
    expect(tls?.fix).toContain('HTTPS_PROXY');
  });

  it('passes when the proxy works and direct does not, and sends the key check through the proxy', async () => {
    const net = fakeNetwork({
      dns: { ok: false, error: { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND' } },
      direct: refused,
      viaProxy: trusted,
    });
    const results = await runChecks(settings({ HTTPS_PROXY: FAKE_PROXY }), net);
    expect(statuses(results)).toEqual(['dns:skip', 'tls:pass', 'proxy:pass', 'server:pass', 'key:pass']);
    const r = byId(results);
    expect(r.dns?.found).toContain('the proxy looks it up');
    expect(r.tls?.found).toContain('through the proxy');
    expect(r.proxy?.found).toContain('works through http://proxy.example.com:8080, not directly (ECONNREFUSED)');
    expect(r.server?.found).toContain('through the proxy');
    expect(net.calls.get[0]?.proxyUrl).toBe(`${FAKE_PROXY}/`);
    // TLS through the proxy is reused by the Proxy check: one connection each way.
    expect(net.calls.connect.filter((c) => c.proxyUrl)).toHaveLength(1);
    expect(net.calls.connect.filter((c) => !c.proxyUrl)).toHaveLength(1);
  });

  it('fails the proxy when only direct works, and still checks the server directly', async () => {
    const proxyDown = { ok: false as const, error: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED', stage: 'proxy' as const } };
    const net = fakeNetwork({ viaProxy: proxyDown, direct: trusted });
    const results = await runChecks(settings({ HTTPS_PROXY: FAKE_PROXY }), net);
    expect(statuses(results)).toEqual(['dns:pass', 'tls:fail', 'proxy:fail', 'server:pass', 'key:pass']);
    const proxy = byId(results).proxy;
    expect(proxy?.found).toContain('works directly but not through');
    expect(proxy?.fix).toContain('or unset it');
    expect(net.calls.get[0]?.proxyUrl).toBeUndefined();
  });

  it('asks for the proxy login when the proxy answers 407', async () => {
    const needsLogin = {
      ok: false as const,
      error: { code: 'PROXY_HTTP_407', message: 'the proxy answered HTTP 407', stage: 'proxy' as const, proxyStatus: 407 },
    };
    const results = await runChecks(settings({ HTTPS_PROXY: FAKE_PROXY }), fakeNetwork({ viaProxy: needsLogin, direct: refused }));
    expect(statuses(results)).toEqual(['dns:pass', 'tls:fail', 'proxy:fail', 'server:skip', 'key:skip']);
    expect(byId(results).proxy?.fix).toContain('http://user:password@host:port');
  });

  it('reports a TLS-inspecting proxy through the proxy route', async () => {
    const results = await runChecks(settings({ HTTPS_PROXY: FAKE_PROXY }), fakeNetwork({ viaProxy: untrusted, direct: refused }));
    const r = byId(results);
    expect(r.tls?.status).toBe('fail');
    expect(r.tls?.fix).toContain('NODE_EXTRA_CA_CERTS');
    expect(r.proxy?.fix).toContain('NODE_EXTRA_CA_CERTS');
    expect(r.server?.status).toBe('skip');
  });

  it('fails a rejected key', async () => {
    const results = await runChecks(settings(), fakeNetwork({ http: { ok: true, status: 401, contentType: 'application/json' } }));
    expect(statuses(results)).toEqual(['dns:pass', 'tls:pass', 'proxy:skip', 'server:pass', 'key:fail']);
    const key = byId(results).key;
    expect(key?.found).toBe('Eyes rejected the key ending in WXYZ (HTTP 401).');
    expect(key?.fix).toContain('APPLITOOLS_SERVER_URL');
  });

  it('fails a key without execute permission', async () => {
    const readOnly = { ok: true as const, status: 200, contentType: 'application/json', json: { permissions: ['read'] } };
    const key = byId(await runChecks(settings(), fakeNetwork({ http: readOnly }))).key;
    expect(key?.status).toBe('fail');
    expect(key?.found).toContain('only has read permission');
    expect(key?.fix).toContain('execute permission');
  });

  it('accepts a key when Eyes lists no permissions, like the GitHub Action does', async () => {
    const plain = { ok: true as const, status: 200, contentType: 'application/json', json: {} };
    const key = byId(await runChecks(settings(), fakeNetwork({ http: plain }))).key;
    expect(key?.status).toBe('pass');
    expect(key?.found).toBe('Eyes accepts the key ending in WXYZ.');
  });

  it('fails the key check when no key is set, after checking the server without one', async () => {
    const net = fakeNetwork({ http: { ok: true, status: 401 } });
    const r = resolveSettings({}, { APPLITOOLS_SERVER_URL: FAKE_SERVER });
    if ('error' in r) throw new Error(r.error);
    const results = await runChecks(r.settings, net);
    expect(statuses(results)).toEqual(['dns:pass', 'tls:pass', 'proxy:skip', 'server:pass', 'key:fail']);
    expect(byId(results).key?.found).toBe('APPLITOOLS_API_KEY is not set.');
    expect(net.calls.get[0]?.apiKey).toBeUndefined();
  });

  it('fails a server that is not Eyes and skips the key', async () => {
    const html = { ok: true as const, status: 200, contentType: 'text/html' };
    let results = await runChecks(settings(), fakeNetwork({ http: html }));
    expect(statuses(results).slice(3)).toEqual(['server:fail', 'key:skip']);
    expect(byId(results).server?.found).toContain('text/html');

    results = await runChecks(settings(), fakeNetwork({ http: { ok: true, status: 404 } }));
    expect(byId(results).server?.found).toContain('HTTP 404');

    results = await runChecks(settings(), fakeNetwork({ http: { ok: true, status: 503 } }));
    expect(byId(results).server?.fix).toContain('Try again');

    results = await runChecks(settings(), fakeNetwork({ http: { ok: false, error: { code: 'ETIMEDOUT', message: 'no answer', stage: 'http' } } }));
    expect(byId(results).server?.found).toContain('ETIMEDOUT');
  });

  it('skips TLS for an http server and still checks the key', async () => {
    const r = resolveSettings({ serverUrl: 'http://eyes.example.com:8080' }, { APPLITOOLS_API_KEY: FAKE_KEY });
    if ('error' in r) throw new Error(r.error);
    const net = fakeNetwork();
    const results = await runChecks(r.settings, net);
    expect(statuses(results)).toEqual(['dns:pass', 'tls:skip', 'proxy:skip', 'server:pass', 'key:pass']);
    expect(net.calls.connect).toEqual([]);
  });
});
