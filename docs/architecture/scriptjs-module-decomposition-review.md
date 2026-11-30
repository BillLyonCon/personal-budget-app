# Architecture Review #3: script.js Module Decomposition

Date: 2026-11-30

## Status

Complete.

This review analyzes the structure of `app/script.js` to identify its natural module boundaries, coupling and risk, before any future implementation work is considered.

Architecture review only.

No code was modified.

No implementation was performed.

References:

- [configuration-review.md](configuration-review.md) (Architecture Review #1, baseline)
- [credit-card-overrides-review.md](credit-card-overrides-review.md) (Architecture Review #2)

---

## Executive Summary

- `app/script.js` is 2,270 lines containing 87 functions. It is loaded as a plain `<script>` tag and uses global function declarations and one global mutable `state` object. It has no module system.
- It contains eleven responsibility regions: foundation, persistence, mode semantics, configuration loading, transaction processing and categorization, import orchestration, profile, navigation, reporting calculations, dashboard rendering, and bootstrap and event wiring.
- Primary architectural finding: coupling, not file size, is the main risk. Three high fan-out hubs (`bindUi`, `runRawImports`, `renderAll`) and shared mutable state tie most regions together.
- Overall recommendation: the current structure is understandable. No decomposition is justified by line count alone, and future work should favor targeted feature changes.

---

## Current Structure

| Region | Lines (approx.) | Share | Primary functions |
|---|---|---|---|
| Foundation | 1-106, 267-305, 923-946 | ~7% | `parseCsv`, `splitCsvLine`, `readTextFromUrl`, `toNum`, `parseDateToMonth` |
| Persistence | 108-158, 235-257, 2080-2092 | ~6% | `persistComputedState`, `persistModeRows`, `loadSavedRowsForMode`, `tryRestoreComputedState`, `applySavedModeRows` |
| Mode semantics | spread over 160-233, 1248-1267, 2069-2078 | ~4% | `normalizeRowsForMode`, `getKnownForMonthFromModeRows`, `updatePipelineKnownExpensesDefinition` |
| Configuration loading | 416-842 | ~19% | `parseBudgetConfigCsv`, `parseBankRulesCsv`, `loadBudgetConfig`, `loadBankRules`, `loadCheckOverrides` |
| Transaction processing and categorization | 845-1131 | ~10% | `buildSnapshotFromRawUploads`, `matchBankRuleByDescription`, `flagOutliersInTransaction` |
| Import orchestration | 1941-2114 | ~8% | `runRawImports`, `parseInputFile`, `clearImports` |
| Profile | 1137-1246 | ~5% | `saveProfile`, `resetProfile`, `loadProfileFromStorage` |
| Navigation | 1248-1314 | ~3% | `applyRoute`, `routeFromHash`, `updateTopMeta` |
| Reporting calculations | 1316-1343, 1484-1557, 1669-1753 | ~6% | `computeYtdCategoryAnalysis`, `computeAnnualTracking` |
| Dashboard rendering | 1345-1939 | ~21% | `renderAll`, `renderKpis`, `renderYtdCategoryAnalysis`, `renderDashboardTrendlines` |
| Bootstrap and event wiring | 2116-2267 | ~7% | `bindUi` |

About 9% of the file is dead code (see Review #1). It is interleaved with the live regions.

---

## Key Findings

### Finding 1: Distinct responsibility regions already exist

- The file is laid out in roughly contiguous regions, each with a recognizable purpose and, in several cases, its own state fields, DOM ids or storage key.
- Examples: profile code (1137-1246) has its own storage key and DOM ids; configuration parsing and loading (416-842) is a contiguous block under the Phase 2 banner; reporting calculations such as `computeYtdCategoryAnalysis` and `computeAnnualTracking` contain no DOM access and are separate from their renderers.
- The regions exist in the code today even though they are not separated into modules.

### Finding 2: Coupling is the primary architectural risk

Three functions act as high fan-out hubs:

- **`bindUi`:** 152 lines and 21 callees. It combines profile initialization, default budget setup, event wiring, routing, the startup load sequence and restore.
- **`runRawImports`:** 80 lines and 16 callees. It spans configuration loading, parsing, building, persistence, rendering, routing and status.
- **`renderAll`:** 10 callees, feeding a render chain in which `renderYearSelector`, `renderMonthSelector` and `renderKpis` also call the trendline and narrative renderers. Those renderers run more than once per refresh.

### Finding 3: Shared mutable state drives most coupling

- **`state.rows`:** written by `applySavedModeRows`, `tryRestoreComputedState`, `runRawImports`, `loadDefaultCsv` and `bindUi`, and read by about 15 functions.
- **`state.meta`:** written by persistence code and read by persistence, mode logic, UI and import.
- **`state.categoryActualByMonth`:** written by the build function and by restore, and read by YTD analysis.
- **`state.budgetByCategory`:** written in three places (`bindUi` defaults, `loadBudgetCategories` and `loadBudgetConfig`), so its final value depends on load order.
- Some render functions also write state (`renderKpis` writes `selectedMonth` and `selectedYear`).

### Finding 4: Financial logic is concentrated

- `buildSnapshotFromRawUploads` (139 lines, 993-1131) contains outlier handling, bank and card categorization, monthly aggregation and the Cashflow/Budget rules.
- Bank and card categorization are inline within it (about 1045-1103). They are not separate functions.
- It writes `state.categoryActualByMonth`, `outliersByMonth` and `phase3Stats`, and runs twice per import (2034-2035), so each run overwrites those fields.
- This is the region that Review #2's card override work would touch.

### Finding 5: Test coverage gap

- `package.json` defines one test script, `test:persistence`, which runs `tests/test-init-order-regression.js`.
- That test mirrors the startup logic of `bindUi` with mock functions (comments at lines 43 and 115). It does not load `app/script.js`.
- No automated test executes the real `script.js`.

---

## Module Candidates

| Candidate | Responsibility | Risk Level | Relative Effort |
|---|---|---|---|
| Utilities | CSV, number and date primitives | Low | Small |
| Config Parsing | Pure parse and validation of `Budget.csv` and Bank rules | Low | Small |
| Config Loading | Fetch config files and write results to state | Medium | Medium |
| Reporting Calculations | YTD and annual figures | Low to Medium | Small to Medium |
| Profile | Name and preferred mode | Low to Medium | Small |
| Navigation | Route handling and top meta | Low to Medium | Small |
| Persistence | Save and restore imports and per-mode rows | High | Large |
| Mode Semantics | Cashflow vs Budget rules | High | Large |
| Categorization and Aggregation | Build monthly rows and category actuals | High | Medium to Large |
| Dashboard Rendering | All dashboard DOM output | High | Large |
| Import and Bootstrap | Import sequencing and startup wiring | High | Large |

---

## Coupling Summary

- **Shared state:** `state.rows`, `state.meta`, `categoryActualByMonth` and `budgetByCategory` are read or written across several regions.
- **Startup-order sensitivity:** the startup load sequence in `bindUi` determines the final value of shared fields (notably `budgetByCategory`). The existing regression test models this sequence in mocks rather than running the real code.
- **Persistence and rendering coupling:** `applySavedModeRows` (persistence) calls `renderAll`, and `getKnownForMonthFromModeRows` (a KPI path) reads saved rows from storage.
- **Duplicated mode logic:** the `knownExpensesTotal` rule exists in the build function (1118-1126) and in `normalizeRowsForMode` (160-176). The current mode is held in three places: the DOM select, `state.meta.calcMode` and `profile.preferredMode`.

---

## Conclusions

### Safe candidates

- Utilities
- Config Parsing
- Reporting Calculations

These have no DOM access and little or no shared state. They are pure or nearly pure, so any error would be local and easy to detect.

### Moderate-risk candidates

- Profile
- Navigation
- Config Loading

These are small or contiguous, but each has a coupling that needs care: the profile's `change` event reaches persistence code, `applyRoute` is called from import and bootstrap, and config loading depends on the three-way `budgetByCategory` writes and startup order.

### High-risk candidates

- Persistence
- Mode Semantics
- Categorization and Aggregation
- Dashboard Rendering
- Import and Bootstrap

These are the shared-state hubs. They determine financial output or startup behavior, are entangled with each other, and are not covered by any test that runs the real code.

---

## Architectural Decisions

Accepted:

- `script.js` already contains identifiable module boundaries.
- Coupling is a larger risk than file size.
- No decomposition is justified solely because of line count.
- Future work should favor targeted feature changes over structural refactoring.

Rejected:

- Refactoring based solely on file length.
- Large-scale decomposition before better test coverage exists.

---

## Open Questions

- Which of the three sources (DOM select, `state.meta.calcMode`, `profile.preferredMode`) is intended to be authoritative for the current mode?
- Is the repeated rendering through `renderAll`, `renderYearSelector` and `renderKpis` intentional?
- Is the Budget build's overwriting of `categoryActualByMonth` and `phase3Stats` on every import intended? (Also Review #1, Open Question 3.)
- Is the lack of a test that loads the real `script.js` a known gap?

---

## Final Recommendation

- The current architecture is understandable: the responsibility regions are identifiable, and several are already isolated in the code.
- File size is not the primary risk.
- Coupling (shared mutable state and the three hub functions) and the lack of tests that execute the real `script.js` are the primary risks.
- Future changes should focus on isolated features rather than broad restructuring.
