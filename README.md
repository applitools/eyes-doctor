# eyes-doctor

Eyes Doctor CLI

<!-- TEMPLATE NOTE (delete this block in your project)
This repo is the FDE template for companion apps: tools that enhance Applitools Eyes without
connecting to another app or server (ImageTester is the model). To start a project from it, see
https://github.com/applitools/fde-templates.
After `node .fde/init.mjs`, replace every TODO below. CI blocks the merge while Install has a TODO.
-->

## What it does

TODO: two or three sentences. What can the customer do with Eyes that they could not do before?

## Install

TODO: replace with the exact steps a customer runs, then test them on a clean machine.

Requires Node.js 20 or later.

```
npm install -g https://github.com/applitools/eyes-doctor/releases/latest/download/eyes-doctor.tgz
```

## Use

See what would be processed, without sending anything:

```
eyes-doctor --folder ./files --dry-run
```

Run it:

```
eyes-doctor --folder ./files
```

| Flag | What it does |
|------|--------------|
| `--folder <path>` | Folder to process (required) |
| `--recursive` | Include subfolders |
| `--ext .png,.pdf` | File types to pick up |
| `--dry-run` | List the files and stop |

## Configuration

| Variable | Required | What it is |
|----------|----------|------------|
| `APPLITOOLS_API_KEY` | yes | Your Applitools API key |
| `APPLITOOLS_SERVER_URL` | no | Your Eyes server. Default `https://eyesapi.applitools.com` |

## Data and safety

- **Reads from your machine:** TODO (for example: the files in the folder you pass)
- **Sends to Applitools:** TODO (for example: those files, as screenshots)
- **Sent anywhere else:** nothing

## Support

Support level: **best-effort**. Owner: Chris Allulis. Backup: Cameron Hardy. Ticket: FDE-57.

This is a Forward Deployed Engineering deliverable, not part of the Applitools product.

## Develop

```
npm install
npm run check     # type check, tests, build and FDE gates: what CI runs
```

`npm test` needs no Applitools account: tests in `*.live.test.ts` are skipped when no key is set. To run them against your own account, set the key first, then run `npm test`:

```
export APPLITOOLS_API_KEY=your-key        # macOS / Linux
$env:APPLITOOLS_API_KEY="your-key"        # Windows PowerShell
```

Set `APPLITOOLS_SERVER_URL` too if your account is not on the public cloud.

What the account needs for the live tests to pass: TODO (for example: an empty app named `fde-live-test`), or delete this line if there are no live tests.
