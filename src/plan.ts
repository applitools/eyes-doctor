/**
 * Everything eyes-doctor decides, with no I/O: the settings a run uses, which checks run, what is skipped after a
 * failure, and the wording of each result and fix. Network calls live in process.ts; run.ts wires the two together.
 */

export const DEFAULT_SERVER_URL = 'https://eyesapi.applitools.com';
export const KEY_VALIDATION_PATH = '/api/v1/auth/api-key-validation';
export const API_KEY_HEADER = 'X-Eyes-Api-Key';

export type CheckId = 'dns' | 'tls' | 'proxy' | 'server' | 'key';
export type Status = 'pass' | 'fail' | 'skip';
export type Route = 'direct' | 'proxy';

export const CHECK_IDS: CheckId[] = ['dns', 'tls', 'proxy', 'server', 'key'];
export const CHECK_NAMES: Record<CheckId, string> = { dns: 'DNS', tls: 'TLS', proxy: 'Proxy', server: 'Server', key: 'Key' };

export interface CheckResult {
  id: CheckId;
  name: string;
  status: Status;
  /** What the check found, in one line. */
  found: string;
  /** For a failure: the fix, in one plain sentence. */
  fix?: string;
}

export interface ProxySetting {
  /** The full proxy URL, login included. Used to connect; never printed. */
  url: string;
  /** The proxy without its login, safe to print. */
  display: string;
  /** The variable it came from. */
  source: 'HTTPS_PROXY' | 'https_proxy';
}

export interface Settings {
  /** Server URL without a trailing slash, query or login. */
  serverUrl: string;
  host: string;
  port: number;
  /** https, so there is a certificate to check. */
  secure: boolean;
  apiKey?: string;
  proxy?: ProxySetting;
}

// ---------------------------------------------------------------- what the network calls return

export interface NetError {
  code: string;
  message: string;
  /** Where it failed: reaching the proxy, connecting to the server, the TLS handshake, or the HTTP request. */
  stage?: 'proxy' | 'connect' | 'tls' | 'http';
  /** The proxy's HTTP status when it refused to open the tunnel. */
  proxyStatus?: number;
}

export interface Certificate {
  issuer: string;
  /** YYYY-MM-DD when it could be read. */
  validTo: string;
  /** Node trusts it (chain and hostname). */
  trusted: boolean;
  /** Node's reason when it doesn't, such as UNABLE_TO_GET_ISSUER_CERT_LOCALLY. */
  trustError?: string;
}

export type DnsOutcome = { ok: true; addresses: string[] } | { ok: false; error: NetError };
/** A connection to the server. `cert` is there for https servers. */
export type ConnectOutcome = { ok: true; cert?: Certificate } | { ok: false; error: NetError };
/** The answer to a GET. `json` is the parsed body when it was JSON; the body itself is never kept. */
export type HttpOutcome =
  | { ok: true; status: number; contentType?: string; json?: unknown }
  | { ok: false; error: NetError };

export interface Target {
  host: string;
  port: number;
  secure: boolean;
}

/** The network calls a run makes. process.ts has the real ones; tests pass fakes. */
export interface Network {
  lookup(host: string): Promise<DnsOutcome>;
  /** Opens a connection (and for https, a TLS handshake that reads the certificate without trusting it). */
  connect(target: Target, proxyUrl?: string): Promise<ConnectOutcome>;
  /** GET with the key in the X-Eyes-Api-Key header. Rejects untrusted certificates. */
  get(url: string, apiKey: string | undefined, proxyUrl?: string): Promise<HttpOutcome>;
}

// ---------------------------------------------------------------- settings

type Env = Record<string, string | undefined>;

