/**
 * A fake network for tests: every call is recorded, and each answer can be swapped per test. The defaults describe a
 * healthy machine talking to an invented server. Only imported by *.test.ts files.
 */
import type { ConnectOutcome, DnsOutcome, HttpOutcome, Network, Target } from './plan.js';

export const FAKE_KEY = 'fake-key-0001WXYZ';
export const FAKE_SERVER = 'https://eyes.example.com';
export const FAKE_PROXY = 'http://proxy.example.com:8080';

export const trusted: ConnectOutcome = {
  ok: true,
  cert: { issuer: 'Example Issuing CA 1 (Example Trust)', validTo: '2027-03-01', trusted: true },
};
export const untrusted: ConnectOutcome = {
  ok: true,
  cert: {
    issuer: 'Example Inspection Root (Example Corp)',
    validTo: '2027-03-01',
    trusted: false,
    trustError: 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  },
};
export const refused: ConnectOutcome = { ok: false, error: { code: 'ECONNREFUSED', message: 'connect ECONNREFUSED', stage: 'connect' } };
export const keyAccepted: HttpOutcome = { ok: true, status: 200, contentType: 'application/json', json: { permissions: ['execute', 'read'] } };

export interface FakeCalls {
  lookup: string[];
  connect: { target: Target; proxyUrl?: string }[];
  get: { url: string; apiKey?: string; proxyUrl?: string }[];
}

export interface FakeAnswers {
  dns?: DnsOutcome;
  direct?: ConnectOutcome;
  viaProxy?: ConnectOutcome;
  http?: HttpOutcome;
}

export function fakeNetwork(answers: FakeAnswers = {}): Network & { calls: FakeCalls } {
  const calls: FakeCalls = { lookup: [], connect: [], get: [] };
  return {
    calls,
    async lookup(host) {
      calls.lookup.push(host);
      return answers.dns ?? { ok: true, addresses: ['192.0.2.10'] };
    },
    async connect(target, proxyUrl) {
      calls.connect.push(proxyUrl ? { target, proxyUrl } : { target });
      return (proxyUrl ? answers.viaProxy : answers.direct) ?? trusted;
    },
    async get(url, apiKey, proxyUrl) {
      calls.get.push({ url, ...(apiKey ? { apiKey } : {}), ...(proxyUrl ? { proxyUrl } : {}) });
      return answers.http ?? keyAccepted;
    },
  };
}

/** A network that fails the test if anything calls it. */
export const noNetwork: Network = {
  lookup: () => Promise.reject(new Error('network called during a dry run')),
  connect: () => Promise.reject(new Error('network called during a dry run')),
  get: () => Promise.reject(new Error('network called during a dry run')),
};
