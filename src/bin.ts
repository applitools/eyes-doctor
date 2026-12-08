#!/usr/bin/env node
import { main } from './cli.js';

main(process.argv.slice(2), process.env, console.log, { columns: process.stdout.columns })
  .then((code) => {
    process.exitCode = code;
  })
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  });
