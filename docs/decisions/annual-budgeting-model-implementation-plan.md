# Annual Budgeting Model Implementation Plan

Date: 2026-12-09

## Status

Ready for implementation planning; no code has been changed by this document.

The decision for this plan is approved: annual budget-comparison outputs use the Budget spending basis, regardless of the currently selected display mode. This plan follows that decision and does not reopen it.

The [decision memo](annual-budgeting-model-decision.md) still says the recommendation is pending. Align its status with the approved decision when implementation is undertaken.

## Goal

Use one consistent spending basis for the annual Actual YTD Spend, Budget Remaining, annual tracking chart, and Annual Guidance:

> Eligible bank expenses plus eligible credit-card purchases, excluding card-payment transfers.

Use the existing Budget-mode import build as the source of that basis. Preserve existing transaction eligibility and outlier handling.

## Scope

### In scope

- Selecting Budget-mode monthly rows as the source for annual calculations even while Cashflow mode is displayed.
- Calculating annual actuals and all dependent annual values from those rows.
- Ensuring Budget-mode rows are available in memory after a fresh import and after restoring saved state.
- Focused regression tests for the real annual calculation path and the existing persistence-order test.
- Clear handling when Budget-mode annual data is unavailable.

### Out of scope

- Changing Cashflow or Budget monthly KPI semantics.
- Changing transaction parsing, categorization, check overrides, transfer detection, or the $10,000 outlier threshold.
- Making category totals equal total spending. Unmatched and uncategorized transactions can make them differ.
- Adding a bank-only annual view.
- Refactoring `script.js` into modules or changing unrelated persistence behavior.

## Current Code Path

- `runRawImports` builds both Cashflow and Budget rows, persists both sets with `persistModeRows`, and places only the selected mode in `state.rows`.
- `loadSavedRowsForMode("budget")` can read the saved Budget rows; `tryRestoreComputedState` currently restores only the active rows and does not load the Budget rows into a separate in-memory source.
- `computeAnnualTracking` currently reads the active rows through `rowsForYear` and infers the spending basis by comparing `knownExpensesTotal` to bank expenses.
- `renderAnnualSummary`, `renderDashboardTrendlines`, and `renderSpikeNarrative` consume the result from `computeAnnualTracking`.
- Architecture Review #3 identifies `script.js` shared state and persistence/mode coupling as risks, recommends targeted feature changes, and notes that existing tests do not execute the real `script.js`.

## Proposed Implementation

1. Add a dedicated in-memory collection for annual Budget-mode rows, initialized with the rest of `state`.
2. On a successful import, assign the freshly built Budget rows to that collection before rendering, regardless of the selected mode. This makes annual reporting work during the current session even if localStorage writes fail.
3. During restore, load the saved Budget-mode rows using the existing mode-row storage key. If the active restored rows are already Budget mode and no separate Budget rows are available, they may be used as the Budget source.
4. Preserve the in-memory Budget rows when `applySavedModeRows` changes the active display mode. Clearing file inputs must not discard the saved import's annual source.
5. Add a narrow helper to select and sort Budget rows for a requested year. Do not change the general `rowsForYear` helper, which is also used by category analysis.
6. Update `computeAnnualTracking` to use only the selected Budget rows for its annual spending inputs. Remove the active-mode inference. Do not calculate Budget spending as `bankExpensesObserved + cardPurchasesObserved` on Cashflow rows: in Cashflow mode the latter may represent bank card-payment transfers rather than card-statement purchases.
7. Keep existing downstream formulas and output rendering. If no valid Budget rows are available while Cashflow rows are active, report that annual Budget-basis data is unavailable and prompt for a fresh import; do not silently substitute Cashflow totals.

## Calculations

For each month with a Budget row:

- Actual spending = that row's observed bank expenses + observed card purchases, as produced by the Budget build.
- Actual YTD = sum of those monthly actuals through the latest available month.
- Annual budget = configured monthly budget × 12.
- Budget-to-date = configured monthly budget × latest available month number.
- YTD variance = Actual YTD − Budget-to-date.
- Budget remaining = Annual budget − Actual YTD.
- Remaining-month target and needed reduction retain their existing formulas, using the corrected Actual YTD and remaining budget.
- Cumulative actual series accumulates the same monthly Budget-basis actuals; future months remain null.

Income YTD and the existing budget and month-boundary formulas remain unchanged.

## Functions and State Touch Points

- `state`: add the in-memory Budget-row collection.
- `runRawImports`: populate it from `builtBudget` before rendering.
- `tryRestoreComputedState`: restore the saved Budget rows, with the documented fallback for active Budget rows.
- `applySavedModeRows`: ensure changing the active mode does not replace or clear the annual Budget source.
- `loadSavedRowsForMode`: reuse for loading persisted Budget rows; avoid changing its general mode semantics.
- `computeAnnualTracking`: select Budget rows and calculate the annual results from them.
- `renderAnnualSummary`, `renderDashboardTrendlines`, `renderSpikeNarrative`: verify the corrected returned values appear consistently; change only if necessary to surface unavailable Budget data.