/** Server URL from --server-url, then APPLITOOLS_SERVER_URL, then the public cloud. The key only ever comes from the env. */
export function resolveSettings(flags: { serverUrl?: string }, env: Env): { settings: Settings } | { error: string } {
  const fromFlag = flags.serverUrl?.trim();
  const fromEnv = env.APPLITOOLS_SERVER_URL?.trim();
  const raw = fromFlag || fromEnv || DEFAULT_SERVER_URL;
  const from = fromFlag ? '--server-url' : fromEnv ? 'APPLITOOLS_SERVER_URL' : 'The default server URL';

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { error: `${from} is not a URL. Use the full address, such as ${DEFAULT_SERVER_URL}.` };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { error: `${from} must start with https://, such as ${DEFAULT_SERVER_URL}.` };
  }
  url.username = '';
  url.password = '';
  url.search = '';
  url.hash = '';
  const secure = url.protocol === 'https:';

  const proxy = resolveProxy(env);
  if ('error' in proxy) return proxy;

  return {
    settings: {
      serverUrl: url.toString().replace(/\/+$/, ''),
      host: bareHost(url.hostname),
      port: url.port ? Number(url.port) : secure ? 443 : 80,
      secure,
      apiKey: env.APPLITOOLS_API_KEY?.trim() || undefined,
      proxy: proxy.proxy,
    },
  };
}

/** HTTPS_PROXY, or https_proxy. A bare host:port is taken as http://host:port, as most tools do. */
export function resolveProxy(env: Env): { proxy?: ProxySetting } | { error: string } {
  const source = env.HTTPS_PROXY?.trim() ? 'HTTPS_PROXY' : env.https_proxy?.trim() ? 'https_proxy' : undefined;
  if (!source) return {};
  const raw = (env[source] ?? '').trim();
  let url: URL;
  try {
    url = new URL(raw.includes('://') ? raw : `http://${raw}`);
  } catch {
    return { error: `${source} is not a proxy address. Use the form http://proxy.example.com:8080.` };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { error: `${source} must be an http:// or https:// proxy address, such as http://proxy.example.com:8080.` };
  }
  const login = url.username || url.password ? ' (with a login)' : '';
  return { proxy: { url: url.toString(), display: `${url.protocol}//${url.host}${login}`, source } };
}

/** "[::1]" -> "::1". URL keeps the brackets on IPv6 hosts; sockets want them off. */
export function bareHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '');
}

/** host:port, with brackets around an IPv6 address. */
export function authority(host: string, port: number): string {
  return `${host.includes(':') ? `[${host}]` : host}:${port}`;
}

/** The last four characters of the key: all eyes-doctor ever shows of it. Short values show nothing. */
export function keyEnding(apiKey: string | undefined): string | undefined {
  return apiKey && apiKey.length > 8 ? apiKey.slice(-4) : undefined;
}

function keyLabel(s: Settings): string {
  const end = keyEnding(s.apiKey);
  return end ? `the key ending in ${end}` : 'the key';
}

// ---------------------------------------------------------------- the plan (--dry-run)

export interface PlannedCheck {
  id: CheckId;
  name: string;
  /** What a real run does for this check, or why it won't run. */
  action: string;
}

/** What a real run does, check by check. --dry-run prints this and makes no network calls. */
export function planChecks(s: Settings): PlannedCheck[] {
  const hp = authority(s.host, s.port);
  const through = s.proxy ? ` through the proxy ${s.proxy.display}` : '';
  const end = keyEnding(s.apiKey);
  const actions: Record<CheckId, string> = {
    dns: `Look up ${s.host}.`,
    tls: s.secure
      ? `Connect to ${hp}${through} and read its certificate.`
      : `Not run: ${s.serverUrl} uses http, so there is no certificate.`,
    proxy: s.proxy
      ? `Connect to ${hp} directly and through ${s.proxy.display} (from ${s.proxy.source}), and say which works.`
      : 'Not run: HTTPS_PROXY is not set.',
    server:
      `GET ${s.serverUrl}${KEY_VALIDATION_PATH}` +
      (s.apiKey
        ? `, sending ${end ? `the key ending in ${end}` : 'the key'} in the ${API_KEY_HEADER} header.`
        : ' without a key (APPLITOOLS_API_KEY is not set).'),
    key: 'Read from that answer whether Eyes accepts the key and whether it has execute permission.',
  };
  return CHECK_IDS.map((id) => ({ id, name: CHECK_NAMES[id], action: actions[id] }));
}

// ---------------------------------------------------------------- results

function result(id: CheckId, status: Status, found: string, fix?: string): CheckResult {
  return fix ? { id, name: CHECK_NAMES[id], status, found, fix } : { id, name: CHECK_NAMES[id], status, found };
}

