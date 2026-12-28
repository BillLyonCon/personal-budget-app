#!/usr/bin/env node

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const scriptPath = path.join(__dirname, "..", "app", "script.js");
const source = fs.readFileSync(scriptPath, "utf8");
const withoutBootstrap = source.replace(/\nbindUi\(\);\s*$/, "\n");

assert.notStrictEqual(withoutBootstrap, source, "expected to remove the app bootstrap call");

function createAppContext(storageValues = new Map(), storageOptions = {}) {
  const localStorage = {
    getItem(key) {
      if (storageOptions.failReads) throw new Error("storage read blocked");
      return storageValues.has(key) ? storageValues.get(key) : null;
    },
    setItem(key, value) {
      if (storageOptions.failWrites) throw new Error("storage write blocked");
      storageValues.set(key, String(value));
    },
  };
  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    document: {
      getElementById(id) {
        if (id === "bank-csv-input" || id === "card1-csv-input" || id === "card2-csv-input") {
          return { files: [{}] };
        }
        if (id === "calc-mode-input") return { value: "cashflow" };
        return { textContent: "", value: "" };
      },
    },
    localStorage,
    window: { location: {} },
  });

  vm.runInContext(withoutBootstrap, context, { filename: scriptPath });
  return { context, storageValues };
}

function setRows(context, cashflowRows, budgetRows) {
  const year = String((cashflowRows[0] && cashflowRows[0].month) || "2026").slice(0, 4);
  vm.runInContext(`
    state.rows = ${JSON.stringify(cashflowRows)};
    state.budgetRows = ${JSON.stringify(budgetRows)};
    state.meta.calcMode = "cashflow";
    state.budgetConfigYear = ${JSON.stringify(year)};
    state.budgetConfigStatus = "loaded";
    state.budgetConfigValidation = { sumAllBudgets: 10280.58 };
  `, context);
}

function closeTo(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 0.005, `${message}: expected ${expected}, got ${actual}`);
}

