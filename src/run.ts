import {
  KEY_VALIDATION_PATH,
  chooseRoute,
  dnsResult,
  keyResult,
  proxyResult,
  serverResult,
  skipped,
  tlsResult,
  tlsSkip,
  type CheckResult,
  type ConnectOutcome,
  type Network,
  type Settings,
} from './plan.js';

/**
 * Runs the five checks in order. plan.ts decides what each result says and what is skipped; `network` (process.ts,
 * or a fake in tests) makes the calls.
 */
export async function runChecks(s: Settings, network: Network): Promise<CheckResult[]> {
  const target = { host: s.host, port: s.port, secure: s.secure };

  // 1. DNS
  const dns = dnsResult(s, await network.lookup(s.host));

  // 2. TLS. With a proxy it goes through the proxy, the way the SDKs connect, and the Proxy check reuses the result.
  let viaProxy: ConnectOutcome | undefined;
  let direct: ConnectOutcome | undefined;
  let tls: CheckResult;
  const tlsSkipReason = tlsSkip(s, dns);
  if (tlsSkipReason) {
    tls = skipped('tls', tlsSkipReason);
  } else {
    const outcome = await network.connect(target, s.proxy?.url);
    if (s.proxy) viaProxy = outcome;
    else direct = outcome;
    tls = tlsResult(s, outcome);
  }

  // 3. Proxy: directly and through the proxy, and which works.
  let proxy: CheckResult;
  if (s.proxy) {
    viaProxy ??= await network.connect(target, s.proxy.url);
    direct = await network.connect(target);
    proxy = proxyResult(s, direct, viaProxy);
  } else {
    proxy = skipped('proxy', 'HTTPS_PROXY is not set.');
  }

  // 4. Server, and 5. Key from the same answer.
  const route = chooseRoute(s, { dns, tls, direct, viaProxy });
  if ('skip' in route) {
    return [dns, tls, proxy, skipped('server', route.skip), skipped('key', 'Skipped because the server check did not run.')];
  }
  const answer = await network.get(`${s.serverUrl}${KEY_VALIDATION_PATH}`, s.apiKey, route.route === 'proxy' ? s.proxy?.url : undefined);
  const server = serverResult(s, answer, route.route);
  const key = server.status === 'pass' ? keyResult(s, answer) : skipped('key', 'Skipped because the server check failed.');
  return [dns, tls, proxy, server, key];
}
