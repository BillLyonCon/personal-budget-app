# Session Log: Option B Implementation

Date: 2026-12-10
Session ID: Option B Implementation
Owner: Bill Lyon

## Start Checkpoint

Time: Not recorded

Objective:
- Implement the approved Option B annual budgeting model: annual budget reporting uses Budget-basis spending (eligible bank expenses + eligible credit-card purchases, excluding card-payment transfers), regardless of the selected display mode.
- Align user-facing wording with the approved model.

Planned tasks:
- Create and review the implementation plan (`docs/decisions/annual-budgeting-model-implementation-plan.md`, created 2026-12-09).
- Write regression tests before changing code.
- Change the annual calculation source to Budget-mode rows.
- Validate against real import sets and Excel.
- Update dashboard and Import Pipeline wording; relabel the mode selector.

Expected files to touch:
- `app/script.js`
- `app/index.html`
- `tests/test-annual-budgeting-model.js` (new)
- `docs/decisions/annual-budgeting-model-implementation-plan.md` (new)

## Midpoint Checkpoint

Time: Not recorded

Tasks completed so far:
- Created the implementation plan and reviewed it for readiness. The review flagged two gaps: stale pairing between active rows and saved Budget rows, and validity rules for saved Budget rows.
- Wrote the regression tests first. Before the change, a Cashflow-selected annual calculation returned $71,136.78 instead of the expected $89,519.80.
- Implemented the annual calculation change in `app/script.js`:
  - Added an in-memory `state.budgetRows` collection, set from the Budget build on every successful import.
  - `computeAnnualTracking` now reads only Budget rows. Monthly actual is bank + card purchases from those rows. All downstream formulas (annual budget, budget-to-date, variance, remaining budget, guidance, cumulative series) are unchanged.
  - `persistModeRows` also writes the import timestamp (`budgetApp.modeRowsImportedAt.v1`). `tryRestoreComputedState` restores saved Budget rows only when that timestamp matches the saved import, so rows from a different import are never used. Active rows are used only when the saved mode is Budget.
  - Annual calculation returns no data (instead of a Cashflow-basis total) when Budget rows are missing, have an invalid month or amount, or repeat a month.
- Updated user-facing wording in two passes (see Decisions made).

Files touched:
- `app/script.js`
- `app/index.html`
- `tests/test-annual-budgeting-model.js` (new)
- `docs/decisions/annual-budgeting-model-implementation-plan.md` (new, 2026-12-09)

Decisions made:
- Annual outputs always use the Budget basis. Monthly Actual and Net Result already did (2026-09-30 decision); Actual YTD Spend, Budget Remaining, Annual Tracking and Annual Guidance now match.
- `buildSnapshotFromRawUploads` was left unchanged because the existing Budget build already excludes card-payment transfers and includes card purchases.
- "Year complete" was inaccurate: any December row set the months remaining to zero, even for a partly imported December. It now reads "N/A (December loaded)" on the card, and the guidance says December data is loaded and the figures may change if December is only partly imported.
- Replaced "Observed spending", "Monthly baseline" and "informational only" wording with the Budget-basis definition and "Monthly Budget".
- Renamed "Calculation mode" to "Results View". Options are now "Bank View (reconcile to bank activity)" and "Budget View (bank expenses + credit-card purchases)", in both the Import and Profile selectors. Internal option values are unchanged.
- The dashboard note under the KPI cards now states that Results View affects only reconciliation-oriented metrics, and that Monthly Actual, Net Result, Actual YTD Spend, Budget Remaining, Annual Tracking and Annual Guidance always use the Budget basis.
- The Results View help tip now reads: "Choose how the results table is displayed. Budget View: Bank expenses + credit-card purchases. Bank View: Bank activity only, useful for reconciliation."

Blockers or risks:
- Older saved imports without the new timestamp key show "no annual data" until re-imported, unless the saved mode was Budget.
- The latest month is still the highest month with a Budget row, so a partly imported latest month counts a full month of budget-to-date. The wording now hedges this; the behavior is unchanged.

Plan adjustments:
- Added import-timestamp matching and Budget-row validation beyond the original plan, to address the stale-row risk found in review.
- Test coverage grew to 8 cases covering mode independence, restore, mismatched rows, legacy Budget-mode rows, missing rows, malformed or duplicate rows, storage write failure and storage read failure.

## End Checkpoint

Time: Not recorded