function runAnnualBasisTest() {
  const { context } = createAppContext();
  const months = Array.from({ length: 8 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}`);
  const cashflowRows = months.map((month, index) => ({
    month,
    bankExpensesObserved: index < 7 ? 9000 : 71136.78 - 7 * 9000,
    cardPurchasesObserved: index === 7 ? 18383.02 : 0,
    knownExpensesTotal: index < 7 ? 9000 : 71136.78 - 7 * 9000,
    incomeTotalForMonth: 0,
  }));
  const budgetRows = months.map((month, index) => ({
    month,
    bankExpensesObserved: index < 7 ? 9000 : 18519.80,
    cardPurchasesObserved: index < 7 ? 1000 : 1000,
    knownExpensesTotal: index < 7 ? 10000 : 19519.80,
    incomeTotalForMonth: 0,
  }));

  setRows(context, cashflowRows, budgetRows);
  const annual = vm.runInContext("computeAnnualTracking('2026')", context);

  assert.ok(annual, "annual data should be available");
  closeTo(annual.actualYtd, 89519.80, "Budget-basis Actual YTD");
  closeTo(annual.annualBudget, 123366.96, "Annual Budget");
  closeTo(annual.remainingBudget, 33847.16, "Budget Remaining");
  closeTo(annual.budgetYtd, 82244.64, "Budget-to-date through August");
  closeTo(annual.varianceYtd, 7275.16, "YTD variance through August");
  closeTo(annual.cumulativeActual[7], 89519.80, "Cumulative actual through August");

  vm.runInContext(`state.rows = ${JSON.stringify(budgetRows)}; state.meta.calcMode = "budget";`, context);
  const budgetModeAnnual = vm.runInContext("computeAnnualTracking('2026')", context);
  closeTo(budgetModeAnnual.actualYtd, 89519.80, "Actual YTD while Budget mode is active");

  vm.runInContext(`
    state.categoryActualByMonth = {
      "2026-08": { "Health & Wellness": 70000, Home: 15534.51 }
    };
    state.budgetByCategory = {};
  `, context);
  const categoryAnalysis = vm.runInContext("computeYtdCategoryAnalysis('2026')", context);
  const categoryActuals = categoryAnalysis.categories.reduce((sum, item) => sum + item.ytdActual, 0);
  closeTo(categoryActuals, 85534.51, "Category Actuals remain unchanged");
}

function runUncategorizedReportingTest() {
  const { context } = createAppContext();
  const bankRows = [
    { "Posting Date": "01/05/2026", Amount: "-25.00", Description: "UNKNOWN MERCHANT" },
    { "Posting Date": "01/06/2026", Amount: "-40.00", Description: "PUBLIX CHECK", "Check or Slip #": "5355" },
    { "Posting Date": "01/07/2026", Amount: "-10.00", Description: "PUBLIX STORE" },
    { "Posting Date": "01/08/2026", Amount: "-10000.00", Description: "UNKNOWN LARGE" },
    { "Posting Date": "01/09/2026", Amount: "-60.00", Description: "Payment to Chase Card" },
    { "Posting Date": "01/10/2026", Amount: "500.00", Description: "PAYROLL" },
  ];
  const cardRows = [
    { Type: "Sale", Amount: "-15.75", "Post Date": "01/11/2026", Description: "BLANK CATEGORY", Category: "" },
    { Type: "Sale", Amount: "-20.00", "Post Date": "01/12/2026", Description: "CATEGORIZED", Category: "Shopping" },
    { Type: "Return", Amount: "-40.00", "Post Date": "01/13/2026", Description: "RETURN", Category: "" },
    { Type: "Sale", Amount: "-10000.00", "Post Date": "01/14/2026", Description: "CARD OUTLIER", Category: "" },
    { Type: "Sale", Amount: "10.00", "Post Date": "01/15/2026", Description: "POSITIVE SALE", Category: "" },
  ];

  vm.runInContext(`
    state.checkOverrides = { "5355": { category: "Home", subcategory: "" } };
    state.bankRulesRows = [{ matchText: "publix", category: "Groceries", subcategory: "" }];
  `, context);

  const budgetRows = vm.runInContext(
    `buildSnapshotFromRawUploads(${JSON.stringify(bankRows)}, ${JSON.stringify(cardRows)}, [], "budget")`,
    context,
  );
  vm.runInContext(`
    state.rows = ${JSON.stringify(budgetRows)};
    state.budgetRows = ${JSON.stringify(budgetRows)};
    state.budgetByCategory = { Home: 100, Groceries: 100, Shopping: 100 };
    state.budgetConfigValidation = { sumAllBudgets: 300 };
    state.budgetConfigYear = "2026";
    state.budgetConfigStatus = "loaded";
  `, context);

  const monthlyRow = budgetRows[0];
  closeTo(monthlyRow.bankExpensesObserved, 75, "eligible bank expenses");
  closeTo(monthlyRow.cardPurchasesObserved, 35.75, "eligible card purchases");

  const categoryMap = vm.runInContext("state.categoryActualByMonth['2026-01']", context);
  closeTo(categoryMap.uncategorized, 40.75, "unmatched bank and blank-category card actuals");
  closeTo(categoryMap.Home, 40, "check override precedence");
  closeTo(categoryMap.Groceries, 10, "Bank Rule category");
  closeTo(categoryMap.Shopping, 20, "Chase card category");

  const analysis = vm.runInContext("computeYtdCategoryAnalysis('2026')", context);
  const uncategorized = analysis.categories.find((category) => category.category === "uncategorized");
  assert.ok(uncategorized, "YTD table data should include Uncategorized");
  assert.strictEqual(uncategorized.displayName, "Uncategorized");
  closeTo(uncategorized.ytdBudget, 0, "Uncategorized YTD Budget");
  closeTo(uncategorized.ytdActual, 40.75, "Uncategorized YTD Actual");
  closeTo(uncategorized.variance, 40.75, "Uncategorized variance");

  const categoryActuals = analysis.categories.reduce((sum, category) => sum + category.ytdActual, 0);
  const annual = vm.runInContext("computeAnnualTracking('2026')", context);
  closeTo(categoryActuals, 110.75, "category actuals reconcile to eligible spending");
  closeTo(annual.actualYtd, 110.75, "Option B Actual YTD remains unchanged");
}

function runRestoreTest() {
  const budgetRows = [{
    month: "2026-08",
    bankExpensesObserved: 70000,
    cardPurchasesObserved: 19519.80,
    knownExpensesTotal: 89519.80,
    incomeTotalForMonth: 0,
  }];
  const storageValues = new Map([
    ["budgetApp.rows.v1", JSON.stringify([{ month: "2026-08", bankExpensesObserved: 71136.78, cardPurchasesObserved: 18383.02, knownExpensesTotal: 71136.78 }])],
    ["budgetApp.meta.v1", JSON.stringify({ source: "pipeline-import", importedAt: "2026-12-01T00:00:00Z", calcMode: "cashflow" })],
    ["budgetApp.rows.budget.v1", JSON.stringify(budgetRows)],
    ["budgetApp.modeRowsImportedAt.v1", "2026-12-01T00:00:00Z"],
  ]);
  const { context } = createAppContext(storageValues);

  assert.strictEqual(vm.runInContext("tryRestoreComputedState()", context), true, "saved state should restore");
  const restoredBudgetRows = vm.runInContext("state.budgetRows", context);
  assert.strictEqual(restoredBudgetRows.length, 1, "Budget-mode rows should restore separately from active rows");
  assert.strictEqual(restoredBudgetRows[0].knownExpensesTotal, 89519.80);
}

function runMismatchedSavedRowsTest() {
  const storageValues = new Map([
    ["budgetApp.rows.v1", JSON.stringify([{ month: "2026-08", bankExpensesObserved: 71136.78, cardPurchasesObserved: 0 }])],
    ["budgetApp.meta.v1", JSON.stringify({ source: "pipeline-import", importedAt: "2026-12-02T00:00:00Z", calcMode: "cashflow" })],
    ["budgetApp.rows.budget.v1", JSON.stringify([{ month: "2026-08", bankExpensesObserved: 70000, cardPurchasesObserved: 19519.80 }])],
    ["budgetApp.modeRowsImportedAt.v1", "2026-12-01T00:00:00Z"],
  ]);
  const { context } = createAppContext(storageValues);

  assert.strictEqual(vm.runInContext("tryRestoreComputedState()", context), true, "active rows should restore");
  assert.strictEqual(vm.runInContext("state.budgetRows.length", context), 0,
    "Budget rows from a different import must not be used");
  assert.strictEqual(vm.runInContext("computeAnnualTracking('2026')", context), null,
    "mismatched mode rows must not produce an annual total");
}

function runLegacyBudgetRestoreTest() {
  const activeBudgetRows = [{
    month: "2026-08",
    bankExpensesObserved: 70000,
    cardPurchasesObserved: 19519.80,
    knownExpensesTotal: 0,
    incomeTotalForMonth: 0,
  }];
  const storageValues = new Map([
    ["budgetApp.rows.v1", JSON.stringify(activeBudgetRows)],
    ["budgetApp.meta.v1", JSON.stringify({ source: "pipeline-import", calcMode: "budget" })],
  ]);
  const { context } = createAppContext(storageValues);

  assert.strictEqual(vm.runInContext("tryRestoreComputedState()", context), true, "legacy Budget-mode state should restore");
  const restoredAnnual = vm.runInContext("computeAnnualTracking('2026')", context);
  closeTo(restoredAnnual.actualYtd, 89519.80, "legacy active Budget rows");
}

function runMissingBudgetRowsTest() {
  const { context } = createAppContext();
  setRows(context, [{
    month: "2026-08",
    bankExpensesObserved: 71136.78,
    cardPurchasesObserved: 18383.02,
    knownExpensesTotal: 71136.78,
  }], []);

  const annual = vm.runInContext("computeAnnualTracking('2026')", context);
  assert.strictEqual(annual.hasActualData, false,
    "Cashflow rows must not be used as a fallback annual basis");
  assert.strictEqual(annual.actualYtd, null,
    "annual actuals remain unavailable without Budget rows");
  assert.strictEqual(annual.annualBudget, 10280.58 * 12,
    "the selected year's budget remains available without Budget rows");
  assert.ok(annual.cumulativeActual.every((value) => value === null),
    "Cashflow rows must not produce an actual chart series");
}

function runMalformedBudgetRowsTest() {
  const { context } = createAppContext();
  vm.runInContext(`state.budgetRows = [{ month: "2026-08" }];`, context);
  assert.strictEqual(vm.runInContext("computeAnnualTracking('2026')", context), null,
    "rows without a valid spending total must not produce an annual total");

  vm.runInContext(`
    state.budgetRows = [
      { month: "2026-08", bankExpensesObserved: 100, cardPurchasesObserved: 20 },
      { month: "2026-08", bankExpensesObserved: 50, cardPurchasesObserved: 10 }
    ];
  `, context);

  assert.strictEqual(vm.runInContext("computeAnnualTracking('2026')", context), null,
    "duplicate Budget months must not be counted ambiguously");
}

async function runStorageWriteFailureTest() {
  const { context } = createAppContext(new Map(), { failWrites: true });
  const cashflowRows = [{ month: "2026-08", bankExpensesObserved: 71136.78, cardPurchasesObserved: 18383.02, knownExpensesTotal: 71136.78 }];
  const budgetRows = [{ month: "2026-08", bankExpensesObserved: 71136.78, cardPurchasesObserved: 18383.02, knownExpensesTotal: 89519.80 }];

  vm.runInContext(`
    state.vendorMapping = { loaded: true };
    state.budgetCategories = { loaded: true };
    state.bankRulesRows = [{ loaded: true }];
    loadCheckOverrides = async () => {};
    loadBudgetConfig = async (year) => {
      state.budgetConfigYear = year;
      state.budgetConfigStatus = "loaded";
      state.budgetConfigValidation = { sumAllBudgets: 10280.58 };
      return true;
    };
    parseInputFile = async () => [];
    buildSnapshotFromRawUploads = (bank, card1, card2, mode) =>
      mode === "budget" ? ${JSON.stringify(budgetRows)} : ${JSON.stringify(cashflowRows)};
    renderAll = () => {};
    updatePipelineKnownExpensesDefinition = () => {};
    applyRoute = () => {};
  `, context);

  await vm.runInContext("runRawImports()", context);
  assert.strictEqual(vm.runInContext("state.budgetConfigYear", context), "2026",
    "fresh import should load the imported tracking year's budget");
  const annual = vm.runInContext("computeAnnualTracking('2026')", context);
  closeTo(annual.actualYtd, 89519.80, "in-memory Budget rows after storage write failure");
}

function runStorageReadFailureTest() {
  const { context } = createAppContext(new Map(), { failReads: true });
  assert.strictEqual(vm.runInContext("tryRestoreComputedState()", context), false, "blocked storage should not restore stale rows");
  assert.strictEqual(vm.runInContext("computeAnnualTracking('2026')", context), null,
    "blocked storage must not fall back to Cashflow annual totals");
}

const tests = [
  ["annual outputs use Budget rows while Cashflow is active, leaving category actuals unchanged", runAnnualBasisTest],
  ["uncategorized spending appears in YTD categories without changing eligible spending totals", runUncategorizedReportingTest],
  ["restoration loads Budget-mode rows independently", runRestoreTest],
  ["restoration rejects Budget rows from a different import", runMismatchedSavedRowsTest],
  ["legacy active Budget rows can supply annual reporting", runLegacyBudgetRestoreTest],
  ["missing Budget rows do not fall back to Cashflow values", runMissingBudgetRowsTest],
  ["malformed Budget rows do not produce an annual total", runMalformedBudgetRowsTest],
  ["fresh imports retain Budget rows when storage writes fail", runStorageWriteFailureTest],
  ["blocked storage reads do not restore Cashflow totals", runStorageReadFailureTest],
];

async function main() {
  let failed = 0;
  for (const [name, run] of tests) {
    try {
      await run();
      console.log(`PASS ${name}`);
    } catch (error) {
      failed += 1;
      console.error(`FAIL ${name}`);
      console.error(error.stack || error.message);
    }
  }

  process.exitCode = failed ? 1 : 0;
}

main();
