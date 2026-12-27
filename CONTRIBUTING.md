# Contributing to Glimpse

Report bugs and ideas as [issues](https://github.com/esaueng/glimpse/issues). Report suspected vulnerabilities
privately, as [SECURITY.md](SECURITY.md) describes. Discuss a large change in an issue first.

## Local development

Use Node.js 22.13 or newer.

```sh
npm ci
npm run build:demo
npm run dev:demo
```

This serves the demo on <http://127.0.0.1:8788/demo>, with made-up data. It needs no Cloudflare account.
[Setup](docs/SETUP.md) covers a full deployment.

## Changes to what is collected

Glimpse collects little on purpose, so these changes need a privacy review before code:

- a new field, a longer retention period, or a value kept that is dropped today
- a new event or value from OpenZCAD or OpenFEA ([`src/contract.ts`](src/contract.ts), [`src/expanded.ts`](src/expanded.ts))
- anything in the format or the rules of `glimpse.json` ([`packages/glimpse`](packages/glimpse))
- anything in the web analytics contract ([`src/analytics/contract.ts`](src/analytics/contract.ts)) or in what a site may
  send ([`src/analytics/policy.ts`](src/analytics/policy.ts))

OpenLattice3D lists its events in its own `glimpse.json`. A person approves each new one on the Apps page
([ADR 0004](docs/decisions/0004-apps-ask-and-a-person-approves.md)), so it needs no change here.

Describe in the issue what is stored, for whom, for how long, and why less is not enough. Web analytics keeps totals
only: anything about a single visitor needs a new decision first. From the built-in apps, more than basic data always
needs the visitor's opt-in. A change to one of these updates [PRIVACY.md](docs/PRIVACY.md), the dashboard's Privacy page
and the tests together.

## Making changes

Open a pull request against `main`. Say what was wrong, what happens now and how you checked it. Add a test for changed
behavior, and a line to [CHANGELOG.md](CHANGELOG.md) when a user or operator would notice. Then run what CI runs:

```sh
npm run check
python3 -m unittest discover -s scripts -p 'test_*.py'
node scripts/check-workflow-pins.mjs
```

- Merging to `main` deploys to production, but migrations are applied by hand before that. Say so in the pull request if yours needs one.
- Keep secrets, real reports, production data and personal details out of issues, tests, screenshots and commits.
- New runtime dependencies need a reason. The dashboard loads no external fonts, charts or UI libraries.

Contributions are made under the repository's [Apache-2.0 license](LICENSE).
