# Configuration Architecture Review (Architecture Review #1)

Date: 2026-11-28
Branch: `recovery-7399dd9`
Baseline commit: `c273357` (includes Check Overrides, commit `6a21c3c`)
Scope: documentation only. No code was changed by this review.

Purpose: capture the current state of the application at the end of Architecture Review #1, before Architecture Review #2 (Credit Card Overrides) begins.

## How to read this document

- **Proven**: directly observed in source (`app/script.js`, `app/index.html`, `app/default-data.js`, `scripts/*.ps1`, `docs/requirements.md`, README) or in the validation runs.
- **Hypothesis**: inferred from code relationships. It is not confirmed by history, execution or the owner.
- **Confidence**: High (no counter-evidence found), Medium (indirect evidence), Low (weak evidence).
- Line numbers refer to `app/script.js` at commit `c273357` unless stated otherwise.
- The analysis was a static text search plus the manual validation runs recorded in the 2026-11-25 session log. Dynamic access, string-built names and the contents of any browser's `localStorage` cannot be seen statically.

---

## 1. Executive Summary

### Current active architecture (Proven, High)

- Static browser application: `app/index.html`, `app/style.css`, `app/script.js`, served locally by `serve.js`. All logic is in one file, `app/script.js`.
- Configuration is loaded from CSV files at runtime. The files that currently drive behavior are:
  - `data/config/Budget.csv`: budgets.
  - `data/config/Bank rules.csv`: bank expense categorization.
  - `data/config/Check overrides.csv`: check-number overrides.
- The user supplies three CSV files in the Import Pipeline: one bank file and two credit card files.
- Bank expenses are categorized by Check Override, then Bank Rule, otherwise they stay unmatched.
- Credit card purchases use the Chase `Category` column as-is and are categorized only in Budget mode.
- Results are stored in `localStorage` and restored on reload.

### Major findings

1. **Three config files are active.** `Budget.csv`, `Bank rules.csv` and `Check overrides.csv` (Proven, High).
2. **Two processed CSVs are loaded but do not influence output.**
   - `vendor-category-mapping.csv` is loaded; its only content consumer, `findCategoryByVendor`, has no callers.
   - `budget-categories.csv` is loaded and merged, then overwritten by `Budget.csv`; `state.budgetCategories` itself is only checked for emptiness.
3. **Dead code is substantial.** There are 9 functions with no callers plus 1 reachable only from dead code. There are also 4 `localStorage` keys with no live reader, 2 unreferenced constants and 8 write-only or unconsumed state properties (section 5).
4. **Several configuration concepts exist in more than one place.** Examples are budget amounts (three layers), category assignment paths (four) and category naming (three helpers) (section 4).
5. **Category names are coupled by convention only.** No file defines the valid category list, and no check was found that compares categories across `Budget.csv`, `Bank rules.csv`, `Check overrides.csv` and Chase categories.
6. **README does not match the code in places** (Proven, High):
   - It says Bank rules apply to credit card purchases; the code applies them only to bank expenses.
   - It does not list `Check overrides.csv`.
   - It still has a "Getting Started (Planning Phase)" section.
   - It hard-codes counts: 23 categories, $10,280.58 and 26 rules.
7. **Categorization statistics are collected but never displayed** (`phase3Stats`, `bankRulesValidation`) (Proven, High).

### Future configuration gaps (evidence in section 3)

- Credit card overrides (only bank checks can be overridden).
- A category master list.
- Hard-coded rules: the outlier threshold, card-payment description patterns and bank file column names.
- Income backfill, obligations and savings goals: described in the requirements or present as data files, but not wired into the app.

---

## 2. Configuration Inventory