Final tasks completed:
- Option B annual budgeting model implemented.
- Validated against the 12/01 import set (user-run, in the browser).
- Validated against the 12/09 import set (user-run, in the browser).
- Reconciled KPI calculations against Excel (user-reported).
- Dashboard and Import Pipeline wording aligned with the approved budgeting model.
- "Calculation Mode" renamed "Results View"; modes renamed Budget View and Bank View.

Final files touched:
- `app/script.js`
- `app/index.html`
- `tests/test-annual-budgeting-model.js` (new)
- `docs/decisions/annual-budgeting-model-implementation-plan.md` (new)
- `session-logs/2026-12-10-option-b-implementation.md` (this log)

Validation and test results:
- Validated values (browser imports; Budget.csv monthly total $10,180.58, annual $122,166.96):

  | Dataset | Actual YTD Spend | Budget Remaining |
  |---|---|---|
  | 12/01 | $89,519.80 | $32,647.16 |
  | 12/09 | $94,312.97 | $27,853.99 |

- Arithmetic check: $122,166.96 - $89,519.80 = $32,647.16, and $122,166.96 - $94,312.97 = $27,853.99.
- 12/01 reconciliation: $71,136.78 bank-only + $18,383.02 card purchases = $89,519.80. Category Actuals stay at $85,534.51 (the $3,985.29 of unmatched bank expenses is not in the category table).
- Annual budgeting tests: 8 passed, 0 failed (`node tests/test-annual-budgeting-model.js`).
- Persistence tests: 7 passed, 0 failed (`npm run test:persistence`).
- `node --check` passed for `app/script.js` and both test files.
- `git diff --check` passed.
- No Playwright or browser automation was used by the assistant.
- The assistant did not re-run the 12/01 and 12/09 datasets; those results and the Excel reconciliation are user-reported. The automated tests use fixtures.

Outstanding blockers:
- None for Option B.

Carry-forward tasks:
- Update the decision memo (`docs/decisions/annual-budgeting-model-decision.md`) status from "Decision pending" to approved and implemented. Update the implementation plan status as well.
- The tests use a fixture monthly budget of $10,280.58, taken from the README, while the working-copy `Budget.csv` totals $10,180.58. Refresh the README figure ($10,280.58, 23 categories), which is stale against both the committed and working-copy files.
- Uncommitted changes outside this work are present: `data/config/Budget.csv` (Amazon $150 to $300, two Penny rows moved to a "Personal" category, Notes column added), `Bank rules.csv`, `Check overrides.csv`, and an untracked `Credit card overrides.csv`. Review them before committing.
- Product decisions still open from the Results View review:
  - The Months-tab Monthly Net Trend follows the Results View, so its Net can differ from the Net Result card in Bank View (the default).
  - Whether Card Spend (Info) should keep its two meanings.
  - Whether Budget View should become the default, and whether to keep the Profile's preferred view.
  - Whether to detect a partly imported latest month.
- The native tooltip on the Results View dropdown (set in `updateCalcModeTooltip`) still has the longer wording. Tooltip line breaks do not render because of the shared `white-space: normal` rule.
- Monthly Actual and Net Result read saved Budget rows from storage when Bank View is active. Confirm behavior when storage is unavailable.
- The "Bank View higher" branch in the mode-difference note appears unreachable under current build rules. Confirm before relying on it.
- One stale developer comment remains in `app/script.js` ("observed spend against baseline budget").

Next session priority:
- Review `git status` and diff.
- If the Option B implementation and wording updates look correct, commit and push.
- Then update the decision memo and README.

## Daily Summary

What moved forward:
- Option B implemented and validated; annual outputs now use the Budget basis and match Monthly Actual and Net Result.
- The wording and selector label now describe what each view does.
- First automated tests that run the real `app/script.js` for the annual calculation path (partly addressing Architecture Review #3, Finding 5).

What was deferred:
- Product decisions on the Months-tab trend, Card Spend (Info), the default view and partial-month handling.
- Documentation alignment (decision memo, plan status, README budget figures).
- Credit Card Overrides implementation (Architecture Review #2) and other review follow-ups.

Key notes:
- Branch: `recovery-7399dd9`
- Baseline commit: `35ae483`. No commit was created this session; all work is uncommitted.
- The 2026-12-01 investigation log and `docs/decisions/` were also still untracked at the start of this work.
- Before ending the session: review `git status`, commit the working state, and push the commit or a checkpoint branch (per the README completion protocol).
