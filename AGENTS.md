# Repository Guidelines

## Project Structure & Module Organization

```
/
├── AGENTS.md            # Repository guidelines
├── index.js              # Worker entry point — router, middleware, export
├── src/
│   ├── middleware/       # cors.js, errorHandler.js
│   ├── routes/          # expenses.js, summary.js, insights.js, api/config/
│   └── config/          # frontendConfig.ts, sharedTypes.ts
├── public/              # Static frontend (HTML, CSS, JS, TS)
│   ├── settings.js      # Shared settings module (categories, budgets, localStorage)
│   ├── scripts.js       # Expense page logic
│   ├── summary.js       # Summary page logic
│   ├── insights.js      # Insights page logic
│   └── styles.css       # Global styles
├── schema.sql           # D1 database schema
├── seed.sql             # Seed data for local development
├── drop.sql             # D1 teardown script
├── openapi.yaml         # API specification
├── index.test.js        # Worker API tests
├── static-assets.test.js# Static asset tests
└── vitest.config.js     # Test configuration
```

- Backend logic lives in `src/routes/`; shared middleware in `src/middleware/`.
- `public/settings.js` is a shared module that manages user preferences (categories, budgets, category colors) via `localStorage`. It is used by all frontend pages.
- Frontend pages reside under `public/{expense,summary,insights}/`.
- TypeScript sources in `src/` compile to the worker entry, but `index.js` and `public/scripts.js` remain JS.
- SQL files (`schema.sql`, `seed.sql`) are versioned alongside code for D1 provisioning.

## Build, Test, and Development Commands

| Command | Description |
|---|---|
| `npm install` | Install dependencies |
| `npm test` | Run unit & integration tests with Vitest |
| `npx vitest --coverage` | Run tests with coverage report |
| `npm test` | Run all tests (equivalent to `npx vitest run`) |
| `npx wrangler dev` | Start local dev server at `http://localhost:8787` |
| `npx wrangler deploy` | Deploy to Cloudflare Workers (production) |
| `npx wrangler d1 execute <db> --local --file=schema.sql` | Apply schema locally |
| `npx vitest run --config vitest.ci.config.js` | CI test run (excludes UI tests) |

## Development and Deployment Workflow

- Before editing, inspect `git status` and preserve existing user changes and untracked files. Do not include unrelated files in commits.
- Install dependencies with `npm ci` when reproducing CI from a clean checkout. Run `npm test` before pushing; the workflow runs the full Vitest suite, including UI and Miniflare integration tests.
- Commit with a Conventional Commit message. Pushes to `codex/main` run tests and deploy to staging; pushes to `main` run tests and deploy to production. Pull requests targeting `codex/main` run tests only.
- In `.github/workflows/ci-cd.yml`, both deploy jobs depend on the test job. After pushing, inspect that commit's GitHub Actions run and wait for the test and applicable deploy jobs to finish. If CI fails, read the failing job logs, fix the cause, rerun `npm test`, and push a follow-up commit. A passing local run does not confirm that the deploy succeeded.
- Normal releases use GitHub Actions. Do not run `wrangler deploy` manually as part of this workflow; pushing the intended branch triggers the configured deployment.

### GitHub Secret Injection

- `wrangler.jsonc` intentionally contains `STAGING_D1_DATABASE_ID_PLACEHOLDER` and `PRODUCTION_D1_DATABASE_ID_PLACEHOLDER`. The workflow substitutes them at deploy time from the `STAGING_D1_DATABASE_ID` and `PRODUCTION_D1_DATABASE_ID` GitHub Secrets.
- `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are also supplied to the deploy step as GitHub Secrets.
- Leave these placeholders in the repository. Never replace them with real IDs, print secret values, or commit generated configuration after substitution. If deployment fails during injection or authentication, check that the expected repository secrets are configured without exposing their values.

## Coding Style & Naming Conventions

- **Indentation**: 2 spaces, no tabs.
- **Language**: Modern JavaScript (ESM, `import`/`export`). TypeScript is used in `src/` for shared types and config.
- **Naming**:
  - Files: `kebab-case.js` or `camelCase.js` for JS modules; `PascalCase.ts` for type/class modules.
  - Variables & functions: `camelCase`.
  - Routes: plural nouns (`/api/expenses`, `/api/summary`).
  - SQL bindings: `UPPER_SNAKE_CASE` for environment bindings (`D1_DATABASE`, `ANALYTICS_TEST`).
- **Formatting**: No automatic formatter configured; keep code clean and consistent with existing style.
- **Imports**: External packages first, then internal modules with relative paths.

## Testing Guidelines

- **Framework**: [Vitest](https://vitest.dev/) with `jsdom` environment.
- **Coverage**: Run `npx vitest --coverage` (provider: `v8`); `index.js`, `public/scripts.js`, and `public/settings.js` are the coverage targets.
- **Test file naming**: `*.test.js` co-located with the source file or at the project root (e.g., `index.test.js`, `static-assets.test.js`).
- **Structure**: Use `describe` / `it` blocks with clear, descriptive names. Mock `D1_DATABASE` via `vi.fn()` — see `index.test.js` for the established pattern.
- **Static asset tests**: Use `jsdom` to verify HTML structure and script behavior.

## Commit & Pull Request Guidelines

- **Conventional Commits**: Use prefixes like `feat:`, `fix:`, `docs:`, `ci:`, `chore:`, `test:` (e.g., `feat: Implement Phase 3 - Frontend Modernization`, `ci: Restrict PR review workflow to main branch`).
- **Scope (optional)**: Add a scope in parentheses when relevant (e.g., `ci(gemini): pin model`).
- **PR descriptions**: Summarize changes, link related issues, and include screenshots for UI changes. Use draft PRs for work-in-progress.
## Security & Configuration Tips

- **Credentials**: Never commit real `database_id` values. The `wrangler.jsonc` in the repo uses development-only IDs.
- **Environment variables / bindings**: Declare D1, Analytics Engine, and KV bindings in `wrangler.jsonc` per environment (`development` / `production`).
- **Validation**: Incoming API payloads are validated with `zod` in route handlers. Keep validation strict — do not trust raw request bodies.
- **CORS**: Enabled globally via `src/middleware/cors.js`. Ensure allowed origins reflect deployment domains.
