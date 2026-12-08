import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SERVER_URL,
  certFix,
  formatCertDate,
  formatIssuer,
  keyEnding,
  permissionsOf,
  planChecks,
  renderTable,
  resolveSettings,
  trustText,
  wrap,
  type CheckResult,
  type Settings,
} from './plan.js';

// Invented values only.
const KEY = 'fake-key-0001WXYZ';

function settings(env: Record<string, string> = {}, serverUrl?: string): Settings {
  const r = resolveSettings({ serverUrl }, env);
  if ('error' in r) throw new Error(r.error);
  return r.settings;
}

describe('resolveSettings', () => {
  it('defaults to the public cloud on 443', () => {
    const s = settings();
    expect(s.serverUrl).toBe(DEFAULT_SERVER_URL);
    expect(s).toMatchObject({ host: 'eyesapi.applitools.com', port: 443, secure: true });
    expect(s.apiKey).toBeUndefined();
    expect(s.proxy).toBeUndefined();
  });

  it('takes the server from the env, and --server-url over the env', () => {
    expect(settings({ APPLITOOLS_SERVER_URL: 'https://eyes.example.com/' }).serverUrl).toBe('https://eyes.example.com');
    expect(settings({ APPLITOOLS_SERVER_URL: 'https://eyes.example.com' }, 'https://other.example.com:8443').serverUrl).toBe(
      'https://other.example.com:8443',
    );
  });

  it('reads the port, http and IPv6 hosts', () => {
    expect(settings({}, 'https://eyes.example.com:8443')).toMatchObject({ host: 'eyes.example.com', port: 8443 });
    expect(settings({}, 'http://eyes.example.com')).toMatchObject({ port: 80, secure: false });
    expect(settings({}, 'https://[::1]:9443')).toMatchObject({ host: '::1', port: 9443 });
  });

  it('drops a login from the server URL', () => {
    expect(settings({}, 'https://user:pw@eyes.example.com').serverUrl).toBe('https://eyes.example.com');
  });

  it('rejects a server URL that is not http(s)', () => {
    expect(resolveSettings({ serverUrl: 'eyes.example.com' }, {})).toHaveProperty('error');
    expect(resolveSettings({ serverUrl: 'ftp://eyes.example.com' }, {})).toHaveProperty('error');
  });

  it('reads HTTPS_PROXY or https_proxy, adds http:// to a bare host and never shows the login', () => {
    const s = settings({ HTTPS_PROXY: 'http://alice:s3cret@proxy.example.com:8080' });
    expect(s.proxy?.display).toBe('http://proxy.example.com:8080 (with a login)');
    expect(s.proxy?.display).not.toContain('s3cret');
    expect(s.proxy?.url).toContain('alice:s3cret');
    expect(settings({ https_proxy: 'proxy.example.com:3128' }).proxy).toMatchObject({
      display: 'http://proxy.example.com:3128',
      source: 'https_proxy',
    });
  });

  it('rejects a proxy that is not http(s)', () => {
    expect(resolveSettings({}, { HTTPS_PROXY: 'socks5://proxy.example.com:1080' })).toHaveProperty('error');
  });
});

describe('keyEnding', () => {
  it('shows only the last four characters, and nothing of a short value', () => {
    expect(keyEnding(KEY)).toBe('WXYZ');
    expect(keyEnding('short')).toBeUndefined();
    expect(keyEnding(undefined)).toBeUndefined();
  });
});

describe('planChecks', () => {
  it('lists all five checks and what each would do, showing only the key ending', () => {
    const plan = planChecks(settings({ APPLITOOLS_API_KEY: KEY }));
    expect(plan.map((c) => c.name)).toEqual(['DNS', 'TLS', 'Proxy', 'Server', 'Key']);
    expect(plan[1]?.action).toContain('eyesapi.applitools.com:443');
    expect(plan[2]?.action).toContain('HTTPS_PROXY is not set');
    expect(plan[3]?.action).toContain('/api/v1/auth/api-key-validation');
    expect(plan[3]?.action).toContain('WXYZ');
    expect(JSON.stringify(plan)).not.toContain(KEY);
  });

  it('says TLS goes through the proxy when one is set', () => {
    const plan = planChecks(settings({ HTTPS_PROXY: 'http://proxy.example.com:8080' }));
    expect(plan[1]?.action).toContain('through the proxy http://proxy.example.com:8080');
    expect(plan[2]?.action).toContain('directly and through');
  });
});

describe('certificate wording', () => {
  it('turns Node codes into the messages people search for', () => {
    expect(trustText('UNABLE_TO_GET_ISSUER_CERT_LOCALLY')).toBe('unable to get local issuer certificate');
    expect(trustText('SOMETHING_NEW')).toBe('SOMETHING_NEW');
  });

  it('points an unknown CA at NODE_EXTRA_CA_CERTS', () => {
    const s = settings();
    expect(certFix(s, 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY')).toContain('NODE_EXTRA_CA_CERTS');
    expect(certFix(s, 'SELF_SIGNED_CERT_IN_CHAIN')).toContain('NODE_EXTRA_CA_CERTS');
    expect(certFix(s, 'CERT_HAS_EXPIRED')).toContain('date and time');
  });

  it('formats the issuer and expiry date', () => {
    expect(formatIssuer({ CN: 'Example Issuing CA 1', O: 'Example Trust' })).toBe('Example Issuing CA 1 (Example Trust)');
    expect(formatIssuer({ O: 'Example Trust' })).toBe('Example Trust');
    expect(formatIssuer(undefined)).toBe('an unknown issuer');
    expect(formatCertDate('Mar  1 12:00:00 2027 GMT')).toBe('2027-03-01');
    expect(formatCertDate('not a date')).toBe('not a date');
  });
});

describe('permissionsOf', () => {
  it('reads the permissions list and ignores anything else', () => {
    expect(permissionsOf({ permissions: ['execute', 'read'] })).toEqual(['execute', 'read']);
    expect(permissionsOf({})).toEqual([]);
    expect(permissionsOf('nope')).toEqual([]);
  });
});

describe('output', () => {
  it('wraps words and breaks words longer than a line', () => {
    expect(wrap('one two three', 7)).toEqual(['one two', 'three']);
    expect(wrap('abcdefghij', 4)).toEqual(['abcd', 'efgh', 'ij']);
  });

  it('renders one row per check, with the fix beside a failure', () => {
    const results: CheckResult[] = [
      { id: 'dns', name: 'DNS', status: 'pass', found: 'eyes.example.com resolves to 192.0.2.10.' },
      { id: 'tls', name: 'TLS', status: 'fail', found: 'Node does not trust the certificate.', fix: 'Set NODE_EXTRA_CA_CERTS.' },
      { id: 'proxy', name: 'Proxy', status: 'skip', found: 'HTTPS_PROXY is not set.' },
    ];
    const lines = renderTable(results, 100).split('\n');
    expect(lines[0]).toMatch(/Check\s+Found\s+Fix/);
    expect(lines.find((l) => l.includes('DNS'))).toMatch(/^✅ {2}DNS/);
    expect(lines.find((l) => l.includes('TLS'))).toMatch(/^❌ {2}TLS .*Set NODE_EXTRA_CA_CERTS\./);
    expect(lines.find((l) => l.includes('Proxy'))).toMatch(/^⏭️ {2}Proxy/);
    expect(Math.max(...lines.map((l) => l.length))).toBeLessThanOrEqual(100);
  });
});
