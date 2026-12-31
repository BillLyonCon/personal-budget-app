#!/usr/bin/env node

const assert = require("assert");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const scriptPath = path.join(__dirname, "..", "app", "script.js");
const source = fs.readFileSync(scriptPath, "utf8").replace(/\nbindUi\(\);\s*$/, "\n");

function createElement() {
  return {
    textContent: "",
    innerHTML: "",
    value: "",
    title: "",
    children: [],
    classList: { add() {}, remove() {} },
    appendChild(child) { this.children.push(child); },
  };
}

function createAppContext() {
  const elements = new Map();
  const storage = new Map();
  const context = vm.createContext({
    console: { log() {}, warn() {}, error() {} },
    document: {
      getElementById(id) {
        if (!elements.has(id)) elements.set(id, createElement());
        return elements.get(id);
      },
      createElement,
    },
    localStorage: {
      getItem(key) { return storage.get(key) || null; },
      setItem(key, value) { storage.set(key, String(value)); },
    },
    window: { location: {} },
  });
  vm.runInContext(source, context, { filename: scriptPath });
  context.renderModeDifferenceCallout = () => {};
  context.renderFlaggedTransactions = () => {};
  context.readTextFromUrl = async (url) => {
    const filePath = path.resolve(__dirname, "..", "app", url);
    return fs.readFileSync(filePath, "utf8");
  };
  return { context, elements, storage };
}

function setTwoYearActuals(context) {
  vm.runInContext(`
    state.rows = [
      { month: "2026-01", incomeTotalForMonth: 1000, bankExpensesObserved: 100, cardPurchasesObserved: 50, knownExpensesTotal: 100 },
      { month: "2027-01", incomeTotalForMonth: 1000, bankExpensesObserved: 100, cardPurchasesObserved: 50, knownExpensesTotal: 100 }
    ];
    state.budgetRows = [
      { month: "2026-01", incomeTotalForMonth: 1000, bankExpensesObserved: 100, cardPurchasesObserved: 50, knownExpensesTotal: 150 },
      { month: "2027-01", incomeTotalForMonth: 1000, bankExpensesObserved: 100, cardPurchasesObserved: 50, knownExpensesTotal: 150 }
    ];
    state.categoryActualByMonth = {
      "2026-01": { Groceries: 125 },
      "2027-01": { Groceries: 125 }
    };
  `, context);
}

function closeTo(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 0.005, `${message}: expected ${expected}, got ${actual}`);
}

async function testYearFilesAndHistoricalIsolation() {
  const { context, elements } = createAppContext();
  const requested = [];
  const readFile = context.readTextFromUrl;
  context.readTextFromUrl = async (url) => {
    requested.push(url);
    return readFile(url);
  };
  setTwoYearActuals(context);

  assert.strictEqual(await context.loadBudgetConfig("2026"), true);
  assert.strictEqual(elements.get("budget-source-status").textContent, "Source: Budget_2026.csv");
  assert.strictEqual(elements.get("budget-source-status").title, "Source path: data/config/Budget_2026.csv");
  assert.strictEqual(requested.at(-1), "../data/config/Budget_2026.csv");
  const budget2026 = vm.runInContext("state.budgetConfigValidation.sumAllBudgets", context);
  const groceryBudget2026 = vm.runInContext("state.budgetByCategory.Groceries", context);
  const annual2026 = vm.runInContext("computeAnnualTracking('2026')", context);
  closeTo(annual2026.annualBudget, budget2026 * 12, "2026 annual budget");
  closeTo(annual2026.actualYtd, 150, "2026 actual spending");

  assert.strictEqual(await context.loadBudgetConfig("2027"), true);
  assert.strictEqual(elements.get("budget-source-status").textContent, "Source: Budget_2027.csv");
  assert.strictEqual(requested.at(-1), "../data/config/Budget_2027.csv");
  const budget2027 = vm.runInContext("state.budgetConfigValidation.sumAllBudgets", context);
  const groceryBudget2027 = vm.runInContext("state.budgetByCategory.Groceries", context);
  const annual2027 = vm.runInContext("computeAnnualTracking('2027')", context);
  const ytd2027 = vm.runInContext("computeYtdCategoryAnalysis('2027')", context);
  assert.notStrictEqual(budget2027, budget2026, "2027 budget total should be independent");
  assert.notStrictEqual(groceryBudget2027, groceryBudget2026, "2027 category budget should be independent");
  closeTo(annual2027.annualBudget, budget2027 * 12, "2027 annual budget");
  closeTo(annual2027.actualYtd, 150, "2027 actual spending");
  closeTo(ytd2027.categories.find((category) => category.category.toLowerCase() === "groceries").ytdBudget,
    groceryBudget2027, "2027 YTD category budget");
  closeTo(ytd2027.categories.find((category) => category.category.toLowerCase() === "groceries").ytdActual,
    125, "2027 YTD category actual");
  assert.strictEqual(vm.runInContext("computeAnnualTracking('2026').budgetAvailable", context), false,
    "a 2027 configuration must not be used for 2026");

  assert.strictEqual(await context.loadBudgetConfig("2026"), true);
  assert.strictEqual(elements.get("budget-source-status").textContent, "Source: Budget_2026.csv");
  closeTo(vm.runInContext("state.budgetConfigValidation.sumAllBudgets", context), budget2026,
    "switching back restores the 2026 budget");
  closeTo(vm.runInContext("state.budgetByCategory.Groceries", context), groceryBudget2026,
    "2027 values do not mutate the 2026 category budget");
  closeTo(vm.runInContext("computeAnnualTracking('2026').actualYtd", context), 150,
    "switching budgets leaves actual spending unchanged");
}

