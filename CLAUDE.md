# Instructions for AI coding tools working in this repo

This is an Applitools FDE deliverable. Read `.fde/STANDARDS.md` first. These rules are not optional.

## Before you say a change is done

Run this and fix anything that fails:

```
npm run check
```

It runs the type check, the tests, the build and the FDE gates: the same things CI checks.

## Rules

- Every behaviour change comes with a test. Do not delete or weaken a test to make it pass.
- Never write an API key, token or customer data into any file. Keys are read from environment variables only.
- Never print a key, a token or a full API response in logs or error messages.
- Do not edit anything in `.fde/` or `.github/workflows/fde-gates.yml`. They are managed in `applitools/fde-templates`, and CI runs the gates from there, not from the local copy.
- Never create a git tag or a GitHub release. Releases are made only by `applitools/fde-publisher` after a review; see "Releasing" in `.fde/STANDARDS.md`.
- Do not add a dependency for something Node already does. Every dependency is something FDE has to patch.
- Keep the README true. If you change install steps, flags, settings or what data is touched, update the README in the same change.
- `--dry-run` must keep working and must list exactly what a real run would process.
- Keep network calls in `src/process.ts`. `src/plan.ts` stays pure.
- The tool must work on Windows, macOS and Linux: use `node:path`, never hard-coded separators.

## Testing against real Eyes

- Unit tests fake Eyes and must pass with no key set.
- Tests that call a real Eyes server go in files ending `.live.test.ts`, read `APPLITOOLS_API_KEY` and `APPLITOOLS_SERVER_URL` from the environment, and are wrapped in `describe.skipIf(!process.env.APPLITOOLS_API_KEY)`.
- They run against the developer's own Applitools account. Never ask for, hard-code or commit a key, and never copy data from a customer's account into a test.
- When you add a live test, update the README `## Develop` section with what the account needs for it to pass.
