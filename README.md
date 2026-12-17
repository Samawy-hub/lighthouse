# Lighthouse

A live dashboard for a remote team that tracks its work in ClickUp. Lighthouse shows who is working, on break, offline or on leave right now, how each person's tracked time compares with the daily target, what they worked on and finished, and how much of their time fell inside the work window.

It is read-only toward ClickUp: it never creates, edits or deletes anything there.

## Features

- Live member cards with status, running timer and current task
- Daily and date-range views: tracked time, tasks worked, tasks done, compliance, score
- Ranking table and list view
- Leave and work-from-home calendar with quotas, deducted from targets
- Project breakdown by ClickUp list or folder
- Two themes, Arabic and English task names, mobile layout
- Installable PWA with offline cache

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173/lighthouse/
```

Sign in with a ClickUp personal API key and workspace (team) ID on the login screen. The key stays in the browser; it is never part of the build.

For local development you can prefill the login screen: copy `.env.example` to `.env.local` and fill in your own values (`.env.local` is git-ignored).

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | Dev server |
| `npm run build` | Production build into `dist/` |
| `npm run test:unit` | Unit tests (Vitest, Africa/Cairo time zone pinned) |
| `npx playwright test tests/e2e` | Core end-to-end flow with mocked ClickUp |
| `npm run scan:secrets` | Fails if a real API key is in tracked files |

## Deployment

Pushing to `main` builds and deploys to GitHub Pages (`.github/workflows/deploy.yml`).

## Documentation

- [CLAUDE.md](CLAUDE.md): architecture, product rules, score formula, code patterns
- [docs/v2/](docs/v2/): current improvement plan, progress and decisions