| # | File / source | Purpose | Owner | Source of truth | Load location | Failure behavior | Dependencies |
|---|---|---|---|---|---|---|---|
| 1 | `data/config/Budget.csv` | Budget by Category and Subcategory (`Monthly Budget`) | User, edited by hand | **Yes** (README; and it overwrites the other budget layers) | `loadBudgetConfig()` (736), called from the startup block in `bindUi()` | Console warning; empty config; `state.budgetByCategory` is set to `{}` (774) | Monthly Budget KPI and annual tracking; category names must match across files |
| 2 | `data/config/Bank rules.csv` | Classify bank expenses by description substring (`Match Text`, `Category`, `Subcategory`) | User | **Yes** for bank expense categorization (first match wins, CSV order preserved) | `loadBankRules()` (779): startup, and at import if empty | Console warning; empty rules; every bank expense becomes unmatched; import still completes | Category values should exist in `Budget.csv` to be compared against a budget |
| 3 | `data/config/Check overrides.csv` | Override category by check number (`Check Number`, `Category`, `Subcategory`, `Notes`) | User | **Yes**, highest precedence for bank expenses | `loadCheckOverrides()` (803), called only in `runRawImports()` (1999); reloaded on every import; not part of startup | Console warning; empty map; invalid or duplicate rows skipped with a warning (first duplicate wins) | Bank CSV column `Check or Slip #`; negative amounts only |
| 4 | `data/processed/budget-categories.csv` | Workbook-derived budget table (Monthly, Annual, vendor columns) | Derived from the budget workbook | **No** (overwritten by `Budget.csv`) | `loadBudgetCategories()` (483): startup, and at import if empty | Console warning; empty `state.budgetCategories`; app continues | Feeds `state.budgetCategories` and a merge into `state.budgetByCategory` (550) |
| 5 | `data/processed/vendor-category-mapping.csv` | Vendor to category mapping | Derived from the same workbook (`scripts/export-vendor-mapping.ps1`) | **No** | `loadVendorMapping()` (416): startup, and at import if empty | Console warning; empty mapping | Only `findCategoryByVendor` (845), which has no callers |
| 6 | `app/default-data.js` | Hard-coded default budgets and snapshot rows | Developer (code) | **No** | `<script>` tag; `bindUi()` copies the budget map into state (2122-2123) | A missing global is guarded | First layer of `budgetByCategory`; snapshot rows are never referenced |
| 7 | Profile (`localStorage` key `budgetApp.profile.v1`, defaults in `DEFAULT_PROFILE`) | Name and preferred calculation mode | User, via the Profile tab | `localStorage` | `loadProfileFromStorage()` in `bindUi()` | Falls back to defaults | Default calculation mode on the Import Pipeline page |
| 8 | In-code constants | `OUTLIER_THRESHOLD` (15), card-payment patterns (`isCardTransferDescription`, 948), bank column names and the card `Sale` type filter | Developer | Code | Compile-time | Not applicable | See section 3 |

**Cross-cutting behavior (Proven, High):** every loader fails soft with a console message only. No configuration failure is shown in the UI.

---

## 3. Missing Configuration

Only findings with evidence are listed.

| Finding | Evidence | Confidence |
|---|---|---|
| **No credit card override file.** | `docs/requirements.md:27` says "User can override category on any transaction". Card categorization at 1086-1103 uses the Chase category directly, and the comment at 1064 says "do NOT allow any overrides". No card override loader exists. | High |
| **No Chase category to budget category mapping.** | Card purchases enter category totals under the Chase `Category` string unchanged (1086-1103). | High (absence). Whether the names match `Budget.csv` was not audited. |
| **No category master list.** | Category names appear in `Budget.csv`, `Bank rules.csv`, `Check overrides.csv` and Chase data. No file or constant defines the valid set. | High (absence). Impact not measured. |
| **Hard-coded values not in a config file.** | Outlier threshold `OUTLIER_THRESHOLD = 10000` (15). Card-payment description patterns (948-955). Bank column names (`Posting Date`, `Check or Slip #`) and card type `sale`. | High |
| **Income backfill has no loader.** | `incomeBackfill` is initialized to 0 (962) and summed (1119). `data/raw/income/monthly-income-backfill.csv` exists; no app code references it. | High |
| **Obligations have no loader.** | `scripts/materialize-contract-imports.ps1:4` writes `data/processed/obligation-entry-import.csv`. `app/` contains no reference to obligations or that file. `docs/requirements.md` lists obligations management. | High |
| **Savings goals have no implementation.** | `docs/requirements.md` lists savings goals. `app/` contains no savings, goal, rainy day or retirement code. | High |
| **Config validation is not surfaced.** | `bankRulesValidation` is written (786, 793) and never read. `phase3Stats` is updated (1046-1096) and never read. | High |

---

## 4. Duplicated Configuration Concepts

| Concept | Where it exists | Notes | Confidence |
|---|---|---|---|
| **Budget amounts** | `app/default-data.js`, `budget-categories.csv`, `Budget.csv` | All three layers run in order (set at 2122-2123, merged at 550, replaced at 756). `Budget.csv` wins. README also repeats budget facts (23 categories, $10,280.58). | High |
| **Category assignment paths** | Check overrides, Bank rules, Chase category, vendor mapping | Only the first three are active. Only the check-over-bank precedence is documented. | High |
| **Vendor-to-category matching** | `Bank rules.csv` (active); `vendor-category-mapping.csv` (loaded, unused); `inferBankCategory` (344, dead); `inferCardCategoryByDescription` (328, dead) | Three of the four are inactive. | High |
| **Category naming and display** | `normCategory` (307, reachable only from dead code), `normalizeChartCategoryKey` (363), `categoryDisplayName` (370) | `categoryDisplayName` still contains slug entries (for example `maint`, `pest-control`). The only code that produces those slugs is dead. | High (facts); Hypothesis (reason) |
| **Persisted copies of config** | `localStorage` keys `vendorMapping.v1`, `budgetConfig.v1`, `bankRules.v1` | Written only (473, 835, 836). No reader found. | High |
| **Two persisted row layouts** | `rows.v1` (117) and per-mode `rows.cashflow.v1` / `rows.budget.v1` (128-129) | Both are written on every import (2044-2045). Both are read. | High |

