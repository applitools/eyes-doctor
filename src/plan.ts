import { readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';

export interface PlanOptions {
  /** File extensions to pick up, lowercase with the dot. */
  extensions: string[];
  recursive: boolean;
}

export interface PlannedItem {
  path: string;
  /** Test name shown in Eyes. */
  testName: string;
}

export const DEFAULT_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.pdf'];

/** Turns a file path into a stable test name: "reports/Q3 Summary.pdf" -> "reports/Q3 Summary". */
export function testNameFor(relativePath: string): string {
  const normalized = relativePath.split('\\').join('/');
  return normalized.slice(0, normalized.length - extname(normalized).length);
}

/**
 * Lists what a run would process, without doing it. The CLI prints this plan for --dry-run
 * and uses the same list for the real run, so the two can never disagree.
 */
export async function planRun(folder: string, options: PlanOptions, prefix = ''): Promise<PlannedItem[]> {
  const items: PlannedItem[] = [];
  const entries = (await readdir(folder, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (options.recursive) items.push(...(await planRun(join(folder, entry.name), options, rel)));
    } else if (options.extensions.includes(extname(entry.name).toLowerCase())) {
      items.push({ path: join(folder, entry.name), testName: testNameFor(rel) });
    }
  }
  return items;
}
