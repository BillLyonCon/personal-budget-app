#!/usr/bin/env node

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const scriptPath = path.join(__dirname, "..", "app", "script.js");
const source = fs.readFileSync(scriptPath, "utf8").replace(/\nbindUi\(\);\s*$/, "\n");
const actualBudgetFiles = {
  "../data/config/Budget_2026.csv": fs.readFileSync(
    path.join(__dirname, "..", "data", "config", "Budget_2026.csv"),
    "utf8"
  ),
  "../data/config/Budget_2027.csv": fs.readFileSync(
    path.join(__dirname, "..", "data", "config", "Budget_2027.csv"),
    "utf8"
  ),
};

function createAppContext(files = actualBudgetFiles) {
  const elements = new Map();
  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    document: {
      getElementById(id) {
        if (!elements.has(id)) {
          elements.set(id, {
            textContent: "",
            innerHTML: "",
            hidden: false,
          });
        }
        return elements.get(id);
      },
    },
    window: { location: {} },
  });
  vm.runInContext(source, context, { filename: scriptPath });
  context.state = vm.runInContext("state", context);
  context.readTextFromUrl = async (url) => {
    if (!Object.prototype.hasOwnProperty.call(files, url)) {
      throw new Error("not found");
    }
    return files[url];
  };
  return { context, elements };
}

function closeTo(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 0.005, `${message}: expected ${expected}, got ${actual}`);
}

async function testRealYearFilesAggregateToAnnualTotals() {
  const { context, elements } = createAppContext();
  const requested = [];
  const readText = context.readTextFromUrl;
  context.readTextFromUrl = async (url) => {
    requested.push(url);
    return readText(url);
  };
  context.state.selectedYear = "2027";
  context.state.budgetConfigYear = "2027";
  context.state.budgetConfigStatus = "loaded";
  context.state.budgetConfigRows = [{ category: "Active budget sentinel" }];
  context.state.budgetConfigValidation = { sumAllBudgets: 123 };
  context.state.budgetByCategory = { "Active budget sentinel": 123 };

  await context.loadBudgetComparison();

  const model = context.state.budgetComparison.model;
  assert.strictEqual(context.state.budgetComparison.status, "loaded");
  assert.deepStrictEqual(requested.sort(), [
    "../data/config/Budget_2026.csv",
    "../data/config/Budget_2027.csv",
  ]);
  closeTo(model.budgetsByYear["2026"].annualTotal, 122166.96, "2026 annual total");
  closeTo(model.budgetsByYear["2027"].annualTotal, 83506.92, "2027 annual total");
  closeTo(model.totalChange, -38660.04, "overall dollar change");
  closeTo(model.totalPercentageChange, (model.totalChange / 122166.96) * 100, "overall percentage change");
  assert.strictEqual(elements.get("budget-comparison-total-2026").textContent, "$122,166.96");
  assert.strictEqual(elements.get("budget-comparison-total-2027").textContent, "$83,506.92");
  assert.strictEqual(elements.get("budget-comparison-total-change").textContent, "-$38,660.04");

  const automotive = model.categories.find((category) => category.key === "automotive");
  closeTo(automotive.annual2026, 8529.96, "2026 Automotive sum across subcategories");
  closeTo(automotive.annual2027, 729.96, "2027 Automotive sum including zero-budget row");
  assert.strictEqual(context.state.rows.length, 0, "comparison loads without imported transactions");

  assert.strictEqual(context.state.selectedYear, "2027");
  assert.strictEqual(context.state.budgetConfigYear, "2027");
  assert.strictEqual(context.state.budgetConfigRows[0].category, "Active budget sentinel");
  assert.strictEqual(context.state.budgetConfigValidation.sumAllBudgets, 123);
  assert.strictEqual(context.state.budgetByCategory["Active budget sentinel"], 123);
}