---

## 5. Dead Code Inventory (summary)

Method: static text search. Evidence is summarized, not listed exhaustively.

| Category | Count | Items | Confidence |
|---|---|---|---|
| Functions with no callers | 9 | `inferCardCategoryByDescription`, `inferBankCategory`, `parseBudgetCategoryCsv`, `loadAndValidateConfiguration`, `findCategoryByVendor`, `loadBankCardInfoByMonth`, `renderCategoryChart`, `median`, `loadDefaultCsv` | High |
| Functions reachable only from dead code | 1 | `normCategory` (called only from `parseBudgetCategoryCsv`) | Medium |
| Config loaded but unused | 5 | `vendor-category-mapping.csv`, `budget-categories.csv` (values overwritten), `bank-expenses-from-csv.csv` (path constant only), `default-data.js` snapshot rows, `monthly-income-backfill.csv` (no loader) | High, except `budget-categories.csv` at Medium |
| `localStorage` keys written but never read | 3 written, 1 unused | Written only: `vendorMapping.v1`, `budgetConfig.v1`, `bankRules.v1`. Unused constant: `categoryActualByMonth.v2` | High |
| Constants never referenced | 2 | `STORAGE_CATEGORY_ACTUAL_KEY` (High); `BANK_EXPENSES_DETAIL_PATH` (Medium, used only by a dead function) | As noted |
| State properties populated but not consumed | 8 | `categoryVarianceByMonth`, `route`, `bankRulesValidation` (High); `budgetConfigRows`, `vendorMapping`, `budgetCategories`, `phase3Stats`, `bankCardInfoByMonth` (Medium) | As noted |

Notes:
- `renderCategoryChart` writes to `#category-chart`, which does not exist in `app/index.html`. `test-chart.html` defines a separate function with the same name.
- `bankCardInfoByMonth` is read in `renderKpis` (1423) as a fallback, but only a dead function populates it, so it always stays `{}`.
- The source search found no references in `tests/`.

---

## 6. Architecture Timeline

Basis: code relationships only. The order is Hypothesis unless noted.

### Embedded snapshot era (Hypothesis, Medium)
- `app/default-data.js` holds hard-coded snapshot rows with a `baselineExpenses` field, plus default budgets.
- `sourceLabel` (259-263) names `snapshot-default`, `snapshot-csv` and `embedded-default`. The only source ever assigned is `pipeline-import` (2045).
- Comments at 1942 and 2126 say there are no snapshot buttons and only pipeline imports are supported.
- Leftover names: `snapshot-body` (`index.html:209`) and `buildSnapshotFromRawUploads` (993).

### Workbook export era (Hypothesis, Medium)
- `scripts/export-vendor-mapping.ps1` and `scripts/parse-bank-transactions-csv.ps1` write `data/processed/*.csv`.
- `loadVendorMapping` and `loadBudgetCategories` look for columns by header text, with comments such as "Column A" and "Column G".
- The `calculate-ytd-*.ps1` scripts read `vendor-category-mapping.csv`.
- Heuristic categorizers (`inferBankCategory`, `inferCardCategoryByDescription`, `normCategory`) and the `renderCategoryChart` / `categoryVarianceByMonth` structure belong to an early categorization approach. Their order relative to the vendor mapping files cannot be determined.

### Phase-based architecture (Proven order from code comments, High)
- **Phase 2:** configuration loading, `Budget.csv` and `Bank rules.csv` with validation (comments at 35 and 565, `loadAndValidateConfiguration` at 829-830).
- **Phase 3:** categorization with Bank rules for bank expenses and the Chase category for cards (comments at 871, 1045, 1086).
- **Phase 4:** `Budget.csv` replaces the hard-coded budget source (747, 755).
- **Phase 5:** KPIs use the `Budget.csv` sum instead of the manual baseline (1426, 1673).

