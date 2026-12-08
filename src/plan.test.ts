import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { planRun, testNameFor } from './plan.js';

let folder: string;
beforeAll(async () => {
  folder = await mkdtemp(join(tmpdir(), 'fde-plan-'));
  await mkdir(join(folder, 'sub'));
  await writeFile(join(folder, 'b.PNG'), '');
  await writeFile(join(folder, 'a.pdf'), '');
  await writeFile(join(folder, 'notes.txt'), '');
  await writeFile(join(folder, 'sub', 'c.pdf'), '');
});

describe('planRun', () => {
  it('picks matching files in a stable order and ignores the rest', async () => {
    const plan = await planRun(folder, { extensions: ['.png', '.pdf'], recursive: false });
    expect(plan.map((p) => p.testName)).toEqual(['a', 'b']);
  });

  it('includes subfolders only when asked', async () => {
    const plan = await planRun(folder, { extensions: ['.pdf'], recursive: true });
    expect(plan.map((p) => p.testName)).toEqual(['a', 'sub/c']);
  });
});

describe('testNameFor', () => {
  it('drops the extension and normalises Windows separators', () => {
    expect(testNameFor('reports\\Q3 Summary.pdf')).toBe('reports/Q3 Summary');
    expect(testNameFor('v1.2/home.png')).toBe('v1.2/home');
  });
});
