#!/usr/bin/env node

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const scriptPath = path.join(__dirname, "..", "app", "script.js");
const source = fs.readFileSync(scriptPath, "utf8").replace(/\nbindUi\(\);\s*$/, "\n");
const inputIds = new Set(["bank-csv-input", "card1-csv-input", "card2-csv-input"]);
const importedCardRows = [
  { Type: "Sale", Amount: "-25.00", "Post Date": "01/11/2026", Description: "geico *auto 123", Category: "Bills & Utilities" },
  { Type: "Sale", Amount: "-40.00", "Post Date": "01/12/2026", Description: "AUDIO DESIGN monthly", Category: "Professional Services" },
  { Type: "Sale", Amount: "-11.00", "Post Date": "01/13/2026", Description: "OTHER MERCHANT", Category: "Dining" },
  { Type: "Sale", Amount: "-7.00", "Post Date": "01/14/2026", Description: "GEICO blank category", Category: "" },
  { Type: "Return", Amount: "-100.00", "Post Date": "01/15/2026", Description: "GEICO RETURN", Category: "Bills & Utilities" },
  { Type: "Payment", Amount: "-80.00", "Post Date": "01/16/2026", Description: "AUDIO DESIGN PAYMENT", Category: "Professional Services" },
  { Type: "Sale", Amount: "-10000.00", "Post Date": "01/17/2026", Description: "GEICO LARGE", Category: "Bills & Utilities" },
  { Type: "Sale", Amount: "10.00", "Post Date": "01/18/2026", Description: "GEICO CREDIT", Category: "Bills & Utilities" },
];

function createAppContext(options = {}) {
  const elements = new Map();
  const storage = options.storage || new Map();
  const warnings = [];
  const context = vm.createContext({
    console: {
      log() {},
      warn(...args) { warnings.push(args.join(" ")); },
      error() {},
    },
    document: {
      getElementById(id) {
        if (!elements.has(id)) {
          elements.set(id, {
            files: inputIds.has(id) && options.selectedFiles ? [{}] : [],
            value: id === "calc-mode-input" ? (options.calcMode || "budget") : "",
            textContent: "",
            innerHTML: "",
          });
        }
        return elements.get(id);
      },
    },
    localStorage: {
      getItem(key) { return storage.has(key) ? storage.get(key) : null; },
      setItem(key, value) { storage.set(key, String(value)); },
    },
    window: { location: {} },
  });
  vm.runInContext(source, context, { filename: scriptPath });
  context.state = vm.runInContext("state", context);
  context.readTextFromUrl = async (url) => {
    const filePath = path.resolve(__dirname, "..", "app", url);
    return fs.readFileSync(filePath, "utf8");
  };
  return { context, elements, storage, warnings };
}

function closeTo(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 0.005, `${message}: expected ${expected}, got ${actual}`);
}

async function testLoaderMatcherAndAdvisoryValidation() {
  const { context, warnings } = createAppContext();
  await context.loadCreditCardOverrides();

  assert.strictEqual(context.state.creditCardOverrides.length, 2, "valid CSV rules load despite blank rows");
  assert.ok(warnings.some((warning) => warning.includes("Row 4") && warning.includes("skipped")));
  assert.ok(warnings.some((warning) => warning.includes("Row 5") && warning.includes("skipped")));
  assert.strictEqual(context.state.creditCardOverrides[0].subcategory, "Insurance");
  assert.strictEqual(context.state.creditCardOverrides[0].notes, "Chase calls this Bills & Utilities");
  assert.strictEqual(context.state.creditCardOverrides[1].subcategory, "Audio Equipment");
  assert.strictEqual(context.state.creditCardOverrides[1].notes, "Chase calls this Professional Services");

  for (const year of ["2026", "2027"]) {
    assert.strictEqual(await context.loadBudgetConfig(year), true);
    context.state.selectedYear = year;
    const knownCategoryWarnings = warnings.length;
    context.warnForCreditCardOverrideCategories();
    assert.strictEqual(warnings.length, knownCategoryWarnings, `${year} contains both override categories`);
  }

  const mismatch = {
    matchText: "SPECIAL MERCHANT",
    category: "Not In Budget",
    subcategory: "Metadata",
    notes: "Still active",
  };
  context.state.creditCardOverrides.push(mismatch);
  context.warnForCreditCardOverrideCategories();
  assert.ok(warnings.some((warning) => warning.includes("Not In Budget") && warning.includes("override remains active")));
  assert.strictEqual(context.matchCreditCardOverrideByDescription("special merchant 123"), mismatch,
    "advisory validation does not disable a valid matching rule");

  assert.strictEqual(context.matchCreditCardOverrideByDescription("my GeIcO *auto 123").category, "Automotive");
  assert.strictEqual(context.matchCreditCardOverrideByDescription("AUDIO DESIGN monthly").category, "Shopping");
  assert.strictEqual(context.matchCreditCardOverrideByDescription("unmatched merchant"), null);

  context.state.creditCardOverrides = [
    { matchText: "AUDIO", category: "First Rule" },
    { matchText: "AUDIO DESIGN", category: "Second Rule" },
  ];
  assert.strictEqual(context.matchCreditCardOverrideByDescription("audio design subscription").category, "First Rule",
    "first matching rule in CSV order wins");

  const invalidRows = createAppContext();
  invalidRows.context.readTextFromUrl = async () => [
    "Match Text,Category,Subcategory,Notes",
    ",Automotive,,",
    "MISSING CATEGORY,,,",
    "VALID,Shopping,Audio Equipment,Valid row",
  ].join("\n");
  await invalidRows.context.loadCreditCardOverrides();
  assert.strictEqual(invalidRows.context.state.creditCardOverrides.length, 1,
    "invalid and blank rows do not prevent valid rules from loading");
  assert.ok(invalidRows.warnings.some((warning) => warning.includes("Row 2") && warning.includes("skipped")));
  assert.ok(invalidRows.warnings.some((warning) => warning.includes("Row 3") && warning.includes("skipped")));
}