export function skipped(id: CheckId, why: string): CheckResult {
  return result(id, 'skip', why);
}

/** A connection that worked and, for https, whose certificate Node trusts. */
export function works(o: ConnectOutcome | undefined): boolean {
  return !!o && o.ok && (!o.cert || o.cert.trusted);
}

export function dnsResult(s: Settings, o: DnsOutcome): CheckResult {
  if (o.ok) {
    const shown = o.addresses.slice(0, 4).join(', ');
    const more = o.addresses.length > 4 ? ` and ${o.addresses.length - 4} more` : '';
    return result('dns', 'pass', `${s.host} resolves to ${shown}${more}.`);
  }
  if (s.proxy) {
    return result('dns', 'skip', `${s.host} doesn't resolve on this machine (${o.error.code}). Not needed: the proxy looks it up.`);
  }
  return result(
    'dns',
    'fail',
    `${s.host} doesn't resolve (${o.error.code}).`,
    `Check the server URL for typos; if it's right, ask your network team why ${s.host} doesn't resolve on this machine.`,
  );
}

/** Why TLS won't run, or undefined when it will. With a proxy, TLS goes through it and doesn't need local DNS. */
export function tlsSkip(s: Settings, dns: CheckResult): string | undefined {
  if (!s.secure) return `${s.serverUrl} uses http, so there is no certificate to check.`;
  if (!s.proxy && dns.status === 'fail') return 'Skipped because DNS failed.';
  return undefined;
}

export function tlsResult(s: Settings, o: ConnectOutcome): CheckResult {
  const through = s.proxy ? ' through the proxy' : '';
  if (!o.ok) return result('tls', 'fail', connectFound(s, o.error, through), connectFix(s, o.error, false));
  const c = o.cert;
  if (!c) return result('tls', 'pass', `Connected to ${authority(s.host, s.port)}${through}.`);
  if (c.trusted) {
    return result('tls', 'pass', `Certificate issued by ${c.issuer}, expires ${c.validTo}${s.proxy ? ' (as seen through the proxy)' : ''}.`);
  }
  return result(
    'tls',
    'fail',
    `Node doesn't trust the certificate${through} (${trustText(c.trustError)}). It was issued by ${c.issuer}.`,
    certFix(s, c.trustError),
  );
}

const TRUST_TEXT: Record<string, string> = {
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'unable to get local issuer certificate',
  UNABLE_TO_GET_ISSUER_CERT: 'unable to get issuer certificate',
  SELF_SIGNED_CERT_IN_CHAIN: 'self-signed certificate in certificate chain',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'self-signed certificate',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'unable to verify the first certificate',
  CERT_HAS_EXPIRED: 'certificate has expired',
  CERT_NOT_YET_VALID: 'certificate is not yet valid',
  ERR_TLS_CERT_ALTNAME_INVALID: "the certificate doesn't match the host name",
};

/** Certificate problems that mean "Node doesn't know the CA": what a TLS-inspecting proxy causes. */
const UNKNOWN_CA = new Set([
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_GET_ISSUER_CERT',
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
]);

/** Node's reason as the readable message people search for: "unable to get local issuer certificate". */
export function trustText(code: string | undefined): string {
  if (!code) return 'unknown reason';
  return TRUST_TEXT[code] ?? code;
}

export function certFix(s: Settings, code: string | undefined): string {
  if (code && UNKNOWN_CA.has(code)) {
    return "Set NODE_EXTRA_CA_CERTS to the path of your company's root CA certificate (a PEM file your IT team can give you), then run again.";
  }
  if (code === 'CERT_HAS_EXPIRED' || code === 'CERT_NOT_YET_VALID') {
    return `Check this machine's date and time; if they're right, the certificate for ${s.host} needs renewing by whoever runs that server.`;
  }
  if (code === 'ERR_TLS_CERT_ALTNAME_INVALID') {
    return `Check the server URL; if it's right, something on the network (often a proxy) is answering for ${s.host} with another certificate.`;
  }
  return `Send this report to Applitools support (Node rejected the certificate: ${code ?? 'unknown reason'}).`;
}