async function testYearAndMonthSelectionLoadsBeforeBudgetRendering() {
  const { context, elements } = createAppContext();
  setTwoYearActuals(context);
  assert.strictEqual(await context.loadBudgetConfig("2026"), true);
  vm.runInContext(`state.selectedYear = "2026"; state.selectedMonth = "2026-01";`, context);

  context.renderYearSelector();
  const yearSelect = elements.get("year-select");
  yearSelect.value = "2027";
  await yearSelect.onchange();
  assert.strictEqual(vm.runInContext("state.selectedYear", context), "2027");
  assert.strictEqual(vm.runInContext("state.budgetConfigYear", context), "2027");
  assert.strictEqual(elements.get("budget-source-status").textContent, "Source: Budget_2027.csv");
  assert.strictEqual(elements.get("kpi-base").textContent,
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 })
      .format(vm.runInContext("state.budgetConfigValidation.sumAllBudgets", context)));
  assert.strictEqual(elements.get("annual-budget").textContent,
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 })
      .format(vm.runInContext("state.budgetConfigValidation.sumAllBudgets * 12", context)));

  context.renderMonthSelector();
  const monthSelect = elements.get("month-select");
  monthSelect.value = "2026-01";
  await monthSelect.onchange();
  assert.strictEqual(vm.runInContext("state.selectedYear", context), "2026");
  assert.strictEqual(vm.runInContext("state.budgetConfigYear", context), "2026");
  assert.strictEqual(elements.get("budget-source-status").textContent, "Source: Budget_2026.csv");
  closeTo(vm.runInContext("computeAnnualTracking('2026').actualYtd", context), 150,
    "month/year switching preserves Option B actuals");
}