async function testBudgetBuildOverridesCategoriesWithoutChangingTotals() {
  const { context } = createAppContext();
  await context.loadCreditCardOverrides();
  assert.strictEqual(await context.loadBudgetConfig("2026"), true);

  const rawRows = JSON.stringify(importedCardRows);
  const overriddenRows = context.buildSnapshotFromRawUploads([], JSON.parse(rawRows), [], "budget");
  const overriddenCategories = JSON.parse(JSON.stringify(context.state.categoryActualByMonth["2026-01"]));
  const overridden = overriddenRows[0];
  context.state.rows = overriddenRows;
  context.state.budgetRows = overriddenRows;
  const annualWithOverrides = context.computeAnnualTracking("2026");

  closeTo(overriddenCategories.Automotive, 25, "GEICO amount moves to Automotive");
  closeTo(overriddenCategories.Shopping, 40, "AUDIO DESIGN amount moves to Shopping");
  closeTo(overriddenCategories.Dining, 11, "no-match transaction retains Chase Category");
  closeTo(overriddenCategories.uncategorized, 7, "blank Chase Category remains Uncategorized");
  closeTo(overridden.cardPurchasesObserved, 83, "eligible card purchase total");
  closeTo(overridden.knownExpensesTotal, 83, "Budget-mode spending total");
  closeTo(overridden.incomeTotalForMonth, 0, "overrides do not change income");
  closeTo(overridden.netObservedMinusKnownExpenses, -83, "overrides do not change monthly net");
  closeTo(annualWithOverrides.actualYtd, 83, "Actual YTD Spend");
  closeTo(annualWithOverrides.remainingBudget, annualWithOverrides.annualBudget - 83, "Budget Remaining");
  assert.strictEqual(context.state.phase3Stats.cardTransactionsExamined, 4,
    "returns, non-sales, positive amounts, and outliers are excluded");
  assert.strictEqual(context.state.outliersByMonth["2026-01"].length, 1, "card outlier remains excluded");

  context.state.creditCardOverrides = [];
  const originalRows = context.buildSnapshotFromRawUploads([], JSON.parse(rawRows), [], "budget");
  const originalCategories = context.state.categoryActualByMonth["2026-01"];
  context.state.rows = originalRows;
  context.state.budgetRows = originalRows;
  const annualWithoutOverrides = context.computeAnnualTracking("2026");

  closeTo(originalCategories["Bills & Utilities"], 25, "without override Chase category is retained");
  closeTo(originalCategories["Professional Services"], 40, "without override Chase category is retained");
  closeTo(originalRows[0].cardPurchasesObserved, overridden.cardPurchasesObserved,
    "overrides do not change card purchase totals");
  closeTo(originalRows[0].knownExpensesTotal, overridden.knownExpensesTotal,
    "overrides do not change Option B spending totals");
  closeTo(originalRows[0].incomeTotalForMonth, overridden.incomeTotalForMonth,
    "overrides do not change monthly income");
  closeTo(originalRows[0].netObservedMinusKnownExpenses, overridden.netObservedMinusKnownExpenses,
    "overrides do not change monthly net");
  closeTo(annualWithoutOverrides.actualYtd, annualWithOverrides.actualYtd,
    "overrides do not change Actual YTD Spend");
  closeTo(annualWithoutOverrides.remainingBudget, annualWithOverrides.remainingBudget,
    "overrides do not change Budget Remaining");
  closeTo(
    Object.values(originalCategories).reduce((sum, amount) => sum + amount, 0),
    Object.values(overriddenCategories).reduce((sum, amount) => sum + amount, 0),
    "category reassignment conserves category totals"
  );
}

