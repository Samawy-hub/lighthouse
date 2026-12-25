# Lighthouse

A single-user dashboard for leading a remote team that digitizes books, produces audiobooks, and delivers publishing services in ClickUp.

Lighthouse answers five questions in one look: who is working right now, who is behind on the week, which books are stuck, which services are waiting on us, and who is off or waiting on a leave answer.

## How it works

- **Browser app:** React 18, Vite 5, plain CSS, and Dexie. Pure rule functions calculate hours, live state, stuck books, service stages, leave balances, and Arabic messages on the device, keeping the last good data locally.
- **Cloudflare Worker (`server/`):** signs one allowed email in with Google and keeps its own sessions, guards the ClickUp API key, proxies named reads, stores shared settings and history in D1, and runs every 10 minutes to record service action changes, count long waiting lists nightly, and execute standing rules.
- **Three writes only:** the Worker can send a private ClickUp chat message, approve or decline a leave request, and log an approved leave request. No other ClickUp write exists.

## Requirements

- Node.js 22.13 or later
- All secrets and workspace configuration (`CLICKUP_API_KEY`, `CLICKUP_CONFIG`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `ALLOWED_EMAIL`, `APP_ORIGIN`) live in Cloudflare Worker secrets, never in the repository.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Build the production bundle into `dist/` |
| `npm run test:unit` | Run unit tests (Vitest, `Africa/Cairo` pinned) |
| `npm run test:server` | Run Worker tests (`node --test` with `node:sqlite`) |
| `npm run test:e2e` | Run Playwright end-to-end specs |
| `npm run scan:secrets` | Check repository files for leaked API keys |

## Documentation

- [CLAUDE.md](CLAUDE.md) — constraints, file map, and checks
- [Design specification](docs/superpowers/specs/2026-12-25-lighthouse-dashboard-design.md)
- [Implementation plan](docs/superpowers/plans/2026-12-25-lighthouse-dashboard.md)
