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
  vm.runInContext(`
    state.rows = ${JSON.stringify(cashflowRows)};
    state.budgetRows = ${JSON.stringify(budgetRows)};
    state.meta.calcMode = "cashflow";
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

  assert.strictEqual(vm.runInContext("computeAnnualTracking('2026')", context), null,
    "Cashflow rows must not be used as a fallback annual basis");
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
    parseInputFile = async () => [];
    buildSnapshotFromRawUploads = (bank, card1, card2, mode) =>
      mode === "budget" ? ${JSON.stringify(budgetRows)} : ${JSON.stringify(cashflowRows)};
    renderAll = () => {};
    updatePipelineKnownExpensesDefinition = () => {};
    applyRoute = () => {};
  `, context);

  await vm.runInContext("runRawImports()", context);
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
