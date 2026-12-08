import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { main } from './cli.js';

async function run(argv: string[], env: NodeJS.ProcessEnv = {}) {
  const lines: string[] = [];
  const code = await main(argv, env, (l) => lines.push(l));
  return { code, text: lines.join('\n') };
}

describe('cli', () => {
  it('prints usage and fails without --folder', async () => {
    const { code, text } = await run([]);
    expect(code).toBe(1);
    expect(text).toContain('Usage:');
  });

  it('dry-run lists files and needs no API key', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'fde-cli-'));
    await writeFile(join(folder, 'home.png'), '');
    const { code, text } = await run(['--folder', folder, '--dry-run']);
    expect(code).toBe(0);
    expect(text).toContain('would process: home');
    expect(text).toContain('nothing was sent');
  });

  it('a real run refuses to start without an API key', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'fde-cli-'));
    await writeFile(join(folder, 'home.png'), '');
    const { code, text } = await run(['--folder', folder]);
    expect(code).toBe(1);
    expect(text).toContain('APPLITOOLS_API_KEY');
  });

  it('says so when the folder has nothing to process', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'fde-cli-'));
    const { code, text } = await run(['--folder', folder, '--dry-run']);
    expect(code).toBe(1);
    expect(text).toContain('Nothing to process');
  });
});
