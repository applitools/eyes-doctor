import type { PlannedItem } from './plan.js';

export interface ProcessContext {
  apiKey: string;
  serverUrl: string;
}

/**
 * TODO: the real work goes here (for example, open an Eyes test and upload the file).
 * Keep network calls in this file so plan.ts stays pure and easy to test.
 */
export async function processItem(item: PlannedItem, _context: ProcessContext): Promise<void> {
  throw new Error(`processItem is not implemented yet (called for "${item.testName}")`);
}