async function testFreshImportLoadsOverridesAndRestoreDoesNotReclassify() {
  const fresh = createAppContext({ selectedFiles: true, calcMode: "budget" });
  const { context } = fresh;
  context.state.vendorMapping = { loaded: true };
  context.state.budgetCategories = { loaded: true };
  context.state.bankRulesRows = [{ matchText: "unused", category: "Unused", subcategory: "" }];
  context.loadCheckOverrides = async () => {};
  context.parseInputFile = async (id) => {
    if (id === "card1-csv-input") return [importedCardRows[0]];
    return [];
  };
  context.renderAll = () => {};
  context.updatePipelineKnownExpensesDefinition = () => {};
  context.applyRoute = () => {};

  const originalBuild = context.buildSnapshotFromRawUploads;
  const builds = [];
  context.buildSnapshotFromRawUploads = (bankRows, cardRows1, cardRows2, mode) => {
    builds.push({ mode, overrideCount: context.state.creditCardOverrides.length });
    return originalBuild(bankRows, cardRows1, cardRows2, mode);
  };

  await context.runRawImports();
  assert.deepStrictEqual(builds, [
    { mode: "cashflow", overrideCount: 2 },
    { mode: "budget", overrideCount: 2 },
  ], "loader finishes before the two import builds");
  closeTo(context.state.categoryActualByMonth["2026-01"].Automotive, 25,
    "fresh import applies GEICO override");

  const importedAt = "2026-12-31T12:00:00.000Z";
  const savedRow = {
    month: "2026-01",
    incomeTotalForMonth: 0,
    bankExpensesObserved: 0,
    cardPurchasesObserved: 25,
    knownExpensesTotal: 25,
    netObservedMinusKnownExpenses: -25,
  };
  const storage = new Map([
    ["budgetApp.rows.v1", JSON.stringify([savedRow])],
    ["budgetApp.categories.v1", JSON.stringify({ "2026-01": { "Bills & Utilities": 25 } })],
    ["budgetApp.meta.v1", JSON.stringify({ source: "pipeline-import", importedAt, calcMode: "budget" })],
    ["budgetApp.rows.budget.v1", JSON.stringify([savedRow])],
    ["budgetApp.modeRowsImportedAt.v1", importedAt],
  ]);
  const restored = createAppContext({ storage, calcMode: "budget" });
  restored.context.state.vendorMapping = { loaded: true };
  restored.context.state.budgetCategories = { loaded: true };
  restored.context.state.bankRulesRows = [{ matchText: "unused", category: "Unused", subcategory: "" }];
  restored.context.loadCheckOverrides = async () => {};
  restored.context.renderAll = () => {};
  restored.context.updatePipelineKnownExpensesDefinition = () => {};
  restored.context.applyRoute = () => {};

  await restored.context.runRawImports();
  assert.strictEqual(restored.context.state.creditCardOverrides.length, 2,
    "restore loads the current override configuration");
  closeTo(restored.context.state.categoryActualByMonth["2026-01"]["Bills & Utilities"], 25,
    "saved category totals remain as originally imported");
  assert.strictEqual(restored.context.state.categoryActualByMonth["2026-01"].Automotive, undefined,
    "restore does not silently reclassify saved transactions");
}

async function main() {
  const tests = [
    ["loader, matching, first-match order, and advisory validation", testLoaderMatcherAndAdvisoryValidation],
    ["Budget build changes categories but conserves spending totals", testBudgetBuildOverridesCategoriesWithoutChangingTotals],
    ["fresh imports apply overrides and saved results are not silently reclassified", testFreshImportLoadsOverridesAndRestoreDoesNotReclassify],
  ];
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
