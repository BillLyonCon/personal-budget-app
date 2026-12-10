# Session Log: Budgeting Model Investigation

Date: 2026-12-01
Session ID: Budgeting Model Investigation
Owner: Bill Lyon

## Start Checkpoint

Time: Not recorded

Objective:
- Refresh project context, validate Check Overrides, and investigate dashboard spending reconciliation.

Planned tasks:
- Trace the two check overrides through category reporting.
- Reconcile Actual YTD Spend with the YTD category table.
- Assess the annual spending basis against the documented budgeting purpose.

Expected files to touch:
- Documentation only if a decision record or session log is requested.

## Midpoint Checkpoint

Time: Not recorded

Tasks completed so far:
- Validated CHECK 5354: $3,934.00 assigned to Health & Wellness.
- Validated CHECK 5355: $170.00 assigned to Home.
- Confirmed both checks contribute to category actuals without being counted twice in bank expenses.
- After a fresh import, the reported category actuals were $3,994.37 for Health & Wellness and $1,760.14 for Home. Earlier differing results reflected a different or stale imported state.
- Reconciled the reported dashboard values using the December 1 statement exports and the existing calculation functions.

Files touched:
- None during the read-only validation and investigation.

Decisions made:
- Check Overrides can be considered validated and closed for the tested transactions.

Blockers or risks:
- The category table and annual spending figures can use different spending bases.
- Unmatched bank expenses are not included in category actuals.

Plan adjustments:
- Investigate the annual budgeting model before choosing a product decision.

## End Checkpoint

Time: Not recorded

Final tasks completed:
- Confirmed Actual YTD Spend of $71,136.78 and YTD Category Actuals of $85,534.51 for the validated import.
- Recorded the user's independent Excel validation: the KPI matches 2026 bank debits and checks after excluding card-payment transactions, Chase credit-card autopays, and transactions of $10,000 or more.
- Reconciled the $14,397.73 category-table excess: $18,383.02 in categorized card purchases less $3,985.29 in unmatched bank expenses.
- Identified that the annual KPI, Budget Remaining, annual tracking chart, and Annual Guidance use a different spending basis from the category table in the validated Cashflow-mode import.
- Created the [annual budgeting model decision memo](../docs/decisions/annual-budgeting-model-decision.md) as a product-level recommendation.

Final files touched:
- `docs/decisions/annual-budgeting-model-decision.md`
- `session-logs/2026-12-01-budgeting-model-investigation.md`

Validation and test results:
- Check Overrides: CHECK 5354 and CHECK 5355 traced from their configuration and bank records into category actuals and the YTD table.
- KPI calculation: $71,136.78 independently reproduced in Excel as reported by the user; the existing calculation was also reproduced with the validated statement exports.
- Category table: $85,534.51 reproduced; all supplied category values matched the in-memory calculation.
- Reconciliation: $71,136.78 + $18,383.02 - $3,985.29 = $85,534.51.
- No code changes, implementation, Playwright, or browser automation were performed.

Outstanding blockers:
- Product decision on the annual budgeting basis remains pending.

Carry-forward tasks:
- Review the decision memo and resolve the documented product questions.

Next session priority:
- Decide whether annual budget reporting should use the Budget-mode spending basis.

## Daily Summary

What moved forward:
- Check Overrides validated.
- Dashboard KPI and category-table reconciliation completed.
- Annual budgeting-model inconsistency documented in a decision memo.

What was deferred:
- Product decision and any implementation.

Key notes:
- Branch: `recovery-7399dd9`
- Baseline commit at investigation: `35ae483`
- The decision memo and this session log were created as uncommitted documentation.
- The Excel validation was reported in the session discussion; no `discussion/` directory or saved Excel validation report was found in the repository.