async function testConfiguredYearWithoutTransactionsShowsBudgetOnly() {
  const { context, elements } = createAppContext();
  vm.runInContext(`
    state.rows = [
      { month: "2024-12", incomeTotalForMonth: 900, bankExpensesObserved: 80, cardPurchasesObserved: 40, knownExpensesTotal: 120 },
      { month: "2025-12", incomeTotalForMonth: 950, bankExpensesObserved: 90, cardPurchasesObserved: 45, knownExpensesTotal: 135 },
      { month: "2026-01", incomeTotalForMonth: 1000, bankExpensesObserved: 100, cardPurchasesObserved: 50, knownExpensesTotal: 150 }
    ];
    state.budgetRows = state.rows.map((row) => ({ ...row }));
    state.categoryActualByMonth = { "2026-01": { Groceries: 125 } };
    state.meta.calcMode = "budget";
    state.selectedYear = "2026";
    state.selectedMonth = "2026-01";
  `, context);
  assert.strictEqual(await context.loadBudgetConfig("2026"), true);

  context.renderYearSelector();
  const yearSelect = elements.get("year-select");
  assert.deepStrictEqual(yearSelect.children.map((option) => option.value), ["2024", "2025", "2026", "2027"],
    "selector includes transaction years and configured budget years");

  yearSelect.value = "2027";
  await yearSelect.onchange();
  assert.strictEqual(vm.runInContext("state.selectedYear", context), "2027");
  assert.strictEqual(vm.runInContext("state.selectedMonth", context), "");
  assert.strictEqual(elements.get("month-select").value, "");
  assert.strictEqual(vm.runInContext("state.budgetConfigYear", context), "2027");
  assert.strictEqual(elements.get("budget-source-status").textContent, "Source: Budget_2027.csv");
  const monthlyBudget2027 = vm.runInContext("state.budgetConfigValidation.sumAllBudgets", context);
  assert.strictEqual(elements.get("kpi-base").textContent,
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 })
      .format(monthlyBudget2027));
  assert.strictEqual(elements.get("annual-budget").textContent,
    new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 })
      .format(monthlyBudget2027 * 12));
  assert.strictEqual(monthlyBudget2027, 6958.91);
  assert.strictEqual(elements.get("annual-budget").textContent, "$83,506.92");
  for (const id of ["kpi-income", "kpi-expense", "kpi-net", "kpi-card", "kpi-bank",
    "annual-income-ytd", "annual-actual-ytd"]) {
    assert.strictEqual(elements.get(id).textContent, "No actual data", `${id} must not retain 2026 actuals`);
  }
  assert.strictEqual(elements.get("annual-remaining").textContent, "Unavailable");
  const chartHtml = elements.get("dashboard-trendlines").innerHTML;
  const budgetLine = chartHtml.match(/<polyline class="line-path-budget" points="([^"]+)"/);
  assert.ok(budgetLine, "2027 chart draws its budget line");
  assert.strictEqual(budgetLine[1].split(" ").length, 12, "budget line includes all 12 months");
  assert.ok(!chartHtml.includes('class="line-path-expense"'), "chart does not draw an actual line without data");
  assert.strictEqual(elements.get("actual-legend-item").hidden, true);
  assert.ok(elements.get("spike-narrative").innerHTML.includes("Annual guidance and Budget Remaining are unavailable"));
  const categoryHtml = elements.get("ytd-category-tbody").innerHTML;
  assert.strictEqual(elements.get("ytd-category-budget-heading").textContent, "Annual Budget");
  const expectedCategoryBudgets = Array.from(vm.runInContext(
    "Object.entries(mergeForChart(state.budgetByCategory)).map(([, monthly]) => money.format(monthly * 12))",
    context
  ));
  assert.strictEqual((categoryHtml.match(/<tr\b/g) || []).length, expectedCategoryBudgets.length,
    "category table includes every configured category");
  for (const annualBudget of expectedCategoryBudgets) {
    assert.ok(categoryHtml.includes(annualBudget), `category table includes annual budget ${annualBudget}`);
  }
  assert.strictEqual((categoryHtml.match(/Unavailable/g) || []).length, expectedCategoryBudgets.length * 2,
    "category actuals and variances are unavailable without transactions");

  yearSelect.value = "2026";
  await yearSelect.onchange();
  assert.strictEqual(vm.runInContext("state.selectedYear", context), "2026");
  assert.strictEqual(vm.runInContext("state.selectedMonth", context), "2026-01");
  assert.strictEqual(elements.get("budget-source-status").textContent, "Source: Budget_2026.csv");
  assert.strictEqual(elements.get("ytd-category-budget-heading").textContent, "YTD Budget");
  assert.strictEqual(elements.get("actual-legend-item").hidden, false);
  assert.ok(!elements.get("ytd-category-tbody").innerHTML.includes("Unavailable"),
    "transaction-backed category rows retain normal YTD values");
  assert.strictEqual(elements.get("kpi-expense").textContent, "$150.00");
  assert.strictEqual(elements.get("annual-actual-ytd").textContent, "$150.00");
  closeTo(vm.runInContext("computeAnnualTracking('2026').actualYtd", context), 150,
    "switching back restores 2026 actuals");
}