Do not modify `buildSnapshotFromRawUploads` unless a regression test proves that its existing Budget rows do not already represent the required basis.

## Regression Tests

Tests must exercise the production annual calculation path, not reimplement its formulas in mocks. A focused Node VM harness with minimal browser/storage stubs is preferred if it can load the real `app/script.js` without invoking full UI bootstrap. If that is not practical, add the smallest test seam needed to exercise the production calculation without broad restructuring.

Required cases:

1. **Mode independence:** with Cashflow active and Budget rows available, annual results use Budget rows; with Budget active, the same source values produce the same annual spending results.
2. **Transfer exclusion and no double count:** include a card-payment transfer in the Cashflow data and card-statement purchase in Budget rows; assert annual actual includes the purchase once and excludes the transfer.
3. **Validated reconciliation:** assert `$71,136.78 + $18,383.02 = $89,519.80` for annual Actual YTD on the validated fixture. Do not assert equality with the `$85,534.51` category total; the documented `$3,985.29` unmatched bank expenses are absent from category actuals.
4. **Dependent outputs:** assert Budget Remaining, YTD variance, remaining-month target, needed reduction, and cumulative actuals derive from the same Budget-basis monthly values.
5. **Uncategorized and unmatched spending:** assert total spending still includes eligible bank expenses and card purchases even when category actuals omit them.
6. **Outlier preservation:** assert the Budget-row totals preserve the current exclusion of transactions at or above `$10,000`.
7. **Missing or malformed Budget rows:** when Cashflow rows are active, annual reporting must surface unavailable Budget-basis data, not fall back to Cashflow `knownExpensesTotal` or add Cashflow bank/card fields.
8. **Legacy active Budget rows:** if the separate Budget-row key is absent but restored active rows are Budget mode, verify they can supply the annual calculation.
9. **Storage failure:** if localStorage writes fail during a fresh Cashflow-mode import, annual reporting still uses the in-memory Budget rows. If storage reads fail on restore, surface unavailable Budget-basis data rather than silently displaying Cashflow totals.
10. Run the existing `npm run test:persistence` regression test unchanged.

For a fixture using the documented `$10,280.58` monthly budget, annual budget should be `$123,366.96` and validated annual remaining budget should be `$33,847.16`. Assertions for budget-to-date and guidance should use the fixture's explicit latest month.

## Risks and Mitigations

| Risk | Mitigation |
|---|---|
| Cashflow `cardPurchasesObserved` may represent card-payment transfers, not card-statement purchases. | Use Budget-mode rows as the source; never add fields from active Cashflow rows to synthesize Budget spending. |
| `persistModeRows` silently catches storage failures. | Keep freshly built Budget rows in memory before rendering; on restore, surface unavailable data if the persisted Budget rows are missing or invalid. |
| Old saved imports may lack the Budget-mode row key. | Use active rows only when they are known to be Budget mode; otherwise request a fresh import rather than showing a misleading annual total. |
| Storage reads or writes may be blocked independently. | Test fresh-import behavior with failed writes and restore behavior with failed reads; keep the in-memory source for the active session and explicitly report unavailable restored data. |
| Active-mode changes may replace `state.rows`. | Keep annual Budget rows separate from active display rows and test switching modes. |
| Category totals do not include unmatched or uncategorized transactions. | Validate total spending against the documented reconciliation, not against category totals. |
| `computeAnnualTracking` is called by multiple render paths, and rendering is coupled to shared state. | Keep calculation deterministic and side-effect-free; make no rendering or module-structure refactor as part of this change. |
| A test could pass while exercising a mock rather than production logic. | Exercise the actual annual calculation function and retain the existing initialization regression test as a separate check. |

## Implementation Sequence

1. Add a focused test harness and failing regression cases for mode independence, transfer exclusion, and missing Budget rows.
2. Add the separate in-memory Budget-row source and populate it during import and restore.
3. Update annual row selection and `computeAnnualTracking` to consume only the Budget basis.
4. Surface the missing-Budget-data case without falling back to Cashflow results.
5. Verify all annual output consumers, then run the targeted new tests and `npm run test:persistence`.
6. Review the diff for changes outside this scope and align the decision memo's status with the approved decision.

## Acceptance Criteria

- Annual Actual YTD is based on Budget-mode spending regardless of selected display mode.
- Card-payment transfers are not counted as spending in the annual Budget basis, and card purchases are included once.
- Annual summary, chart, and guidance agree on the same Actual YTD and dependent values.
- Missing Budget-mode data cannot silently produce a Cashflow-basis annual result.
- Monthly KPIs, category reporting, transaction categorization, and existing exclusions remain unchanged.
- Focused tests execute production annual calculation logic and the existing persistence test passes.
