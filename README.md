# eyes-doctor

Checks that a machine can reach Applitools Eyes and that its key works, with the fix for each problem.

## What it does

Run eyes-doctor on the machine where your Eyes tests run. It checks, in order, that the Eyes server's name resolves, that a TLS connection works and Node trusts the certificate, that your proxy (if you have one) gets through, that the Eyes server answers, and that your API key is accepted and allowed to upload test results. Each problem comes with the fix in one sentence, so you don't need to work through curl commands with support.

When a check fails, the checks that depend on it are shown as skipped instead of piling up more errors.

## Install

Requires Node.js 20 or later.

```
npm install -g https://github.com/applitools/eyes-doctor/releases/latest/download/eyes-doctor.tgz
```

## Use

Set your key in the same shell your tests run in, then run eyes-doctor:

```
export APPLITOOLS_API_KEY=your-key        # macOS / Linux
$env:APPLITOOLS_API_KEY="your-key"        # Windows PowerShell

eyes-doctor
```

Sample output, from a machine with no key set:

```
eyes-doctor: checking https://eyesapi.applitools.com (no key set, no proxy)

    Check   Found                                       Fix
    ------  ------------------------------------------  -------------------------------------------
✅  DNS     eyesapi.applitools.com resolves to
            40.81.3.225.
✅  TLS     Certificate issued by DigiCert Global G2
            TLS RSA SHA256 2020 CA1 (DigiCert Inc),
            expires 2026-12-24.
⏭️  Proxy   HTTPS_PROXY is not set.
✅  Server  https://eyesapi.applitools.com answers
            (HTTP 401).
❌  Key     APPLITOOLS_API_KEY is not set.              Set APPLITOOLS_API_KEY to your Applitools
                                                        API key, then run again.

1 problem found. Fix them from the top: later checks depend on earlier ones.
```

✅ passed, ❌ failed, ⏭️ skipped. The exit code is 0 when every check passes and 1 when any fails, so you can run it at the start of a CI job.

| Flag | What it does |
|------|--------------|
| `--server-url <url>` | Eyes server to check. Overrides `APPLITOOLS_SERVER_URL` |
| `--json` | Print the same results as JSON, to attach to a support ticket |
| `--dry-run` | List the checks a real run makes, and stop. No network calls |
| `-h`, `--help` | Show help |

To send results to support:

```
eyes-doctor --json > eyes-doctor.json
```

The checks:

1. **DNS**: the server's host name resolves. Shows the addresses.
2. **TLS**: connects to the server (port 443 unless the URL says otherwise) and shows the certificate's issuer and expiry date. If Node doesn't trust the certificate, as happens behind a TLS-inspecting corporate proxy ("unable to get local issuer certificate"), the fix is to set `NODE_EXTRA_CA_CERTS` to your company's CA file.
3. **Proxy**: when `HTTPS_PROXY` is set, connects directly and through the proxy and says which works.
4. **Server**: `GET /api/v1/auth/api-key-validation` answers like an Eyes server.
5. **Key**: from that same answer, Eyes accepts the key and it has `execute` permission, which uploading test results needs.

With `HTTPS_PROXY` set, eyes-doctor checks the way the Eyes SDKs connect: TLS, Server and Key go through the proxy, a host name that only the proxy can resolve is shown as skipped rather than failed, and the Proxy row fails only when the proxy doesn't work.

On Windows, the icons need Windows Terminal or another UTF-8 console. In an older console, use `--json`.

## Configuration

| Variable | Required | What it is |
|----------|----------|------------|
| `APPLITOOLS_API_KEY` | yes | Your Applitools API key. There is no flag for it, so it stays out of your shell history |
| `APPLITOOLS_SERVER_URL` | no | Your Eyes server, for a dedicated cloud or on-prem. Default `https://eyesapi.applitools.com` |
| `HTTPS_PROXY` (or `https_proxy`) | no | The proxy this machine uses, such as `http://proxy.example.com:8080`. A login goes in the URL: `http://user:password@proxy.example.com:8080` |
| `NODE_EXTRA_CA_CERTS` | no | Read by Node itself: a PEM file of extra CA certificates to trust |

`--server-url` takes precedence over `APPLITOOLS_SERVER_URL`.

## Data and safety

- **Reads from your machine:** the environment variables above. None of your files.
- **Sends to your Eyes server:** a DNS lookup of its host name, TLS connections that read its certificate, and one `GET /api/v1/auth/api-key-validation` with your key in the `X-Eyes-Api-Key` header (never in the URL). Nothing is uploaded and nothing changes in Eyes: there are no POST, PUT or DELETE requests.
- **Sends to your proxy** (only when `HTTPS_PROXY` is set): a CONNECT request naming the Eyes server, and the proxy login if the proxy URL has one. Everything sent through the proxy to Eyes is encrypted end to end.
- **Sent anywhere else:** nothing.
- **Never prints your key**, in the table, in `--json` or in errors: only its last 4 characters. The proxy login is never printed either, and neither is the server's response body.
- `--json` also includes the eyes-doctor version, the Node version and the operating system, which support usually asks for.

## Not covered yet

- Checking the Ultrafast Grid's rendering hosts.
- SDK-specific proxy settings beyond `HTTPS_PROXY`, such as a proxy set in the SDK's own configuration, `HTTP_PROXY`, or `NO_PROXY` exceptions.

## Support

Support level: **best-effort**. Owner: Chris Allulis. Backup: Cameron Hardy. Ticket: FDE-57.

This is a Forward Deployed Engineering deliverable, not part of the Applitools product.

## Develop

```
npm install
npm run check     # type check, tests, build and FDE gates: what CI runs
```

Network calls live only in `src/process.ts`. `src/plan.ts` holds the decisions and wording (which checks run, what is skipped after a failure, every result and fix) and makes no calls. `src/run.ts` runs the checks in order with a network passed in, so tests use a fake one (`src/testing.ts`). `src/process.test.ts` tests the real network code against a fake Eyes server and a fake CONNECT proxy on 127.0.0.1, so nothing leaves the machine.

`npm test` needs no Applitools account, and there are no live tests. To try it against real Eyes, set your own key and run `npm run build`, then `node dist/bin.js`.
