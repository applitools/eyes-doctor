import { parseArgs } from 'node:util';
import { DEFAULT_EXTENSIONS, planRun } from './plan.js';
import { processItem } from './process.js';

const HELP = `Usage: <command> --folder <path> [--recursive] [--ext .png,.pdf] [--dry-run]

  --folder     Folder to process (required)
  --recursive  Include subfolders
  --ext        Comma-separated extensions (default: ${DEFAULT_EXTENSIONS.join(',')})
  --dry-run    List what would be processed and stop

The API key is read from the APPLITOOLS_API_KEY environment variable.`;

export async function main(argv: string[], env: NodeJS.ProcessEnv, out: (line: string) => void): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      folder: { type: 'string' },
      recursive: { type: 'boolean', default: false },
      ext: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    out(HELP);
    return 0;
  }
  if (!values.folder) {
    out(HELP);
    return 1;
  }

  const extensions = values.ext ? values.ext.split(',').map((e) => e.trim().toLowerCase()) : DEFAULT_EXTENSIONS;
  const plan = await planRun(values.folder, { extensions, recursive: values.recursive });
  if (!plan.length) {
    out(`Nothing to process in ${values.folder} (looked for ${extensions.join(', ')}).`);
    return 1;
  }

  if (values['dry-run']) {
    for (const item of plan) out(`would process: ${item.testName}`);
    out(`${plan.length} file(s). Dry run: nothing was sent.`);
    return 0;
  }

  const apiKey = env.APPLITOOLS_API_KEY?.trim();
  if (!apiKey) {
    out('Missing environment variable APPLITOOLS_API_KEY. See the README, "Configuration".');
    return 1;
  }
  const serverUrl = env.APPLITOOLS_SERVER_URL?.trim() || 'https://eyesapi.applitools.com';
  for (const item of plan) {
    await processItem(item, { apiKey, serverUrl });
    out(`processed: ${item.testName}`);
  }
  return 0;
}