async function testMissingAndInvalidBudgetsKeepActualsVisible() {
  for (const [label, readText] of [
    ["missing", async () => { throw new Error("not found"); }],
    ["invalid", async () => "Category,Subcategory,Monthly Budget,Notes\nGroceries,Food,not-a-number,\n"],
  ]) {
    const { context, elements } = createAppContext();
    setTwoYearActuals(context);
    context.readTextFromUrl = readText;
    await context.handleMonthSelection("2026-01");

    assert.strictEqual(vm.runInContext("state.budgetConfigStatus", context), "unavailable", `${label} file status`);
    assert.deepStrictEqual(Array.from(vm.runInContext("Object.keys(state.budgetByCategory)", context)), [],
      `${label} file must not reuse a prior category budget`);
    assert.strictEqual(elements.get("kpi-base").textContent, "Unavailable", `${label} Monthly Budget`);
    assert.strictEqual(elements.get("annual-budget").textContent, "Unavailable", `${label} Annual Budget`);
    assert.strictEqual(elements.get("annual-remaining").textContent, "Unavailable", `${label} Budget Remaining`);
    closeTo(Number(elements.get("annual-actual-ytd").textContent.replace(/[$,]/g, "")), 150,
      `${label} file keeps Actual YTD visible`);
    assert.ok(elements.get("dashboard-trendlines").innerHTML.includes("line-path-expense"),
      `${label} file keeps the actual chart line`);
    assert.ok(elements.get("dashboard-trendlines").innerHTML.includes("unavailable"),
      `${label} file explains the missing budget line`);
    assert.strictEqual(elements.get("budget-legend-item").hidden, true,
      `${label} file hides the unavailable budget legend`);
    assert.ok(elements.get("spike-narrative").innerHTML.includes("Actual spending"),
      `${label} file keeps actual spending in Annual Guidance`);
    assert.ok(elements.get("ytd-category-tbody").innerHTML.includes("Unavailable"),
      `${label} file does not show zero category budgets`);
    assert.ok(elements.get("ytd-category-tbody").innerHTML.includes("$125.00"),
      `${label} file keeps category actuals visible`);
  }
}

async function testStaleBudgetLoadCannotReplaceCurrentYear() {
  const { context } = createAppContext();
  const pending = [];
  context.readTextFromUrl = (url) => new Promise((resolve, reject) => {
    pending.push({ url, resolve, reject });
  });

  const load2026 = context.loadBudgetConfig("2026");
  const load2027 = context.loadBudgetConfig("2027");
  assert.strictEqual(pending[0].url, "../data/config/Budget_2026.csv");
  assert.strictEqual(pending[1].url, "../data/config/Budget_2027.csv");

  const csv2027 = fs.readFileSync(path.join(__dirname, "..", "data", "config", "Budget_2027.csv"), "utf8");
  const csv2026 = fs.readFileSync(path.join(__dirname, "..", "data", "config", "Budget_2026.csv"), "utf8");
  pending[1].resolve(csv2027);
  assert.strictEqual(await load2027, true);
  pending[0].resolve(csv2026);
  assert.strictEqual(await load2026, false);
  assert.strictEqual(vm.runInContext("state.budgetConfigYear", context), "2027");
  assert.strictEqual(vm.runInContext("state.budgetConfigStatus", context), "loaded");
  closeTo(vm.runInContext("state.budgetConfigValidation.sumAllBudgets", context),
    vm.runInContext("parseBudgetConfigCsv(" + JSON.stringify(csv2027) + ").validation.sumAllBudgets", context),
    "stale 2026 response cannot overwrite the 2027 budget");
}

async function main() {
  const tests = [
    ["year files load independently and preserve historical budgets", testYearFilesAndHistoricalIsolation],
    ["tracking-year and month changes load the matching budget", testYearAndMonthSelectionLoadsBeforeBudgetRendering],
    ["configured years without transactions show budget without carrying over actuals", testConfiguredYearWithoutTransactionsShowsBudgetOnly],
    ["missing or invalid budgets stay unavailable while actuals remain visible", testMissingAndInvalidBudgetsKeepActualsVisible],
    ["stale asynchronous budget loads cannot overwrite the current year", testStaleBudgetLoadCannotReplaceCurrentYear],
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