async function testUnionZeroBudgetsChangesAndEscaping() {
  const files = {
    "../data/config/Budget_2026.csv": [
      "Category,Subcategory,Monthly Budget,Notes",
      "Shared,First,$10.00,",
      "shared,Second,$5.00,",
      "Only Old,Old,$20.00,",
      "Zero,Zero,$0.00,",
      "R&D <Food>,Special,$1.00,",
    ].join("\n"),
    "../data/config/Budget_2027.csv": [
      "Category,Subcategory,Monthly Budget,Notes",
      "SHARED,Combined,$12.00,",
      "Only New,New,$3.00,",
      "zero,Zero,$0.00,",
    ].join("\n"),
  };
  const { context, elements } = createAppContext(files);
  await context.loadBudgetComparison();

  const model = context.state.budgetComparison.model;
  const shared = model.categories.find((category) => category.key === "shared");
  assert.strictEqual(shared.category, "Shared");
  closeTo(shared.annual2026, 180, "case-insensitive 2026 subcategory aggregation");
  closeTo(shared.annual2027, 144, "case-insensitive 2027 category matching");
  closeTo(shared.dollarChange, -36, "negative category dollar change");
  closeTo(shared.percentageChange, -20, "negative category percentage change");

  const oldOnly = model.categories.find((category) => category.key === "only old");
  closeTo(oldOnly.annual2026, 240, "category present only in 2026");
  closeTo(oldOnly.annual2027, 0, "missing 2027 category has zero planned amount");
  closeTo(oldOnly.percentageChange, -100, "positive-to-zero percentage change");

  const newOnly = model.categories.find((category) => category.key === "only new");
  closeTo(newOnly.annual2026, 0, "missing 2026 category has zero planned amount");
  closeTo(newOnly.annual2027, 36, "category present only in 2027");
  assert.strictEqual(newOnly.percentageChange, null, "zero prior-year base does not divide by zero");

  const zero = model.categories.find((category) => category.key === "zero");
  assert.strictEqual(zero.annual2026, 0, "zero-only 2026 category is retained");
  assert.strictEqual(zero.annual2027, 0, "zero-only 2027 category is retained");
  assert.strictEqual(zero.percentageChange, null);

  const names = Array.from(model.categories, (category) => category.category);
  assert.deepStrictEqual(names, ["Only New", "Only Old", "R&D <Food>", "Shared", "Zero"]);
  const chartHtml = elements.get("budget-comparison-chart").innerHTML;
  const tableHtml = elements.get("budget-comparison-tbody").innerHTML;
  assert.ok(chartHtml.includes("R&amp;D &lt;Food&gt;"), "chart escapes CSV-derived category labels");
  assert.ok(tableHtml.includes("R&amp;D &lt;Food&gt;"), "table escapes CSV-derived category labels");
  assert.ok(!chartHtml.includes("<Food>"), "category text is not emitted as raw markup");
  assert.ok(tableHtml.includes(">New</td>"), "zero-base positive change is labeled New");
  assert.ok(tableHtml.includes(">N/A</td>"), "zero-to-zero percentage change is labeled N/A");
  assert.ok(chartHtml.includes("budget-comparison-bar-2026"));
  assert.ok(chartHtml.includes("budget-comparison-bar-2027"));
  assert.strictEqual(elements.get("budget-comparison-legend").hidden, false);
}

