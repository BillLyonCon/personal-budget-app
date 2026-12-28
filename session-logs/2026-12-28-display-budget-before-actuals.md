# Session Log: Display Budget Before Actual Transactions Exist

Date: 2026-12-28
Session ID: Budget-Only Annual Rendering
Owner: Bill Lyon

## Start Checkpoint

Objective:
- Show the selected year's annual budget and category budgets before that year has imported transactions, without fabricating actuals.

Startup review:
- Read `README.md` and the latest session log, `2026-12-28-tracking-year-selection.md`.
- Architecture: local-first browser app using imported CSV data, year-specific budget CSVs, and localStorage persistence.
- Development phase: Phase 5 validation and hardening.
- Open work: render the available 2027 budget in annual and category views before any 2027 actual data exists.
- Known risks: do not show zero actuals or carry 2026 actuals into 2027; preserve the normal YTD view after 2027 rows become available.
- Branch: `recovery-7399dd9`; HEAD: `8b73025`.
- Existing worktree changes from prior work remain; no CSV or VBA files were modified.

## Midpoint Checkpoint

Tasks completed:
- Annual tracking now returns a budget-only annual model when a valid year budget exists but no selected-year Budget rows exist.
- The annual chart draws all 12 cumulative budget points, omits the actual line, and hides the actual legend.
- Annual Budget remains visible; income/actuals show no data, and Budget Remaining and Annual Guidance remain unavailable.
- The category table shows every configured category's annual amount, labels the budget column `Annual Budget`, and marks actuals and variances unavailable.
- The transaction-backed YTD category and annual paths remain unchanged.
- Updated the annual budgeting regression to ensure Cashflow rows do not become actuals when Budget rows are missing.

## End Checkpoint

Files changed by this task:
- `app/script.js`
- `app/index.html`
- `tests/test-year-specific-budget-loading.js`
- `tests/test-annual-budgeting-model.js`
- `session-logs/2026-12-28-display-budget-before-actuals.md`

Validation:
- `node tests/test-year-specific-budget-loading.js`: 5 passed.
- `node tests/test-annual-budgeting-model.js`: 9 passed.
- `npm run test:persistence`: 7 passed.
- `node --check` passed for `app/script.js` and both touched test files.
- `git diff --check`: passed.
- No browser automation was used.

Remaining risks:
- Browser visual behavior was not verified in this session.
- Pre-existing dirty worktree files remain; no CSV configuration or VBA changes were made.

Next actions:
- Manually verify the 2026 -> 2027 -> 2026 switch in a browser.
- No commit or push was created, per request.