### Current architecture (Proven, High)
- Runtime-loaded config files: `Budget.csv`, `Bank rules.csv`, and `Check overrides.csv`, with the last loaded only at import.
- The loaders run inline from the startup block and `runRawImports()`; the Phase 2 orchestrator has no callers.
- Two builds per import: Cashflow and Budget (2034-2035). Each build overwrites `state.categoryActualByMonth` and `state.phase3Stats`, so the values left after an import come from the Budget build, regardless of the selected mode.
- The category chart has been replaced by the YTD category table (`index.html:140-149`, `computeYtdCategoryAnalysis` 1484, `renderYtdCategoryAnalysis` 1559).

---

## 7. Current Active Processing Flow

### 7.1 Import and categorization

```mermaid
flowchart TD
    A["Run Import (runRawImports)"] --> B["Load vendor mapping / budget categories / bank rules if empty"]
    B --> C["loadCheckOverrides: reload every import"]
    C --> D["parse 3 CSV uploads"]
    D --> E["buildSnapshotFromRawUploads: Cashflow build"]
    D --> F["buildSnapshotFromRawUploads: Budget build"]
    E --> G["persist rows and state"]
    F --> G
    subgraph Bank["Each bank row"]
        H{"Outlier >= 10,000?"} -->|yes| I["Flag and exclude"]
        H -->|no| J{"Amount > 0?"}
        J -->|yes| K["Income"]
        J -->|no| L{"Card payment description?"}
        L -->|yes| M["Cashflow: card spend total. Budget: skipped"]
        L -->|no| N{"Check Override by Check or Slip #?"}
        N -->|yes| O["Override category"]
        N -->|no| P{"Bank rule match?"}
        P -->|yes| Q["Rule category"]
        P -->|no| R["Unmatched"]
    end
    subgraph Card["Each card row, Budget build only"]
        S{"Type Sale and amount < 0?"} -->|yes| T{"Outlier?"}
        T -->|no| U{"Chase Category present?"}
        U -->|yes| V["Chase category as-is"]
        U -->|no| W["Left uncategorized"]
    end
```

### 7.2 Active versus inactive paths

| Path | Status | Evidence |
|---|---|---|
| Check Override by `Check or Slip #` (expense rows only) | **Active** | 1047-1048, loader called at 1999 |
| Bank rules (`matchBankRuleByDescription`) | **Active** | 872, used at 1048 |
| Chase `Category` for card purchases (Budget build only) | **Active** | 1086-1103 |
| Outlier exclusion (≥ $10,000) | **Active** | 973-990 |
| `Budget.csv` as budget source | **Active** | 736-757 |
| Vendor mapping and `findCategoryByVendor` | **Inactive** (loaded, never applied) | 416, 845 |
| `inferBankCategory`, `inferCardCategoryByDescription`, `normCategory` | **Dead** | 344, 328, 307 |
| `budget-categories.csv` values | **Loaded, overwritten** | 550, then 756 |
| `loadAndValidateConfiguration` and its cache writes | **Dead** | 829-836 |
| `renderCategoryChart` | **Dead** | 1589 |
| `bankCardInfoByMonth` fallback | **Always empty** | 896-919 (dead), read at 1423 |

---

## 8. Future Architecture Candidates

No implementation is proposed. This section records current state only.

| Candidate | Current state (Proven) | Source of the requirement |
|---|---|---|
| **Credit Card Overrides** | Card purchases use the Chase category unchanged. No config file or loader exists. A code comment forbids overrides (1064). | `docs/requirements.md:27` |
| **Category master list** | No list exists. Four sources provide category names. | Section 3 |
| **Income backfill** | `incomeBackfill` always 0. The CSV exists in `data/raw/income/`; nothing loads it. | Code (962, 1119) |
| **Obligations** | A script produces `obligation-entry-import.csv`. No app code references it. | `docs/requirements.md` |
| **Savings goals** | No code. | `docs/requirements.md` |

---

## 9. Open Questions

These need future investigation. They are not hypotheses.

1. Do any browsers still hold data under the write-only `localStorage` keys (`vendorMapping.v1`, `budgetConfig.v1`, `bankRules.v1`)? This cannot be determined from source.
2. Is the README statement that Bank rules apply to credit card purchases intended behavior, or outdated? The code applies them to bank expenses only.
3. After an import, `state.categoryActualByMonth` comes from the Budget build regardless of the selected mode (2034-2035). Is that intended?
4. Do category names agree across `Budget.csv`, `Bank rules.csv`, `Check overrides.csv` and Chase categories? This was not audited.
5. In the validation run on the sample files, 16 bank transactions remained unmatched after the two production check overrides were applied. Which transactions are they?
6. How often do real card exports contain blank `Category` values (recorded in `phase3Stats`, not shown)?
7. What is the intended status of `data/processed/` and the PowerShell scripts that produce it, given that the app no longer uses most of their output?
8. What role, if any, should `default-data.js` snapshot rows still play?
