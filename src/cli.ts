import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import {
  DEFAULT_SERVER_URL,
  failed,
  header,
  jsonPlan,
  jsonReport,
  renderPlan,
  renderTable,
  resolveSettings,
  summary,
  type Network,
  type ReportMeta,
} from './plan.js';
import { realNetwork } from './process.js';
import { runChecks } from './run.js';

const HELP = `Usage: eyes-doctor [--server-url <url>] [--json] [--dry-run]

Checks that this machine can reach Applitools Eyes and that its API key works,
and prints the fix for each problem.

  --server-url  Eyes server (overrides APPLITOOLS_SERVER_URL; default ${DEFAULT_SERVER_URL})
  --json        Print the results as JSON, for attaching to a support ticket
  --dry-run     List the checks a real run makes, without any network calls
  -h, --help    Show this help

Environment:
  APPLITOOLS_API_KEY     Your API key. Only its last 4 characters are ever shown.
  APPLITOOLS_SERVER_URL  Your Eyes server, when it's not the public cloud
  HTTPS_PROXY            The proxy this machine uses, if any

Exit code: 0 when every check passes, 1 when any fails.`;

const NO_KEY_FLAG =
  'eyes-doctor has no --api-key flag: a key typed on the command line ends up in your shell history. ' +
  'Set the APPLITOOLS_API_KEY environment variable instead.';

export interface Deps {
  network?: Network;
  /** Terminal width for the table. */
  columns?: number;
}

function meta(): ReportMeta {
  const pkg = createRequire(import.meta.url)('../package.json') as { version: string };
  return { version: pkg.version, node: process.version, platform: process.platform };
}

export async function main(argv: string[], env: NodeJS.ProcessEnv, out: (line: string) => void, deps: Deps = {}): Promise<number> {
  // Say why before parseArgs rejects it, and never echo what followed it.
  if (argv.some((a) => /^--?api[-_]?key(=|$)/i.test(a))) {
    out(NO_KEY_FLAG);
    return 1;
  }

  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        'server-url': { type: 'string' },
        json: { type: 'boolean', default: false },
        'dry-run': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h' },
      },
    }));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // A stray positional could be a pasted key, so don't repeat it.
    out(code === 'ERR_PARSE_ARGS_UNEXPECTED_POSITIONAL' ? 'eyes-doctor takes no arguments, only the flags below.' : (e as Error).message);
    out('');
    out(HELP);
    return 1;
  }
  if (values.help) {
    out(HELP);
    return 0;
  }

  const resolved = resolveSettings({ serverUrl: values['server-url'] }, env);
  if ('error' in resolved) {
    out(resolved.error);
    return 1;
  }
  const s = resolved.settings;

  if (values['dry-run']) {
    out(values.json ? JSON.stringify(jsonPlan(s, meta()), null, 2) : renderPlan(s));
    return 0;
  }

  const results = await runChecks(s, deps.network ?? realNetwork);
  if (values.json) {
    out(JSON.stringify(jsonReport(s, results, meta()), null, 2));
  } else {
    out(header(s));
    out('');
    out(renderTable(results, deps.columns));
    out('');
    out(summary(results));
  }
  return failed(results) ? 1 : 0;
}