function connectFound(s: Settings, e: NetError, through: string): string {
  const hp = authority(s.host, s.port);
  if (e.stage === 'proxy' && e.proxyStatus) return `The proxy refused to connect to ${hp} (HTTP ${e.proxyStatus}).`;
  if (e.stage === 'proxy') return `Couldn't reach the proxy ${s.proxy?.display ?? ''} (${e.code}).`;
  if (e.stage === 'tls') return `The TLS handshake with ${hp}${through} failed (${e.code}).`;
  return `Couldn't connect to ${hp}${through} (${e.code}).`;
}

/** `directWorks`: the server can be reached without the proxy, so unsetting it is a fix too. */
function connectFix(s: Settings, e: NetError, directWorks: boolean): string {
  const hp = authority(s.host, s.port);
  const source = s.proxy?.source ?? 'HTTPS_PROXY';
  if (e.stage === 'proxy' && e.proxyStatus === 407) {
    return `The proxy needs a login: put it in ${source} as http://user:password@host:port.`;
  }
  if (e.stage === 'proxy' && e.proxyStatus) return `Ask your network team to allow ${hp} through the proxy.`;
  if (e.stage === 'proxy') {
    return directWorks
      ? `Fix the host and port in ${source}, or unset it: this machine reaches Eyes without a proxy.`
      : `Check the host and port in ${source}: this machine can't reach that proxy.`;
  }
  if (e.stage === 'tls') {
    return `Something between this machine and ${s.host} (often a proxy or firewall) is breaking TLS; send this report to your network team or Applitools support.`;
  }
  if (s.proxy) return `Ask your network team to allow ${hp} from this machine.`;
  return `A firewall may be blocking ${hp}; if this machine has to use a proxy, set HTTPS_PROXY to it, such as http://proxy.example.com:8080.`;
}

/** A short reason for the Proxy row: "ECONNREFUSED", "the proxy answered HTTP 407", "unable to get local issuer certificate". */
function why(o: ConnectOutcome): string {
  if (!o.ok) return o.error.proxyStatus ? `the proxy answered HTTP ${o.error.proxyStatus}` : o.error.code;
  return trustText(o.cert?.trustError);
}

export function proxyResult(s: Settings, direct: ConnectOutcome, viaProxy: ConnectOutcome): CheckResult {
  const p = s.proxy;
  if (!p) return skipped('proxy', 'HTTPS_PROXY is not set.');
  const hp = authority(s.host, s.port);
  const okDirect = works(direct);
  const okProxy = works(viaProxy);
  if (okDirect && okProxy) return result('proxy', 'pass', `${hp} works directly and through ${p.display}.`);
  if (okProxy) return result('proxy', 'pass', `${hp} works through ${p.display}, not directly (${why(direct)}).`);
  const fix = viaProxy.ok ? certFix(s, viaProxy.cert?.trustError) : connectFix(s, viaProxy.error, okDirect);
  if (okDirect) return result('proxy', 'fail', `${hp} works directly but not through ${p.display} (${why(viaProxy)}).`, fix);
  return result('proxy', 'fail', `${hp} doesn't work directly (${why(direct)}) or through ${p.display} (${why(viaProxy)}).`, fix);
}

/**
 * Which way the Server and Key checks go. With a proxy set, through the proxy when it works (that's what the SDKs
 * use), otherwise directly. Without one, directly unless DNS or TLS failed.
 */
export function chooseRoute(
  s: Settings,
  r: { dns: CheckResult; tls: CheckResult; direct?: ConnectOutcome; viaProxy?: ConnectOutcome },
): { route: Route } | { skip: string } {
  if (s.proxy) {
    if (works(r.viaProxy)) return { route: 'proxy' };
    if (works(r.direct)) return { route: 'direct' };
    return { skip: "Skipped: the server can't be reached directly or through the proxy." };
  }
  if (r.dns.status === 'fail') return { skip: 'Skipped because DNS failed.' };
  if (r.tls.status === 'fail') return { skip: 'Skipped because TLS failed.' };
  return { route: 'direct' };
}

