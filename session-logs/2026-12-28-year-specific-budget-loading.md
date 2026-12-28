# Session Log: Year-Specific Budget Loading

Date: 2026-12-28
Session ID: Year-Specific Budget Loading
Owner: Bill Lyon

## Start Checkpoint

Objective:
- Implement year-specific budget loading for 2026 and 2027 without changing spending or categorization behavior.

Startup review:
- Read `README.md`, `docs/requirements.md`, `docs/architecture/configuration-review.md`, `docs/decisions/future-enhancements.md`, the latest session log, and relevant Option B and budgeting investigation logs.
- `docs/decisions/year-specific-budget-implementation-plan.md` was absent; implementation followed the approved plan in the session conversation.
- Architecture remains a local-first static browser app with CSV configuration and localStorage-backed imported rows. The app is in Phase 5 validation and hardening.
- Known risks were preserving config-before-render ordering after restore and preventing missing budgets from appearing as zero or reusing another year.
- Branch: `recovery-7399dd9`; starting HEAD: `8b73025`.
- Pre-existing configuration/document changes were present at startup and left untouched.

Planned files:
- `app/script.js`
- `app/index.html`
- `README.md`
- `docs/decisions/future-enhancements.md`
- Focused regression tests
- This session log

## Midpoint Checkpoint

Tasks completed:
- Added exact `Budget_<year>.csv` resolution using the existing parser and validation.
- Added selected-year state and request ordering so stale async loads cannot replace the active year's budget.
- Ensured startup/restore, year and month selection, and import rendering load the matching budget first.
- Added explicit loading/unavailable display states that preserve actual spending and avoid fallback to `Budget.csv`.
- Fixed BOM handling in the shared CSV header parser after confirming both yearly files have a UTF-8 BOM.
- Updated dashboard source labels and budget versioning documentation.
- Added year switching, historical isolation, stale-load, missing/invalid-file, actual preservation, and initialization-order regression coverage.

## End Checkpoint

Final tasks completed:
- Year-specific budget loading is implemented; 2026 and 2027 use their matching CSV files.
- The legacy `Budget.csv` remains in place and is not used as fallback.
- No CSV configuration, categorization, override, Option B formula, or Excel VBA changes were made.

Files changed by this session:
- `app/script.js`
- `app/index.html`
- `README.md`
- `docs/decisions/future-enhancements.md`
- `tests/test-year-specific-budget-loading.js`
- `tests/test-annual-budgeting-model.js`
- `tests/test-init-order-regression.js`
- `session-logs/2026-12-28-year-specific-budget-loading.md`

Validation:
- `node tests/test-year-specific-budget-loading.js`: 4 passed.
- `node tests/test-annual-budgeting-model.js`: 9 passed.
- `npm run test:persistence`: 7 passed.
- `node --check` passed for `app/script.js` and all three touched test files.
- `git diff --check`: passed.
- No browser automation was used.

Outstanding risks:
- Browser-based visual behavior was not manually verified in this session.
- The existing worktree contains unrelated pre-existing configuration changes and untracked files; they were not modified.

Next actions:
- Manually verify 2026 and 2027 dashboard comparisons with the exact steps in the implementation handoff.
- Review `git status` before any later commit. No commit or push was created, per request.
