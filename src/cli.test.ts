import { describe, expect, it } from 'vitest';
import { main } from './cli.js';
import type { Network } from './plan.js';
import { FAKE_KEY, FAKE_SERVER, fakeNetwork, noNetwork, untrusted } from './testing.js';

const ENV = { APPLITOOLS_SERVER_URL: FAKE_SERVER, APPLITOOLS_API_KEY: FAKE_KEY };

async function run(argv: string[], env: NodeJS.ProcessEnv = ENV, network: Network = fakeNetwork()) {
  const lines: string[] = [];
  const code = await main(argv, env, (l) => lines.push(l), { network, columns: 120 });
  return { code, text: lines.join('\n') };
}

describe('cli', () => {
  it('prints usage for --help', async () => {
    const { code, text } = await run(['--help']);
    expect(code).toBe(0);
    expect(text).toContain('Usage: eyes-doctor');
  });

  it('prints a table and exits 0 when everything passes', async () => {
    const { code, text } = await run([]);
    expect(code).toBe(0);
    expect(text).toContain('eyes-doctor: checking https://eyes.example.com (key ending in WXYZ, no proxy)');
    expect(text).toMatch(/✅ {2}DNS/);
    expect(text).toMatch(/⏭️ {2}Proxy/);
    expect(text).toMatch(/✅ {2}Key/);
    expect(text).toContain('No problems found');
    expect(text).not.toContain(FAKE_KEY);
  });

  it('exits 1 and shows the fix when a check fails', async () => {
    const { code, text } = await run([], ENV, fakeNetwork({ direct: untrusted }));
    expect(code).toBe(1);
    expect(text).toMatch(/❌ {2}TLS/);
    expect(text).toContain('NODE_EXTRA_CA_CERTS');
    expect(text).toContain('1 problem found');
  });

  it('prints the same results as JSON, without the key', async () => {
    const { code, text } = await run(['--json'], ENV, fakeNetwork({ http: { ok: true, status: 401 } }));
    expect(code).toBe(1);
    const report = JSON.parse(text);
    expect(report).toMatchObject({ tool: 'eyes-doctor', serverUrl: FAKE_SERVER, apiKeySet: true, apiKeyEnding: 'WXYZ', proxy: null, ok: false });
    expect(report.checks.map((c: { id: string; status: string }) => `${c.id}:${c.status}`)).toEqual([
      'dns:pass',
      'tls:pass',
      'proxy:skip',
      'server:pass',
      'key:fail',
    ]);
    expect(report.checks[4].fix).toBeTruthy();
    expect(text).not.toContain(FAKE_KEY);
  });

  it('--server-url overrides APPLITOOLS_SERVER_URL', async () => {
    const net = fakeNetwork();
    const lines: string[] = [];
    await main(['--server-url', 'https://other.example.com'], ENV, (l) => lines.push(l), { network: net });
    expect(net.calls.lookup).toEqual(['other.example.com']);
    expect(net.calls.get[0]?.url).toBe('https://other.example.com/api/v1/auth/api-key-validation');
  });

  it('--dry-run lists the checks and makes no network calls', async () => {
    const { code, text } = await run(['--dry-run'], ENV, noNetwork);
    expect(code).toBe(0);
    expect(text).toContain('Nothing was sent');
    for (const name of ['1. DNS', '2. TLS', '3. Proxy', '4. Server', '5. Key']) expect(text).toContain(name);
    expect(text).toContain('GET https://eyes.example.com/api/v1/auth/api-key-validation');
    expect(text).not.toContain(FAKE_KEY);
  });

  it('--dry-run --json lists the checks as JSON', async () => {
    const { code, text } = await run(['--dry-run', '--json'], ENV, noNetwork);
    expect(code).toBe(0);
    const plan = JSON.parse(text);
    expect(plan.dryRun).toBe(true);
    expect(plan.checks).toHaveLength(5);
    expect(text).not.toContain(FAKE_KEY);
  });

  it('refuses --api-key without repeating the value', async () => {
    for (const argv of [['--api-key', FAKE_KEY], [`--api-key=${FAKE_KEY}`]]) {
      const { code, text } = await run(argv, {}, noNetwork);
      expect(code).toBe(1);
      expect(text).toContain('APPLITOOLS_API_KEY');
      expect(text).not.toContain(FAKE_KEY);
    }
  });

  it('does not repeat a stray argument, which could be a pasted key', async () => {
    const { code, text } = await run([FAKE_KEY], ENV, noNetwork);
    expect(code).toBe(1);
    expect(text).toContain('takes no arguments');
    expect(text).not.toContain(FAKE_KEY);
  });

  it('stops with a clear message for a bad server URL', async () => {
    const { code, text } = await run(['--server-url', 'eyes.example.com'], ENV, noNetwork);
    expect(code).toBe(1);
    expect(text).toContain('--server-url is not a URL');
  });
});