/** Eyes answered: JSON from the key check, or 401/403 for a missing or rejected key. */
function answersLikeEyes(o: HttpOutcome): boolean {
  if (!o.ok) return false;
  if (o.status === 401 || o.status === 403) return true;
  return o.status === 200 && isObject(o.json);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

export function serverResult(s: Settings, o: HttpOutcome, route: Route): CheckResult {
  const at = `${s.serverUrl}${route === 'proxy' ? ' (through the proxy)' : ''}`;
  if (!o.ok) {
    const fix =
      o.error.stage === 'proxy'
        ? connectFix(s, o.error, false)
        : 'Run again in a minute; if it keeps failing, send this report to Applitools support.';
    return result('server', 'fail', `No answer from ${at} (${o.error.code}).`, fix);
  }
  const st = o.status;
  if (answersLikeEyes(o)) {
    return result('server', 'pass', `${s.serverUrl} answers${route === 'proxy' ? ' through the proxy' : ''} (HTTP ${st}).`);
  }
  if (st >= 300 && st < 400) {
    return result('server', 'fail', `${at} redirects the key check (HTTP ${st}).`, `Set the server URL to your Eyes API address (for the public cloud, ${DEFAULT_SERVER_URL}).`);
  }
  if (st === 404) {
    return result('server', 'fail', `${at} has no key check (HTTP 404), so it's probably not an Eyes server.`, "Set APPLITOOLS_SERVER_URL (or --server-url) to your Eyes server's address.");
  }
  if (st >= 500) {
    return result('server', 'fail', `${at} answered with a server error (HTTP ${st}).`, 'Try again in a few minutes; if it keeps happening, contact Applitools support or whoever runs your Eyes server.');
  }
  if (st === 200) {
    return result('server', 'fail', `${at} answered HTTP 200 with ${o.contentType || 'no content type'}, not the JSON Eyes sends.`, 'Check the server URL; a proxy or login page may be answering instead of Eyes.');
  }
  return result('server', 'fail', `${at} answered HTTP ${st}.`, "Check the server URL; if it's right, send this report to Applitools support.");
}

/** The key's permissions from the key check's answer: ["execute", "read"]. Empty when Eyes didn't say. */
export function permissionsOf(json: unknown): string[] {
  return isObject(json) && Array.isArray(json.permissions) ? json.permissions.map(String) : [];
}

/** Same logic as keyInfo and the "Run key" check in applitools/eyes-github-action. */
export function keyResult(s: Settings, o: HttpOutcome): CheckResult {
  if (!s.apiKey) return result('key', 'fail', 'APPLITOOLS_API_KEY is not set.', 'Set APPLITOOLS_API_KEY to your Applitools API key, then run again.');
  if (!o.ok) return skipped('key', 'Skipped because the server check failed.');
  const k = keyLabel(s);
  if (o.status === 401 || o.status === 403) {
    return result(
      'key',
      'fail',
      `Eyes rejected ${k} (HTTP ${o.status}).`,
      "Check APPLITOOLS_API_KEY; a key only works on its own Eyes server, so a dedicated cloud or on-prem key also needs that server's APPLITOOLS_SERVER_URL.",
    );
  }
  const perms = permissionsOf(o.json);
  if (perms.length > 0 && !perms.includes('execute')) {
    return result('key', 'fail', `Eyes accepts ${k}, but it only has ${perms.join(', ')} permission.`, 'Use a key with execute permission: Eyes refuses test uploads from this one.');
  }
  return result('key', 'pass', perms.length > 0 ? `Eyes accepts ${k}. Permissions: ${perms.join(', ')}.` : `Eyes accepts ${k}.`);
}

// ---------------------------------------------------------------- certificate fields

/** "DigiCert Global G2 TLS RSA SHA256 2020 CA1 (DigiCert Inc)" from a certificate's issuer fields. */
export function formatIssuer(issuer: Record<string, unknown> | undefined): string {
  const one = (v: unknown) => (Array.isArray(v) ? v.map(String).join(', ') : typeof v === 'string' ? v : '');
  const cn = one(issuer?.CN);
  const o = one(issuer?.O);
  if (cn && o && !cn.includes(o)) return `${cn} (${o})`;
  return cn || o || 'an unknown issuer';
}

/** "Mar  1 12:00:00 2027 GMT" -> "2027-03-01". */
export function formatCertDate(raw: string | undefined): string {
  if (!raw) return 'an unknown date';
  const d = new Date(raw);
  return Number.isNaN(d.getTime()) ? raw : d.toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- output

export const ICONS: Record<Status, string> = { pass: '✅', fail: '❌', skip: '⏭️' };

export function failed(results: CheckResult[]): boolean {
  return results.some((r) => r.status === 'fail');
}

export function header(s: Settings): string {
  const end = keyEnding(s.apiKey);
  const key = s.apiKey ? (end ? `key ending in ${end}` : 'key set') : 'no key set';
  const proxy = s.proxy ? `proxy ${s.proxy.display}` : 'no proxy';
  return `eyes-doctor: checking ${s.serverUrl} (${key}, ${proxy})`;
}

export function renderPlan(s: Settings): string {
  const lines = planChecks(s).map((c, i) => `  ${i + 1}. ${c.name}: ${c.action}`);
  return [`${header(s)}`, 'Dry run: these are the checks a real run makes. Nothing was sent.', '', ...lines].join('\n');
}

/** Word-wraps to `width` columns, breaking words longer than a line (long URLs). */
export function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let line = '';
  for (let word of text.split(/\s+/).filter(Boolean)) {
    while (word.length > width) {
      if (line) {
        lines.push(line);
        line = '';
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!line) line = word;
    else if (line.length + 1 + word.length <= width) line += ` ${word}`;
    else {
      lines.push(line);
      line = word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

/**
 * The results as a table: icon, check, what it found, and the fix for a failure. Icons are two columns wide in
 * terminals, so the first column is two characters of padding.
 */
export function renderTable(results: CheckResult[], columns = 100): string {
  const width = Math.max(72, Math.min(columns, 160)) - 1;
  const nameW = 6;
  const lead = 2 + 2 + nameW + 2; // icon, gap, name, gap
  const hasFix = results.some((r) => r.fix);
  const foundW = hasFix ? Math.floor((width - lead - 2) * 0.5) : width - lead;
  const fixW = width - lead - 2 - foundW;

  const out = [`    ${'Check'.padEnd(nameW)}  ${hasFix ? `${'Found'.padEnd(foundW)}  Fix` : 'Found'}`];
  out.push(`    ${'-'.repeat(nameW)}  ${'-'.repeat(foundW)}${hasFix ? `  ${'-'.repeat(fixW)}` : ''}`);
  for (const r of results) {
    const found = wrap(r.found, foundW);
    const fix = r.fix ? wrap(r.fix, fixW) : [];
    const rows = Math.max(found.length, fix.length);
    for (let i = 0; i < rows; i++) {
      const left = i === 0 ? `${ICONS[r.status]}  ${r.name.padEnd(nameW)}  ` : ' '.repeat(lead);
      const f = found[i] ?? '';
      const x = fix[i] ?? '';
      out.push(`${left}${x ? `${f.padEnd(foundW)}  ${x}` : f}`.trimEnd());
    }
  }
  return out.join('\n');
}

export function summary(results: CheckResult[]): string {
  const n = results.filter((r) => r.status === 'fail').length;
  if (!n) return 'No problems found: this machine can reach Applitools Eyes and the key works.';
  return `${n} problem${n === 1 ? '' : 's'} found. Fix them from the top: later checks depend on earlier ones.`;
}

export interface ReportMeta {
  version: string;
  node: string;
  platform: string;
}

/** What --json prints, for attaching to a support ticket. Holds the key's last four characters at most. */
export function jsonReport(s: Settings, results: CheckResult[], meta: ReportMeta) {
  return {
    tool: 'eyes-doctor',
    ...meta,
    serverUrl: s.serverUrl,
    apiKeySet: !!s.apiKey,
    apiKeyEnding: keyEnding(s.apiKey) ?? null,
    proxy: s.proxy ? `${s.proxy.display} (from ${s.proxy.source})` : null,
    ok: !failed(results),
    checks: results,
  };
}

export function jsonPlan(s: Settings, meta: ReportMeta) {
  return {
    tool: 'eyes-doctor',
    ...meta,
    dryRun: true,
    serverUrl: s.serverUrl,
    apiKeySet: !!s.apiKey,
    apiKeyEnding: keyEnding(s.apiKey) ?? null,
    proxy: s.proxy ? `${s.proxy.display} (from ${s.proxy.source})` : null,
    checks: planChecks(s),
  };
}