async function testUnavailableBudgetFilesDoNotRenderZeroBudgets() {
  const cases = [
    ["missing", {
      "../data/config/Budget_2027.csv": actualBudgetFiles["../data/config/Budget_2027.csv"],
    }],
    ["invalid", {
      "../data/config/Budget_2026.csv": actualBudgetFiles["../data/config/Budget_2026.csv"],
      "../data/config/Budget_2027.csv": "Category,Subcategory,Monthly Budget,Notes\nGroceries,Food,invalid,\n",
    }],
  ];

  for (const [label, files] of cases) {
    const { context, elements } = createAppContext(files);
    await context.loadBudgetComparison();
    assert.strictEqual(context.state.budgetComparison.status, "unavailable", `${label} file status`);
    assert.strictEqual(context.state.budgetComparison.model, null);
    assert.strictEqual(elements.get("budget-comparison-total-2026").textContent, "Unavailable");
    assert.strictEqual(elements.get("budget-comparison-total-2027").textContent, "Unavailable");
    assert.strictEqual(elements.get("budget-comparison-total-change").textContent, "Unavailable");
    assert.strictEqual(elements.get("budget-comparison-chart").innerHTML,
      '<div class="comparison-empty">Budget comparison unavailable.</div>');
    assert.ok(elements.get("budget-comparison-status").textContent.includes("unavailable")
      || elements.get("budget-comparison-status").textContent.includes("invalid"));
    assert.ok(elements.get("budget-comparison-tbody").innerHTML.includes("Budget comparison unavailable."));
    assert.strictEqual(elements.get("budget-comparison-legend").hidden, true);
  }
}

async function testResultsAndActiveAnnualReportingRemainIndependent() {
  const { context, elements } = createAppContext();
  context.state.rows = [{
    month: "2026-01",
    incomeTotalForMonth: 500,
    bankExpensesObserved: 100,
    cardPurchasesObserved: 50,
    knownExpensesTotal: 150,
  }];
  context.state.budgetRows = context.state.rows.map((row) => ({ ...row }));
  context.state.categoryActualByMonth = { "2026-01": { Groceries: 125 } };
  context.state.selectedYear = "2026";
  context.state.budgetConfigYear = "2026";
  context.state.budgetConfigStatus = "loaded";
  context.state.budgetConfigValidation = { sumAllBudgets: 1000 };
  context.state.budgetByCategory = { Groceries: 100 };
  context.state.meta.calcMode = "cashflow";

  const annualBefore = vm.runInContext("computeAnnualTracking('2026')", context);
  const ytdBefore = vm.runInContext("computeYtdCategoryAnalysis('2026')", context);
  await context.loadBudgetComparison();
  const chartBeforeViewChange = elements.get("budget-comparison-chart").innerHTML;
  const tableBeforeViewChange = elements.get("budget-comparison-tbody").innerHTML;

  context.state.selectedYear = "2027";
  context.state.meta.calcMode = "budget";
  context.renderBudgetComparison();
  assert.strictEqual(elements.get("budget-comparison-chart").innerHTML, chartBeforeViewChange);
  assert.strictEqual(elements.get("budget-comparison-tbody").innerHTML, tableBeforeViewChange);
  assert.strictEqual(context.state.budgetConfigYear, "2026");
  assert.strictEqual(context.state.budgetByCategory.Groceries, 100);

  const annualAfter = vm.runInContext("computeAnnualTracking('2026')", context);
  const ytdAfter = vm.runInContext("computeYtdCategoryAnalysis('2026')", context);
  closeTo(annualAfter.actualYtd, annualBefore.actualYtd, "Annual Actual YTD is unchanged");
  closeTo(annualAfter.remainingBudget, annualBefore.remainingBudget, "Budget Remaining is unchanged");
  closeTo(ytdAfter.categories[0].ytdActual, ytdBefore.categories[0].ytdActual, "YTD actual is unchanged");
  closeTo(ytdAfter.categories[0].ytdBudget, ytdBefore.categories[0].ytdBudget, "YTD budget is unchanged");
}

async function main() {
  const tests = [
    ["real yearly files aggregate by category into annual totals", testRealYearFilesAggregateToAnnualTotals],
    ["category union, zero amounts, changes, and escaping", testUnionZeroBudgetsChangesAndEscaping],
    ["missing or invalid yearly files show unavailable state", testUnavailableBudgetFilesDoNotRenderZeroBudgets],
    ["selected year and Results View do not affect comparison or existing reporting", testResultsAndActiveAnnualReportingRemainIndependent],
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
