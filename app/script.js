const BANK_EXPENSES_DETAIL_PATH = "../data/processed/expenses/bank-statements/bank-expenses-from-csv.csv";
const VENDOR_MAPPING_PATH = "../data/processed/vendor-category-mapping.csv";
const STORAGE_ROWS_KEY = "budgetApp.rows.v1";
const STORAGE_CATEGORIES_KEY = "budgetApp.categories.v1";
const STORAGE_META_KEY = "budgetApp.meta.v1";
const STORAGE_ROWS_CASHFLOW_KEY = "budgetApp.rows.cashflow.v1";
const STORAGE_ROWS_BUDGET_KEY = "budgetApp.rows.budget.v1";
const STORAGE_MODE_ROWS_IMPORTED_AT_KEY = "budgetApp.modeRowsImportedAt.v1";
const STORAGE_PROFILE_KEY = "budgetApp.profile.v1";
const STORAGE_OUTLIERS_KEY = "budgetApp.outliers.v1";
const STORAGE_VENDOR_MAPPING_KEY = "budgetApp.vendorMapping.v1";
const STORAGE_CATEGORY_ACTUAL_KEY = "budgetApp.categoryActualByMonth.v2";
const STORAGE_BUDGET_CONFIG_KEY = "budgetApp.budgetConfig.v1";
const STORAGE_BANK_RULES_KEY = "budgetApp.bankRules.v1";

const OUTLIER_THRESHOLD = 10000; // Flag transactions >= $10,000

const state = {
  rows: [],
  budgetRows: [],
  route: "dashboard",
  categoryActualByMonth: {}, // { "2026-07": { food: 1847.50, gas: 150.00, ... } }
  categoryVarianceByMonth: {}, // { "2026-07": { food: { budget: 1500, actual: 1847.50, variance: -347.50 }, ... } }
  budgetByCategory: {},
  budgetCategories: {}, // { "Groceries": { category: "Groceries", monthly: "$1,500.00", annual: "$18,000.00" }, ... }
  vendorMapping: {}, // { vendorPattern: budgetCategory, ... }
  selectedMonth: "",
  selectedYear: "",
  bankCardInfoByMonth: {},
  outliersByMonth: {},
  profile: null,
  meta: {
    source: "",
    importedAt: "",
    calcMode: "cashflow",
  },
  // Phase 2: Configuration loading
  budgetConfigRows: [], // Parsed rows from the selected year's budget CSV
  budgetConfigYear: "",
  budgetConfigStatus: "unloaded",
  budgetConfigError: "",
  budgetConfigRequestId: 0,
  budgetComparison: { status: "unloaded", model: null, error: "" },
  bankRulesRows: [], // Parsed rows from Bank rules.csv
  checkOverrides: {}, // Check Number -> {category, subcategory} from Check overrides.csv
  creditCardOverrides: [], // Ordered merchant-description override rules from Credit card overrides.csv
  budgetConfigValidation: {}, // Validation results from the selected year's budget CSV
  bankRulesValidation: {}, // Validation results from Bank rules.csv parsing
  // Phase 3: Categorization statistics
  phase3Stats: {
    bankTransactionsExamined: 0,
    bankTransactionsMatched: 0,
    bankTransactionsUnmatched: [],
    cardTransactionsExamined: 0,
    cardTransactionsWithCategory: 0,
    cardTransactionsBlankCategory: [],
  },
};

const ROUTES = ["dashboard", "months", "pipeline", "profile", "notes"];

const DEFAULT_PROFILE = {
  name: "",
  preferredMode: "cashflow",
};

const money = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});

const MONTH_NAMES_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const CONFIGURED_BUDGET_YEARS = ["2026", "2027"];
const BUDGET_COMPARISON_YEARS = ["2026", "2027"];

function parseCsv(csvText) {
  const lines = csvText.split(/\r?\n/).filter(Boolean);
  if (lines.length < 2) return [];

  const header = splitCsvLine(lines[0]);
  if (header.length) header[0] = header[0].replace(/^\uFEFF/, "");
  return lines.slice(1).map((line) => {
    const values = splitCsvLine(line);
    const row = {};
    header.forEach((h, idx) => {
      row[h] = (values[idx] || "").trim();
    });
    return row;
  });
}

async function readTextFromUrl(url) {
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (res.ok) {
      return await res.text();
    }
  } catch (_) {
    // Continue to XHR fallback for local-file browser differences.
  }

  return await new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("GET", url, true);
    xhr.onload = () => {
      // In file mode some browsers report status 0 on successful load.
      if (xhr.status === 200 || xhr.status === 0) {
        resolve(xhr.responseText || "");
      } else {
        reject(new Error(`HTTP ${xhr.status}`));
      }
    };
    xhr.onerror = () => reject(new Error("Network/XHR error"));
    xhr.send();
  });
}

function persistComputedState(metaOverride) {
  if (metaOverride && typeof metaOverride === "object") {
    state.meta = {
      ...state.meta,
      ...metaOverride,
    };
  }

  try {
    localStorage.setItem(STORAGE_ROWS_KEY, JSON.stringify(state.rows || []));
    localStorage.setItem(STORAGE_CATEGORIES_KEY, JSON.stringify(state.categoryActualByMonth || {}));
    localStorage.setItem(STORAGE_META_KEY, JSON.stringify(state.meta || {}));
    localStorage.setItem(STORAGE_OUTLIERS_KEY, JSON.stringify(state.outliersByMonth || {}));
  } catch (_) {
    // Ignore storage failures (private mode / blocked storage).
  }
}

function persistModeRows(cashflowRows, budgetRows, importedAt) {
  try {
    localStorage.setItem(STORAGE_ROWS_CASHFLOW_KEY, JSON.stringify(cashflowRows || []));
    localStorage.setItem(STORAGE_ROWS_BUDGET_KEY, JSON.stringify(budgetRows || []));
    localStorage.setItem(STORAGE_MODE_ROWS_IMPORTED_AT_KEY, importedAt);
  } catch (_) {
    // Ignore storage failures.
  }
}

function loadSavedRowsForMode(mode) {
  try {
    const key = mode === "budget" ? STORAGE_ROWS_BUDGET_KEY : STORAGE_ROWS_CASHFLOW_KEY;
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const rows = JSON.parse(raw);
    if (!Array.isArray(rows) || !rows.length) return [];
    return rows.sort((a, b) => String(a.month || "").localeCompare(String(b.month || "")));
  } catch (_) {
    return [];
  }
}

function applySavedModeRows(mode, render = true) {
  const rows = loadSavedRowsForMode(mode);
  if (!rows.length) return false;
  state.rows = normalizeRowsForMode(rows, mode);
  state.meta = {
    ...state.meta,
    calcMode: mode === "budget" ? "budget" : "cashflow",
  };
  if (render) renderAll();
  return true;
}

function normalizeRowsForMode(rows, mode) {
  const normalizedMode = mode === "budget" ? "budget" : "cashflow";
  return (rows || []).map((r) => {
    const bank = toNum(r.bankExpensesObserved);
    const card = toNum(r.cardPurchasesObserved);
    const income = toNum(r.incomeTotalForMonth || r.incomeObserved);
    const next = { ...r };

    if (normalizedMode === "cashflow") {
      next.knownExpensesTotal = Number(bank.toFixed(2));
    } else {
      next.knownExpensesTotal = Number((bank + card).toFixed(2));
    }
    next.netObservedMinusKnownExpenses = Number((income - toNum(next.knownExpensesTotal)).toFixed(2));
    return next;
  });
}

function getKnownForMonthFromModeRows(month, mode) {
  if (!month) return null;
  const normalizedMode = mode === "budget" ? "budget" : "cashflow";

  const activeMode = state.meta.calcMode === "budget" ? "budget" : "cashflow";
  if (activeMode === normalizedMode) {
    const row = state.rows.find((r) => String(r.month || "") === String(month));
    if (!row) return null;
    const normalized = normalizeRowsForMode([row], normalizedMode)[0];
    return toNum(normalized?.knownExpensesTotal);
  }

  const savedRows = loadSavedRowsForMode(normalizedMode);
  const savedRow = savedRows.find((r) => String(r.month || "") === String(month));
  if (!savedRow) return null;
  const normalized = normalizeRowsForMode([savedRow], normalizedMode)[0];
  return toNum(normalized?.knownExpensesTotal);
}

function renderModeDifferenceCallout(month) {
  const note = document.getElementById("mode-diff-note");
  if (!note) return;

  const modeInput = document.getElementById("calc-mode-input");
  const activeMode = (modeInput?.value || state.meta.calcMode || "cashflow") === "budget" ? "budget" : "cashflow";
  const modeLine = activeMode === "budget"
    ? "Showing Budget View: Known Expenses = bank expenses + credit-card purchases, excluding card-payment transfers."
    : "Showing Bank View: Known Expenses = bank debits excluding card-payment transfers.";
  const scopeLine = "Results View affects only reconciliation-oriented metrics. Monthly Actual, Net Result, Actual YTD Spend, Budget Remaining, Annual Tracking and Annual Guidance always use the Budget basis (bank expenses + credit-card purchases, excluding card-payment transfers).";

  const cashflowKnown = getKnownForMonthFromModeRows(month, "cashflow");
  const budgetKnown = getKnownForMonthFromModeRows(month, "budget");

  if (!Number.isFinite(cashflowKnown) || !Number.isFinite(budgetKnown)) {
    note.classList.remove("mode-diff-positive", "mode-diff-negative");
    note.innerHTML = `<span class="mode-diff-value">${modeLine}</span><br>${scopeLine}<br>View reconciliation appears after a pipeline import is available for both views.`;
    return;
  }

  const diff = Number((cashflowKnown - budgetKnown).toFixed(2));
  const absDiff = Math.abs(diff);
  note.classList.remove("mode-diff-positive", "mode-diff-negative");

  if (absDiff < 0.01) {
    note.innerHTML = `<span class="mode-diff-value">${modeLine}</span><br>${scopeLine}<br>${month}: <span class="mode-diff-value">No difference.</span> Bank View and Budget View Known Expenses are aligned.`;
    return;
  }

  if (diff > 0) {
    note.classList.add("mode-diff-positive");
    note.innerHTML = `<span class="mode-diff-value">${modeLine}</span><br>${scopeLine}<br>${month}: Bank View Known Expenses are <span class="mode-diff-value">${money.format(absDiff)} higher</span> than Budget View Known Expenses for this month.`;
    return;
  }

  note.classList.add("mode-diff-negative");
  note.innerHTML = `<span class="mode-diff-value">${modeLine}</span><br>${scopeLine}<br>${month}: Budget View Known Expenses are <span class="mode-diff-value">${money.format(absDiff)} higher</span> than Bank View because they include credit-card purchases.`;
}

function tryRestoreComputedState() {
  try {
    const rawRows = localStorage.getItem(STORAGE_ROWS_KEY);
    if (!rawRows) return false;
    const parsedRows = JSON.parse(rawRows);
    if (!Array.isArray(parsedRows) || !parsedRows.length) return false;

    state.rows = parsedRows.sort((a, b) => String(a.month || "").localeCompare(String(b.month || "")));

    const rawCategories = localStorage.getItem(STORAGE_CATEGORIES_KEY);
    state.categoryActualByMonth = rawCategories ? JSON.parse(rawCategories) : {};

    const rawMeta = localStorage.getItem(STORAGE_META_KEY);
    state.meta = rawMeta ? JSON.parse(rawMeta) : { source: "", importedAt: "", calcMode: "cashflow" };

    const modeRowsImportedAt = localStorage.getItem(STORAGE_MODE_ROWS_IMPORTED_AT_KEY);
    state.budgetRows = modeRowsImportedAt
      && state.meta.importedAt
      && modeRowsImportedAt === state.meta.importedAt
      ? loadSavedRowsForMode("budget")
      : [];
    if (!state.budgetRows.length && state.meta.calcMode === "budget") {
      state.budgetRows = normalizeRowsForMode(state.rows, "budget");
    }

    const rawOutliers = localStorage.getItem(STORAGE_OUTLIERS_KEY);
    state.outliersByMonth = rawOutliers ? JSON.parse(rawOutliers) : {};

    return true;
  } catch (_) {
    return false;
  }
}

function sourceLabel(source) {
  if (source === "pipeline-import") return "Pipeline import";
  if (source === "snapshot-default") return "Snapshot default file";
  if (source === "snapshot-csv") return "Snapshot CSV upload";
  if (source === "embedded-default") return "Embedded fallback data";
  return "Data source";
}

function formatImportedAt(ts) {
  if (!ts) return "";
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString();
}

function splitCsvLine(line) {
  const out = [];
  let cur = "";
  let inQ = false;

  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQ && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQ = !inQ;
      }
    } else if (ch === "," && !inQ) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }

  out.push(cur);
  return out;
}

function toNum(v) {
  if (!v) return 0;
  // Remove dollar signs, commas, and other currency symbols
  const n = Number(String(v).replace(/[$,]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function normCategory(raw) {
  const s = String(raw || "").trim().toLowerCase();
  if (!s) return "other";
  if (s.includes("grocer") || s === "food" || s.includes("supermarket")) return "food";
  if (s.includes("food & drink") || s.includes("restaurant") || s.includes("dining")) return "restaurants";
  if (s.includes("entertain") || s.includes("movie") || s.includes("stream") || s.includes("music")) return "entertainment";
  if (s.includes("travel") || s.includes("airline") || s.includes("hotel") || s.includes("lodging")) return "travel";
  if (s.includes("transport") || s.includes("uber") || s.includes("lyft") || s.includes("parking") || s.includes("toll")) return "transportation";
  if (s.includes("gas") || s.includes("fuel")) return "gas";
  if (s.includes("health") || s.includes("medical") || s.includes("pharmacy")) return "health";
  if (s.includes("bills") || s.includes("utilit") || s === "internet") return "utilities";
  if (s.includes("home") || s.includes("maint")) return "maint";
  if (s.includes("pool")) return "pool";
  if (s.includes("pest")) return "pest-control";
  if (s.includes("loan") || s.includes("mort")) return "loan-payment";
  if (s.includes("shopping") || s.includes("amazon") || s.includes("retail") || s.includes("department store")) return "shopping";
  if (s.includes("education") || s.includes("school") || s.includes("tuition")) return "education";
  if (s.includes("insurance")) return "insurance";
  return s.replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "other";
}

function inferCardCategoryByDescription(desc) {
  const d = String(desc || "").toLowerCase();
  if (!d) return "card-other";

  if (d.includes("walmart") || d.includes("publix") || d.includes("trader joe") || d.includes("whole foods") || d.includes("aldi") || d.includes("costco") || d.includes("sam's club")) return "food";
  if (d.includes("restaurant") || d.includes("cafe") || d.includes("coffee") || d.includes("starbucks") || d.includes("mcdonald") || d.includes("chipotle") || d.includes("chick-fil-a") || d.includes("doordash") || d.includes("uber eats")) return "restaurants";
  if (d.includes("netflix") || d.includes("spotify") || d.includes("hulu") || d.includes("disney") || d.includes("cinema") || d.includes("movie") || d.includes("amc")) return "entertainment";
  if (d.includes("amazon") || d.includes("target") || d.includes("best buy") || d.includes("etsy") || d.includes("ebay")) return "shopping";
  if (d.includes("airlines") || d.includes("delta") || d.includes("united") || d.includes("southwest") || d.includes("hotel") || d.includes("marriott") || d.includes("hilton") || d.includes("airbnb")) return "travel";
  if (d.includes("uber") || d.includes("lyft") || d.includes("shell") || d.includes("exxon") || d.includes("chevron") || d.includes("parking") || d.includes("sunpass")) return "transportation";
  if (d.includes("walgreens") || d.includes("cvs") || d.includes("pharmacy") || d.includes("doctor") || d.includes("dental")) return "health";
  if (d.includes("electric") || d.includes("water") || d.includes("internet") || d.includes("comcast") || d.includes("att") || d.includes("verizon") || d.includes("t-mobile")) return "utilities";

  return "card-other";
}

function inferBankCategory(desc) {
  const d = String(desc || "").toLowerCase();
  if (d.includes("cox communications")) return "utilities";
  if (d.includes("gainesville regional utilities") || d.includes(" gru")) return "utilities";
  if (d.includes("fcu") && d.includes("loan")) return "loan-payment";
  if (d.includes("arrow exterminators")) return "pest-control";
  if (d.includes("pool service") || d.includes("swim state")) return "pool";
  if (d.includes("davis gas")) return "gas";
  if (d.includes("climate first")) return "loan-payment";
  return "bank-other";
}

function addCategory(map, month, category, amount) {
  if (!month || !amount) return;
  if (!map[month]) map[month] = {};
  if (!map[month][category]) map[month][category] = 0;
  map[month][category] += amount;
}

function normalizeChartCategoryKey(category) {
  const c = String(category || "").trim().toLowerCase();
  if (!c) return "uncategorized";
  if (c === "bank-other" || c === "card-other" || c === "other") return "uncategorized";
  return c;
}

function categoryDisplayName(category) {
  const c = normalizeChartCategoryKey(category);
  const map = {
    food: "Food",
    restaurants: "Restaurants",
    entertainment: "Entertainment",
    shopping: "Shopping",
    travel: "Travel",
    transportation: "Transportation",
    utilities: "Utilities",
    health: "Health",
    gas: "Gas",
    maint: "Maintenance",
    pool: "Pool",
    "pest-control": "Pest Control",
    "loan-payment": "Loan Payment",
    insurance: "Insurance",
    education: "Education",
    uncategorized: "Uncategorized",
  };
  if (map[c]) return map[c];
  return c.split("-").filter(Boolean).map((part) => part[0].toUpperCase() + part.slice(1)).join(" ");
}

function mergeForChart(rawMap) {
  const merged = {};
  Object.keys(rawMap || {}).forEach((k) => {
    const nk = normalizeChartCategoryKey(k);
    merged[nk] = toNum(merged[nk]) + toNum(rawMap[k]);
  });
  return merged;
}

function parseBudgetCategoryCsv(csvText) {
  const rows = parseCsv(csvText);
  const out = {};
  rows.forEach((r) => {
    const cat = normCategory(r.name || r.category || r.item);
    const amt = toNum(r.budgetAmount || r.amount || r.monthly_amount);
    if (!amt) return;
    out[cat] = amt;
  });
  return out;
}


async function loadVendorMapping() {
  try {
    const text = await readTextFromUrl(VENDOR_MAPPING_PATH);
    const rows = parseCsv(text);
    const mapping = {};

    rows.forEach((r) => {
      // Look for "Category" or similar in Column A
      let category = null;
      for (const key of Object.keys(r)) {
        const k = key.trim().toLowerCase();
        // Match headers like "Category", "Budget Category", "budgetcategory"
        if (k === 'category' || k.includes('category')) {
          const val = String(r[key] || "").trim();
          if (val && val !== "SUM" && !val.startsWith("=")) {
            category = val;
            break;
          }
        }
      }
      
      // Look for "VENDOR" or similar in Column G
      let vendors = null;
      for (const key of Object.keys(r)) {
        const k = key.trim().toLowerCase();
        // Match headers like "VENDOR", "Vendor", "VENDOR PATTERNS", etc.
        if (k === 'vendor' || k.includes('vendor')) {
          const val = String(r[key] || "").trim();
          if (val && val.length > 0) {
            vendors = val;
            break;
          }
        }
      }

      if (!category || !vendors) return;

      // Split comma-delimited vendors and normalize each
      vendors
        .split(",")
        .map((v) => v.trim())
        .filter((v) => v.length > 0)
        .forEach((vendor) => {
          // Normalize spaces and convert to lowercase for matching
          const normalized = vendor.replace(/\s+/g, ' ').toLowerCase();
          if (!mapping[normalized]) {
            mapping[normalized] = category;
          }
        });
    });

    state.vendorMapping = mapping;
    console.log("[VENDOR MAPPING] Loaded", Object.keys(mapping).length, "vendor patterns");
    Object.keys(mapping).slice(0, 3).forEach(k => {
      console.log(`  "${k}" → "${mapping[k]}"`);
    });
    try {
      localStorage.setItem(STORAGE_VENDOR_MAPPING_KEY, JSON.stringify(mapping));
    } catch (_) {
      // Ignore storage failures
    }
  } catch (e) {
    console.warn("Could not load vendor mapping; continuing with empty mapping", e);
    state.vendorMapping = {};
  }
}

async function loadBudgetCategories() {
  try {
    // Load budget categories from processed budget-categories.csv
    const budgetPath = VENDOR_MAPPING_PATH.replace('vendor-category-mapping.csv', 'budget-categories.csv');
    const text = await readTextFromUrl(budgetPath);
    const rows = parseCsv(text);
    const categories = {};

    rows.forEach((r) => {
      // Extract Budget Category (Column A)
      let budgetCategory = null;
      for (const key of Object.keys(r)) {
        const k = key.trim().toLowerCase();
        if (k.includes('budget') && k.includes('category')) {
          budgetCategory = String(r[key] || "").trim();
          break;
        }
      }

      if (!budgetCategory) return;

      // Extract Monthly amount (Column B)
      let monthly = "0";
      for (const key of Object.keys(r)) {
        const k = key.trim().toLowerCase();
        if (k === 'monthly' || k === 'monthly ') {
          monthly = String(r[key] || "0").trim();
          break;
        }
      }

      // Extract Annual amount (Column E)
      let annual = "0";
      for (const key of Object.keys(r)) {
        const k = key.trim().toLowerCase();
        if (k === 'annual' || k === 'annual ') {
          annual = String(r[key] || "0").trim();
          break;
        }
      }

      categories[budgetCategory] = {
        category: budgetCategory,
        monthly: monthly,
        annual: annual
      };
    });

    state.budgetCategories = categories;
    console.log("[BUDGET CATEGORIES] Loaded", Object.keys(categories).length, "budget categories");
    Object.keys(categories).slice(0, 3).forEach(k => {
      console.log(`  "${k}" → monthly: ${categories[k].monthly}, annual: ${categories[k].annual}`);
    });

    // Populate budgetByCategory for chart rendering
    // Extract monthly amounts and convert to numbers for the chart
    const budgetByCategory = {};
    Object.entries(categories).forEach(([catName, catData]) => {
      const monthlyStr = String(catData.monthly || "0").trim();
      const monthlyNum = toNum(monthlyStr);
      if (monthlyNum > 0) {
        // Use category name as-is for now (can be normalized later if needed)
        budgetByCategory[catName] = monthlyNum;
      }
    });
    
    // Merge with any existing defaults, with loaded data taking precedence
    state.budgetByCategory = { ...state.budgetByCategory, ...budgetByCategory };
    console.log("[BUDGET BY CATEGORY] Updated from loaded file:", Object.keys(budgetByCategory).length, "categories");
    console.log("[BUDGET BY CATEGORY] Keys:", Object.keys(budgetByCategory).join(", "));
    if ("Mortgage" in budgetByCategory) {
      console.log("[MORTGAGE DEBUG] Mortgage found in budgetByCategory:", budgetByCategory["Mortgage"]);
    } else {
      console.log("[MORTGAGE DEBUG] WARNING: Mortgage NOT found in budgetByCategory");
      console.log("[MORTGAGE DEBUG] All category keys:", Object.keys(budgetByCategory));
    }
  } catch (e) {
    console.warn("Could not load budget categories; continuing without budget data", e);
    state.budgetCategories = {};
  }
}

// ===== PHASE 2: Configuration Loading =====

function cleanCurrencyValue(val) {
  // Convert " $2,200.00 " or "2200" to numeric value
  if (!val) return 0;
  const str = String(val).trim();
  if (!str) return 0;
  // Remove $ and commas
  const numeric = str.replace(/[$,]/g, '');
  const num = parseFloat(numeric);
  return isNaN(num) ? 0 : num;
}

function parseBudgetConfigCsv(csvText) {
  try {
    const rows = parseCsv(csvText);
    const parsed = [];
    const validation = {
      totalRows: rows.length,
      validRows: 0,
      emptyRows: 0,
      errors: [],
      missingCategory: 0,
      missingSubcategory: 0,
      missingBudget: 0,
      invalidBudget: 0,
      blankBudget: 0,
      sumAllBudgets: 0,
      budgetByCategory: {}, // For reporting only
    };

    rows.forEach((row, idx) => {
      const category = String(row.Category || "").trim();
      const subcategory = String(row.Subcategory || "").trim();
      const budgetStr = String(row['Monthy Budget'] || row['Monthly Budget'] || "").trim();

      // Check for empty rows
      if (!category && !subcategory && !budgetStr) {
        validation.emptyRows++;
        return;
      }

      // Parse budget value
      const budget = cleanCurrencyValue(budgetStr);
      const numericBudgetStr = budgetStr.replace(/[$,]/g, "").trim();

      // Validation checks
      if (!category) {
        validation.missingCategory++;
        validation.errors.push(`Row ${idx + 2}: Missing Category`);
      }
      if (!subcategory) {
        validation.missingSubcategory++;
        validation.errors.push(`Row ${idx + 2}: Missing Subcategory`);
      }
      if (!budgetStr) {
        validation.missingBudget++;
        validation.errors.push(`Row ${idx + 2}: Missing Monthly Budget`);
      }
      if (budgetStr && (!numericBudgetStr || !Number.isFinite(Number(numericBudgetStr)))) {
        validation.invalidBudget++;
        validation.errors.push(`Row ${idx + 2}: Invalid Monthly Budget`);
      }
      if (budgetStr && budget === 0) {
        validation.blankBudget++;
      }

      // Store parsed row (preserve all data, including incomplete rows for visibility)
      parsed.push({
        category,
        subcategory,
        budget,
        _originalRow: row, // Keep original for debugging
      });

      // Track sum and category breakdown
      if (category && budget > 0) {
        validation.sumAllBudgets += budget;
        if (!validation.budgetByCategory[category]) {
          validation.budgetByCategory[category] = 0;
        }
        validation.budgetByCategory[category] += budget;
        validation.validRows++;
      }
    });

    return { parsed, validation };
  } catch (e) {
    console.error("[BUDGET CONFIG] Parse error:", e);
    return {
      parsed: [],
      validation: {
        totalRows: 0,
        validRows: 0,
        errors: [String(e)],
        sumAllBudgets: 0,
        budgetByCategory: {},
      },
    };
  }
}

function parseBankRulesCsv(csvText) {
  try {
    const rows = parseCsv(csvText);
    const parsed = [];
    const validation = {
      totalRows: rows.length,
      validRows: 0,
      errors: [],
      missingMatchText: 0,
      missingCategory: 0,
      missingSubcategory: 0,
      duplicateMatchText: {},
    };

    rows.forEach((row, idx) => {
      const matchText = String(row['Match Text'] || "").trim();
      const category = String(row.Category || "").trim();
      const subcategory = String(row.Subcategory || "").trim();

      // Validation checks
      if (!matchText) {
        validation.missingMatchText++;
        validation.errors.push(`Row ${idx + 2}: Missing Match Text`);
      }
      if (!category) {
        validation.missingCategory++;
        validation.errors.push(`Row ${idx + 2}: Missing Category`);
      }
      if (!subcategory) {
        validation.missingSubcategory++;
        validation.errors.push(`Row ${idx + 2}: Missing Subcategory`);
      }

      // Track duplicate Match Text values
      if (matchText) {
        if (!validation.duplicateMatchText[matchText]) {
          validation.duplicateMatchText[matchText] = 0;
        }
        validation.duplicateMatchText[matchText]++;
      }

      // Store parsed row (preserve order and all data)
      parsed.push({
        matchText,
        category,
        subcategory,
        _originalRow: row,
        _rowIndex: idx, // Track original order
      });

      if (matchText && category && subcategory) {
        validation.validRows++;
      }
    });

    // Convert duplicate count to list of duplicates
    validation.duplicatesFound = Object.entries(validation.duplicateMatchText)
      .filter(([_, count]) => count > 1)
      .map(([text, count]) => ({ matchText: text, occurrences: count }));

    return { parsed, validation };
  } catch (e) {
    console.error("[BANK RULES] Parse error:", e);
    return {
      parsed: [],
      validation: {
        totalRows: 0,
        validRows: 0,
        errors: [String(e)],
        duplicatesFound: [],
      },
    };
  }
}

function hasBudgetConfig(year) {
  return state.budgetConfigStatus === "loaded" && state.budgetConfigYear === String(year || "");
}

function budgetConfigMessage(year) {
  const rawYear = String(year || "");
  if (!/^\d{4}$/.test(rawYear)) return "Budget unavailable: no valid tracking year is selected.";
  const selectedYear = rawYear;
  const fileName = `Budget_${selectedYear}.csv`;
  if (state.budgetConfigYear === selectedYear) {
    if (state.budgetConfigStatus === "loaded") return `Source: data/config/${fileName}`;
    if (state.budgetConfigStatus === "loading") return `Loading data/config/${fileName}...`;
    if (state.budgetConfigError) return state.budgetConfigError;
  }
  return `Budget unavailable: data/config/${fileName} has not been loaded.`;
}

function renderBudgetConfigStatus(year = state.selectedYear) {
  const status = document.getElementById("budget-source-status");
  if (!status) return;
  const selectedYear = String(year || "");
  const fileName = `Budget_${selectedYear}.csv`;
  status.textContent = budgetConfigMessage(year).replace(`data/config/${fileName}`, fileName);
  status.title = /^\d{4}$/.test(selectedYear) ? `Source path: data/config/${fileName}` : "";
}

async function loadBudgetConfig(year) {
  const selectedYear = String(year || "");
  if (/^\d{4}$/.test(selectedYear) && hasBudgetConfig(selectedYear)) return true;

  const requestId = ++state.budgetConfigRequestId;
  const fileName = `Budget_${selectedYear}.csv`;
  const configPath = `../data/config/${fileName}`;
  state.budgetConfigYear = selectedYear;
  state.budgetConfigStatus = "loading";
  state.budgetConfigError = "";
  state.budgetConfigRows = [];
  state.budgetConfigValidation = null;
  state.budgetByCategory = {};
  renderBudgetConfigStatus(selectedYear);

  if (!/^\d{4}$/.test(selectedYear)) {
    state.budgetConfigStatus = "unavailable";
    state.budgetConfigError = "Budget unavailable: no valid tracking year is selected.";
    renderBudgetConfigStatus(selectedYear);
    return false;
  }

  try {
    console.log("[BUDGET CONFIG] Loading from:", configPath);
    const text = await readTextFromUrl(configPath);
    const { parsed, validation } = parseBudgetConfigCsv(text);
    const valid = parsed.length > 0
      && validation.errors.length === 0
      && Number.isFinite(validation.sumAllBudgets);

    if (requestId !== state.budgetConfigRequestId) return false;

    state.budgetConfigRows = parsed;
    state.budgetConfigValidation = validation;
    if (!valid) {
      const details = validation.errors.length
        ? validation.errors.slice(0, 3).join("; ")
        : "no valid budget rows were found";
      state.budgetConfigStatus = "unavailable";
      state.budgetConfigError = `Budget unavailable: ${fileName} is invalid: ${details}.`;
      state.budgetByCategory = {};
      console.warn("[BUDGET CONFIG]", state.budgetConfigError);
      renderBudgetConfigStatus(selectedYear);
      return false;
    }

    const budgetByCategory = {};
    Object.entries(validation.budgetByCategory).forEach(([category, budget]) => {
      budgetByCategory[category] = budget;
    });

    state.budgetByCategory = budgetByCategory;
    state.budgetConfigStatus = "loaded";
    console.log("[BUDGET CONFIG] Loaded", parsed.length, "rows, valid:", validation.validRows);
    console.log("[BUDGET CONFIG] Sum of all monthly budgets:", validation.sumAllBudgets);
    renderBudgetConfigStatus(selectedYear);
    return true;
  } catch (e) {
    if (requestId !== state.budgetConfigRequestId) return false;
    state.budgetConfigStatus = "unavailable";
    state.budgetConfigError = `Budget unavailable: could not load data/config/${fileName}.`;
    state.budgetConfigRows = [];
    state.budgetConfigValidation = {
      totalRows: 0,
      validRows: 0,
      errors: [state.budgetConfigError],
      sumAllBudgets: 0,
      budgetByCategory: {},
    };
    state.budgetByCategory = {};
    console.warn("[BUDGET CONFIG]", state.budgetConfigError, e);
    renderBudgetConfigStatus(selectedYear);
    return false;
  }
}

function buildBudgetComparisonYear(parsedRows, year) {
  const categoriesByKey = new Map();
  parsedRows.forEach((row) => {
    const category = String(row.category || "").trim();
    if (!category) return;

    const monthlyBudget = Number(row.budget);
    if (!Number.isFinite(monthlyBudget)) {
      throw new Error(`Budget_${year}.csv contains a non-numeric budget for "${category}".`);
    }

    const key = category.toLowerCase();
    const categoryBudget = categoriesByKey.get(key) || { key, category, monthlyBudget: 0 };
    categoryBudget.monthlyBudget += monthlyBudget;
    categoriesByKey.set(key, categoryBudget);
  });

  const categories = Array.from(categoriesByKey.values()).map((item) => {
    const monthlyBudget = Number(item.monthlyBudget.toFixed(2));
    return {
      key: item.key,
      category: item.category,
      annualBudget: Number((monthlyBudget * 12).toFixed(2)),
    };
  }).sort((a, b) => a.category.localeCompare(b.category, undefined, { sensitivity: "base" }));

  return {
    year,
    categories,
    annualTotal: Number(categories.reduce((sum, item) => sum + item.annualBudget, 0).toFixed(2)),
  };
}

function buildBudgetComparisonModel(budgetsByYear) {
  const categoriesByKey = new Map();
  BUDGET_COMPARISON_YEARS.forEach((year) => {
    budgetsByYear[year].categories.forEach((item) => {
      const category = categoriesByKey.get(item.key) || {
        key: item.key,
        category: item.category,
        annual2026: 0,
        annual2027: 0,
      };
      category[`annual${year}`] = item.annualBudget;
      categoriesByKey.set(item.key, category);
    });
  });

  const categories = Array.from(categoriesByKey.values()).map((item) => {
    const dollarChange = Number((item.annual2027 - item.annual2026).toFixed(2));
    return {
      ...item,
      dollarChange,
      percentageChange: item.annual2026 === 0
        ? null
        : Number(((dollarChange / item.annual2026) * 100).toFixed(2)),
    };
  }).sort((a, b) => a.category.localeCompare(b.category, undefined, { sensitivity: "base" }));

  const totalChange = Number((budgetsByYear["2027"].annualTotal - budgetsByYear["2026"].annualTotal).toFixed(2));
  const total2026 = budgetsByYear["2026"].annualTotal;

  return {
    budgetsByYear,
    categories,
    totalChange,
    totalPercentageChange: total2026 === 0
      ? null
      : Number(((totalChange / total2026) * 100).toFixed(2)),
    maxCategoryBudget: Math.max(0, ...categories.flatMap((item) => [item.annual2026, item.annual2027])),
  };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (character) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]);
}

function formatSignedCurrency(value) {
  if (value > 0) return `+${money.format(value)}`;
  if (value < 0) return `-${money.format(Math.abs(value))}`;
  return money.format(0);
}

function formatSignedPercent(value) {
  if (value === null || value === undefined) return "N/A";
  if (value > 0) return `+${value.toFixed(1)}%`;
  if (value < 0) return `-${Math.abs(value).toFixed(1)}%`;
  return "0.0%";
}

function budgetComparisonPercentLabel(currentBudget, percentageChange) {
  if (percentageChange !== null) return formatSignedPercent(percentageChange);
  return currentBudget > 0 ? "New" : "N/A";
}

function renderBudgetComparison() {
  const summaryIds = [
    "budget-comparison-total-2026",
    "budget-comparison-total-2027",
    "budget-comparison-total-change",
    "budget-comparison-total-percent",
  ];
  const chart = document.getElementById("budget-comparison-chart");
  const tableBody = document.getElementById("budget-comparison-tbody");
  const status = document.getElementById("budget-comparison-status");
  const legend = document.getElementById("budget-comparison-legend");
  if (!chart || !tableBody) return;

  const comparison = state.budgetComparison;
  if (comparison.status !== "loaded" || !comparison.model) {
    const loading = comparison.status === "loading";
    summaryIds.forEach((id) => {
      const element = document.getElementById(id);
      if (element) element.textContent = loading ? "Loading..." : "Unavailable";
    });
    if (legend) legend.hidden = true;
    if (status) {
      status.textContent = loading
        ? "Loading yearly budget files..."
        : `Budget comparison unavailable: ${comparison.error || "yearly budget data could not be loaded."}`;
    }
    chart.innerHTML = `<div class="comparison-empty">${loading ? "Loading comparison..." : "Budget comparison unavailable."}</div>`;
    tableBody.innerHTML = `<tr><td colspan="5" class="comparison-empty">${loading ? "Loading comparison..." : "Budget comparison unavailable."}</td></tr>`;
    return;
  }

  const model = comparison.model;
  const budget2026 = model.budgetsByYear["2026"].annualTotal;
  const budget2027 = model.budgetsByYear["2027"].annualTotal;
  const totalPercentLabel = budgetComparisonPercentLabel(
    budget2027,
    model.totalPercentageChange
  );
  document.getElementById("budget-comparison-total-2026").textContent = money.format(budget2026);
  document.getElementById("budget-comparison-total-2027").textContent = money.format(budget2027);
  document.getElementById("budget-comparison-total-change").textContent = formatSignedCurrency(model.totalChange);
  document.getElementById("budget-comparison-total-percent").textContent = totalPercentLabel;
  if (legend) legend.hidden = false;
  if (status) status.textContent = "";

  const maxBudget = model.maxCategoryBudget || 1;
  const seriesMarkup = (year, annualBudget, yearClass) => {
    const width = maxBudget > 0 ? (annualBudget / maxBudget) * 100 : 0;
    return `
      <div class="budget-comparison-series">
        <span class="budget-comparison-series-year">${year}</span>
        <div class="budget-comparison-track" aria-hidden="true">
          <div class="budget-comparison-bar ${yearClass}" style="width:${width.toFixed(2)}%"></div>
        </div>
        <span class="budget-comparison-value">${money.format(annualBudget)}</span>
      </div>
    `;
  };

  chart.innerHTML = model.categories.map((category) => `
    <div class="budget-comparison-row">
      <div class="budget-comparison-category">${escapeHtml(category.category)}</div>
      <div class="budget-comparison-series-list">
        ${seriesMarkup("2026", category.annual2026, "budget-comparison-bar-2026")}
        ${seriesMarkup("2027", category.annual2027, "budget-comparison-bar-2027")}
      </div>
    </div>
  `).join("");

  tableBody.innerHTML = model.categories.map((category) => `
    <tr>
      <th scope="row">${escapeHtml(category.category)}</th>
      <td class="numeric">${money.format(category.annual2026)}</td>
      <td class="numeric">${money.format(category.annual2027)}</td>
      <td class="numeric">${formatSignedCurrency(category.dollarChange)}</td>
      <td class="numeric">${budgetComparisonPercentLabel(
        category.annual2027,
        category.percentageChange
      )}</td>
    </tr>
  `).join("");
}

async function loadBudgetComparison() {
  state.budgetComparison = { status: "loading", model: null, error: "" };
  renderBudgetComparison();

  try {
    const yearBudgets = await Promise.all(BUDGET_COMPARISON_YEARS.map(async (year) => {
      const fileName = `Budget_${year}.csv`;
      let text;
      try {
        text = await readTextFromUrl(`../data/config/${fileName}`);
      } catch (error) {
        throw new Error(`Could not load ${fileName}: ${error.message}`);
      }

      const { parsed, validation } = parseBudgetConfigCsv(text);
      const valid = parsed.length > 0
        && validation.errors.length === 0
        && Number.isFinite(validation.sumAllBudgets);
      if (!valid) {
        const details = validation.errors.length
          ? validation.errors.slice(0, 3).join("; ")
          : "no valid budget rows were found";
        throw new Error(`${fileName} is invalid: ${details}`);
      }

      return [year, buildBudgetComparisonYear(parsed, year)];
    }));

    const budgetsByYear = Object.fromEntries(yearBudgets);
    state.budgetComparison = {
      status: "loaded",
      model: buildBudgetComparisonModel(budgetsByYear),
      error: "",
    };
  } catch (error) {
    state.budgetComparison = {
      status: "unavailable",
      model: null,
      error: String(error && error.message ? error.message : error),
    };
    console.warn("[BUDGET COMPARISON]", state.budgetComparison.error);
  }

  renderBudgetComparison();
}

async function loadBankRules() {
  const rulesPath = "../data/config/Bank rules.csv";
  try {
    console.log("[BANK RULES] Loading from:", rulesPath);
    const text = await readTextFromUrl(rulesPath);
    const { parsed, validation } = parseBankRulesCsv(text);
    state.bankRulesRows = parsed;
    state.bankRulesValidation = validation;
    console.log("[BANK RULES] Loaded", parsed.length, "rows, valid:", validation.validRows);
    console.log("[BANK RULES] Preserved order:", parsed.length, "rows in original sequence");
    return { success: true, parsed, validation };
  } catch (e) {
    console.warn("[BANK RULES] Could not load:", e.message);
    state.bankRulesRows = [];
    state.bankRulesValidation = {
      totalRows: 0,
      validRows: 0,
      errors: [String(e)],
      duplicatesFound: [],
    };
    return { success: false, error: String(e) };
  }
}

async function loadCheckOverrides() {
  const overridesPath = "../data/config/Check overrides.csv";
  const overrides = {};
  try {
    const text = await readTextFromUrl(overridesPath);
    parseCsv(text).forEach((row, idx) => {
      const checkNumber = String(row["Check Number"] || "").trim();
      const category = String(row.Category || "").trim();
      const subcategory = String(row.Subcategory || "").trim();
      if (!checkNumber || !category) {
        console.warn(`[CHECK OVERRIDES] Row ${idx + 2}: missing Check Number or Category, skipped`);
        return;
      }
      if (overrides[checkNumber]) {
        console.warn(`[CHECK OVERRIDES] Row ${idx + 2}: duplicate check ${checkNumber}, first row wins`);
        return;
      }
      overrides[checkNumber] = { category, subcategory };
    });
    console.log("[CHECK OVERRIDES] Loaded", Object.keys(overrides).length, "overrides");
  } catch (e) {
    console.warn("[CHECK OVERRIDES] Could not load:", e.message);
  }
  state.checkOverrides = overrides;
}

async function loadCreditCardOverrides() {
  const overridesPath = "../data/config/Credit card overrides.csv";
  const overrides = [];
  try {
    const text = await readTextFromUrl(overridesPath);
    parseCsv(text).forEach((row, idx) => {
      const matchText = String(row["Match Text"] || "").trim();
      const category = String(row.Category || "").trim();
      if (!matchText || !category) {
        console.warn(`[CREDIT CARD OVERRIDES] Row ${idx + 2}: missing Match Text or Category, skipped`);
        return;
      }
      overrides.push({
        matchText,
        category,
        subcategory: String(row.Subcategory || "").trim(),
        notes: String(row.Notes || "").trim(),
      });
    });
    console.log("[CREDIT CARD OVERRIDES] Loaded", overrides.length, "overrides");
  } catch (e) {
    console.warn("[CREDIT CARD OVERRIDES] Could not load:", e.message);
  }
  state.creditCardOverrides = overrides;
}

function warnForCreditCardOverrideCategories() {
  if (!hasBudgetConfig(state.selectedYear)) return;
  const budgetCategories = new Set(
    (state.budgetConfigRows || [])
      .map((row) => String(row.category || "").trim().toLowerCase())
      .filter(Boolean)
  );
  state.creditCardOverrides.forEach((override) => {
    if (!budgetCategories.has(override.category.toLowerCase())) {
      console.warn(
        `[CREDIT CARD OVERRIDES] Category "${override.category}" is not in Budget_${state.selectedYear}.csv; override remains active`
      );
    }
  });
}

async function loadAndValidateConfiguration() {
  console.log("[CONFIG] Starting Phase 2: Configuration loading");
  const budgetResult = await loadBudgetConfig(state.selectedYear);
  const rulesResult = await loadBankRules();
  
  try {
    localStorage.setItem(STORAGE_BUDGET_CONFIG_KEY, JSON.stringify(state.budgetConfigRows));
    localStorage.setItem(STORAGE_BANK_RULES_KEY, JSON.stringify(state.bankRulesRows));
  } catch (_) {
    // Ignore storage failures
  }

  return { budgetResult, rulesResult };
}


function findCategoryByVendor(merchantName) {
  if (!merchantName) return null;
  const merchant = String(merchantName).trim().toLowerCase();
  if (!merchant) return null;

  // Normalize spaces for matching (collapse multiple spaces to single space)
  const merchantNormalized = merchant.replace(/\s+/g, ' ');

  // Try exact matches first
  if (state.vendorMapping[merchantNormalized]) {
    return state.vendorMapping[merchantNormalized];
  }

  // Try partial matches (vendor name contains mapping key or vice versa)
  for (const [vendorPattern, category] of Object.entries(state.vendorMapping)) {
    // Also normalize the pattern for comparison
    const patternNormalized = vendorPattern.replace(/\s+/g, ' ');
    if (merchantNormalized.includes(patternNormalized) || patternNormalized.includes(merchantNormalized)) {
      console.log(`[MATCH] "${merchantName}" → "${category}" (pattern: "${vendorPattern}")`);
      return category;
    }
  }

  return null;
}

// ===== PHASE 3: Bank Rules Matching =====
function matchBankRuleByDescription(description) {
  if (!description) return null;
  const desc = String(description).trim().toLowerCase();
  if (!desc || !state.bankRulesRows || state.bankRulesRows.length === 0) return null;

  // Evaluate rules in original CSV order (first match wins)
  for (const rule of state.bankRulesRows) {
    const matchText = String(rule.matchText || "").trim().toLowerCase();
    if (!matchText) continue;

    // Case-insensitive substring/contains matching
    if (desc.includes(matchText)) {
      console.log(`[BANK RULE MATCH] "${description}" matched rule "${rule.matchText}" → Category: "${rule.category}"`);
      return {
        category: rule.category,
        subcategory: rule.subcategory,
      };
    }
  }

  return null;
}
// ===== End Phase 3 Bank Rules Matching =====

function matchCreditCardOverrideByDescription(description) {
  const desc = String(description || "").trim().toLowerCase();
  if (!desc) return null;

  for (const override of state.creditCardOverrides) {
    const matchText = String(override.matchText || "").trim().toLowerCase();
    if (matchText && desc.includes(matchText)) return override;
  }
  return null;
}

async function loadBankCardInfoByMonth() {
  try {
    const text = await readTextFromUrl(BANK_EXPENSES_DETAIL_PATH);
    const rows = parseCsv(text);
    const out = {};

    rows.forEach((r) => {
      const month = String(r.month || "").trim();
      const payee = String(r.payee || "");
      const amount = toNum(r.amount);
      if (!month || !amount) return;
      if (!isCardTransferDescription(payee)) return;

      if (!out[month]) out[month] = 0;
      out[month] += amount;
    });

    Object.keys(out).forEach((m) => {
      out[m] = Number(out[m].toFixed(2));
    });

    state.bankCardInfoByMonth = out;
  } catch (_) {
    state.bankCardInfoByMonth = {};
  }
}

function parseDateToMonth(dateValue) {
  if (!dateValue) return "";
  const s = String(dateValue).trim();
  if (!s) return "";

  const mdy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (mdy) {
    const m = mdy[1].padStart(2, "0");
    return `${mdy[3]}-${m}`;
  }

  const ymd = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2]}`;
  }

  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) {
    const m = String(d.getMonth() + 1).padStart(2, "0");
    return `${d.getFullYear()}-${m}`;
  }

  return "";
}

function isCardTransferDescription(desc) {
  const d = String(desc || "").toLowerCase();
  return (
    d.includes("payment to chase card") ||
    d.includes("chase credit crd autopay") ||
    d.includes("orig co name:chase credit crd")
  );
}

function ensureMonthBucket(map, month) {
  if (!map[month]) {
    map[month] = {
      month,
      incomeObserved: 0,
      incomeBackfill: 0,
      incomeTotalForMonth: 0,
      cardPurchasesObserved: 0,
      bankExpensesObserved: 0,
      knownExpensesTotal: 0,
      netObservedMinusKnownExpenses: 0,
    };
  }
  return map[month];
}

function flagOutliersInTransaction(amount, desc, month) {
  const absAmount = Math.abs(amount);
  if (absAmount < OUTLIER_THRESHOLD) return null;

  if (!state.outliersByMonth[month]) {
    state.outliersByMonth[month] = [];
  }

  const outlier = {
    amount: absAmount,
    description: desc,
    isIncome: amount > 0,
    reason: `Large ${amount > 0 ? "income" : "expense"} (>${money.format(OUTLIER_THRESHOLD)})`,
  };

  state.outliersByMonth[month].push(outlier);
  console.log(`[OUTLIER] Flagged $${absAmount.toFixed(2)} in ${month}: ${desc}`);
  return outlier;
}

function buildSnapshotFromRawUploads(bankRows, cardRows1, cardRows2, calcMode) {
  const byMonth = {};
  const categoryByMonth = {}; // Track category-level actuals
  const mode = calcMode === "budget" ? "budget" : "cashflow";
  state.outliersByMonth = {}; // Reset outliers for this run
  
  // Phase 3: Initialize statistics tracking
  state.phase3Stats = {
    bankTransactionsExamined: 0,
    bankTransactionsMatched: 0,
    bankTransactionsUnmatched: [],
    cardTransactionsExamined: 0,
    cardTransactionsWithCategory: 0,
    cardTransactionsBlankCategory: [],
  };
  
  console.log(`[BUILD] Starting snapshot with ${bankRows.length} bank rows, mode: ${mode}`);

  bankRows.forEach((r) => {
    const month = parseDateToMonth(r["Posting Date"] || r["Post Date"] || r["Transaction Date"] || r.Date);
    if (!month) return;

    const amount = toNum(r.Amount);
    if (!amount) return;

    const bucket = ensureMonthBucket(byMonth, month);
    const desc = r.Description || "";

    // Check for outliers first - if flagged, exclude from calculations
    const isOutlier = flagOutliersInTransaction(amount, desc, month);
    if (isOutlier) {
      console.log(`[SKIP] Excluding $${amount.toFixed(2)} from ${month} totals`);
      return; // Skip adding outlier to bucket
    }

    if (amount > 0) {
      console.log(`[INCOME] Adding $${amount.toFixed(2)} to ${month}`);
      bucket.incomeObserved += amount;
      return;
    }

    console.log(`[EXPENSE] Processing expense $${amount.toFixed(2)}`);

    if (mode === "cashflow" && isCardTransferDescription(desc)) {
      bucket.cardPurchasesObserved += Math.abs(amount);
      return;
    }

    if (mode === "budget" && isCardTransferDescription(desc)) {
      return;
    }

    // ===== PHASE 3: Bank Transaction Categorization via Bank rules.csv =====
    state.phase3Stats.bankTransactionsExamined++;
    const checkNumber = String(r["Check or Slip #"] || "").trim();
    const ruleMatch = (checkNumber && state.checkOverrides[checkNumber]) || matchBankRuleByDescription(desc);
    
    if (ruleMatch) {
      state.phase3Stats.bankTransactionsMatched++;
      addCategory(categoryByMonth, month, ruleMatch.category, Math.abs(amount));
    } else {
      addCategory(categoryByMonth, month, "uncategorized", Math.abs(amount));
      state.phase3Stats.bankTransactionsUnmatched.push({
        month,
        description: desc,
        amount: Math.abs(amount),
      });
      console.log(`[BANK UNMATCHED] No rule matched: "${desc}" ($${Math.abs(amount).toFixed(2)})`);
    }
    // ===== End Phase 3 Bank Categorization =====

    bucket.bankExpensesObserved += Math.abs(amount);
  });

  [cardRows1, cardRows2].forEach((cardRows) => {
    if (mode !== "budget") return;

    cardRows.forEach((r) => {
      const type = String(r.Type || "").toLowerCase();
      const amount = toNum(r.Amount);
      if (type !== "sale" || amount >= 0) return;

      const month = parseDateToMonth(r["Post Date"] || r["Transaction Date"] || r.Date);
      if (!month) return;

      const desc = r.Description || r.Merchant || r.Payee || "";

      // Check for outliers in credit card transactions too
      const isOutlier = flagOutliersInTransaction(amount, desc, month);
      if (isOutlier) {
        return; // Skip adding outlier to bucket
      }

      // ===== PHASE 3: Credit Card Categorization via Chase Category Column =====
      state.phase3Stats.cardTransactionsExamined++;
      const chaseCategory = String(r.Category || "").trim();
      
      if (chaseCategory) {
        state.phase3Stats.cardTransactionsWithCategory++;
        const override = matchCreditCardOverrideByDescription(desc);
        addCategory(categoryByMonth, month, override ? override.category : chaseCategory, Math.abs(amount));
      } else {
        // Chase Category is blank/missing - leave uncategorized (no fallback in Phase 3)
        state.phase3Stats.cardTransactionsBlankCategory.push({
          month,
          description: desc,
          amount: Math.abs(amount),
        });
        addCategory(categoryByMonth, month, "uncategorized", Math.abs(amount));
        console.log(`[CARD BLANK] Chase Category missing for: "${desc}" ($${Math.abs(amount).toFixed(2)})`);
      }
      // ===== End Phase 3 Credit Card Categorization =====

      const bucket = ensureMonthBucket(byMonth, month);
      bucket.cardPurchasesObserved += Math.abs(amount);
    });
  });

  // Store category actuals in state
  state.categoryActualByMonth = categoryByMonth;

  const rows = Object.values(byMonth)
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((r) => {
      r.incomeObserved = Number(r.incomeObserved.toFixed(2));
      r.cardPurchasesObserved = Number(r.cardPurchasesObserved.toFixed(2));
      r.bankExpensesObserved = Number(r.bankExpensesObserved.toFixed(2));
      r.incomeTotalForMonth = Number((r.incomeObserved + r.incomeBackfill).toFixed(2));
      if (mode === "cashflow") {
        r.knownExpensesTotal = Number(r.bankExpensesObserved.toFixed(2));
      } else {
        // Budget mode compares observed spend against baseline budget; do not add baseline into expenses.
        r.knownExpensesTotal = Number((r.cardPurchasesObserved + r.bankExpensesObserved).toFixed(2));
      }
      r.netObservedMinusKnownExpenses = Number((r.incomeTotalForMonth - r.knownExpensesTotal).toFixed(2));
      return r;
    });

  return rows;
}

function setStatus(msg) {
  document.getElementById("status-line").textContent = msg;
}

function normalizeProfile(raw) {
  const preferredMode = raw?.preferredMode === "budget" ? "budget" : "cashflow";

  return {
    name: String(raw?.name || "").trim(),
    preferredMode,
  };
}

function loadProfileFromStorage() {
  try {
    const raw = localStorage.getItem(STORAGE_PROFILE_KEY);
    if (!raw) return { ...DEFAULT_PROFILE };
    const parsed = JSON.parse(raw);
    return normalizeProfile(parsed);
  } catch (_) {
    return { ...DEFAULT_PROFILE };
  }
}


function persistProfile(profile) {
  try {
    localStorage.setItem(STORAGE_PROFILE_KEY, JSON.stringify(profile || DEFAULT_PROFILE));
  } catch (_) {
    // Ignore storage failures.
  }
}

function setProfileStatus(msg) {
  const el = document.getElementById("profile-status");
  if (!el) return;
  el.textContent = msg;
}

function profileFirstName() {
  const full = String(state.profile?.name || "").trim();
  if (!full) return "Fname";
  const first = full.split(/\s+/).filter(Boolean)[0] || "Fname";
  return first;
}

function possessiveName(name) {
  const n = String(name || "").trim();
  if (!n) return "Fname's";
  return /s$/i.test(n) ? `${n}'` : `${n}'s`;
}

function updateBrandingFromProfile() {
  const first = profileFirstName();
  const brand = `${possessiveName(first)} Personal Budget`;
  const brandEl = document.querySelector(".brand-text");
  if (brandEl) {
    brandEl.textContent = brand;
  }
  document.title = `${brand} Dashboard`;
}

function applyProfileToUi() {
  const p = state.profile || DEFAULT_PROFILE;

  const nameEl = document.getElementById("profile-name-input");
  const modeEl = document.getElementById("profile-mode-input");

  if (nameEl) nameEl.value = p.name;
  if (modeEl) modeEl.value = p.preferredMode;
}

function applyProfileDefaultsToPipelineInputs(options = {}) {
  const p = state.profile || DEFAULT_PROFILE;
  const applyMode = Boolean(options.applyMode);

  const calcModeEl = document.getElementById("calc-mode-input");
  if (calcModeEl) {
    calcModeEl.value = p.preferredMode;
    updateCalcModeTooltip();
    if (applyMode) {
      calcModeEl.dispatchEvent(new Event("change", { bubbles: true }));
    }
  }
}

function readProfileFromUi() {
  const name = document.getElementById("profile-name-input")?.value || "";
  const preferredModeRaw = document.getElementById("profile-mode-input")?.value || "cashflow";

  return normalizeProfile({
    name,
    preferredMode: preferredModeRaw,
  });
}

function saveProfile() {
  const profile = readProfileFromUi();
  state.profile = profile;
  persistProfile(profile);
  updateBrandingFromProfile();
  applyProfileToUi();
  applyProfileDefaultsToPipelineInputs({ applyMode: true });
  setProfileStatus("Profile saved. Defaults are now applied to Import Pipeline inputs.");
}

function resetProfile() {
  state.profile = { ...DEFAULT_PROFILE };
  persistProfile(state.profile);
  updateBrandingFromProfile();
  applyProfileToUi();
  applyProfileDefaultsToPipelineInputs({ applyMode: true });
  setProfileStatus("Profile reset to defaults.");
}

function updatePipelineKnownExpensesDefinition(modeOverride) {
  const modeInput = document.getElementById("calc-mode-input");
  const mode = modeOverride || (modeInput?.value || state.meta.calcMode || "cashflow");
  const normalizedMode = mode === "budget" ? "budget" : "cashflow";

  const header = document.getElementById("known-expenses-header");
  const summary = document.getElementById("pipeline-mode-summary");

  if (header) {
    header.textContent = normalizedMode === "budget"
      ? "Known Expenses (Budget View)"
      : "Known Expenses (Bank View)";
  }

  if (summary) {
    summary.textContent = normalizedMode === "budget"
      ? "Budget View combines bank expenses (excluding card-payment transfers) with credit-card purchases to show total spending regardless of when the card bill is paid. This is the basis used for Monthly Actual and annual tracking."
      : "Bank View uses bank credits and bank expenses (excluding card-payment transfers) for reconciling to bank activity. Credit-card purchases are not added to Known Expenses in this view; Monthly Actual and annual tracking still include them.";
  }
}

function normalizeRoute(routeValue) {
  if (!routeValue) return "dashboard";
  const route = String(routeValue).replace(/^#/, "").trim().toLowerCase();
  return ROUTES.includes(route) ? route : "dashboard";
}

function applyRoute(route) {
  const normalized = normalizeRoute(route);
  state.route = normalized;

  document.querySelectorAll(".menu-link[data-route]").forEach((link) => {
    const linkRoute = normalizeRoute(link.getAttribute("data-route"));
    link.classList.toggle("active", linkRoute === normalized);
  });

  document.querySelectorAll("[data-route]").forEach((el) => {
    if (el.classList.contains("menu-link")) return;
    const panelRoute = normalizeRoute(el.getAttribute("data-route"));
    el.classList.toggle("panel-hidden", panelRoute !== normalized);
  });

  document.getElementById("menu-links").classList.remove("open");
}

function routeFromHash() {
  return normalizeRoute(window.location.hash);
}

function updateTopMeta() {
  const monthsEl = document.getElementById("months-loaded");
  if (monthsEl) {
    monthsEl.textContent = `Months loaded: ${state.rows.length}`;
  }

  const runEl = document.getElementById("last-run");
  if (!runEl) return;

  const when = formatImportedAt(state.meta.importedAt);
  if (state.meta.source === "pipeline-import") {
    runEl.textContent = when ? `Last pipeline run: ${when}` : "Last pipeline run: --";
    return;
  }

  const label = sourceLabel(state.meta.source);
  runEl.textContent = when ? `Last data update (${label}): ${when}` : "Last data update: --";
}

function yearFromMonth(month) {
  const s = String(month || "");
  return s.length >= 4 ? s.slice(0, 4) : "";
}

function monthIndexFromMonth(month) {
  const s = String(month || "");
  const m = Number(s.slice(5, 7));
  if (!Number.isFinite(m) || m < 1 || m > 12) return 0;
  return m;
}

function getTransactionYears() {
  return Array.from(new Set(state.rows.map((r) => yearFromMonth(r.month)).filter(Boolean))).sort();
}

function getAvailableYears() {
  return Array.from(new Set([
    ...getTransactionYears(),
    ...CONFIGURED_BUDGET_YEARS,
  ])).sort();
}

function rowsForYear(year) {
  return state.rows
    .filter((r) => yearFromMonth(r.month) === year)
    .slice()
    .sort((a, b) => String(a.month || "").localeCompare(String(b.month || "")));
}

function latestMonthForYear(year) {
  const rows = rowsForYear(year);
  if (!rows.length) return "";
  return String(rows[rows.length - 1].month || "");
}

function yearForCurrentRows() {
  if (state.selectedMonth && state.rows.some((row) => String(row.month) === state.selectedMonth)) {
    return yearFromMonth(state.selectedMonth);
  }
  const years = getTransactionYears();
  return state.selectedYear && years.includes(state.selectedYear)
    ? state.selectedYear
    : (years[years.length - 1] || "");
}

async function handleTrackingYearChange(year) {
  const targetMonth = latestMonthForYear(year);
  if (targetMonth) {
    const monthSel = document.getElementById("month-select");
    if (monthSel) monthSel.value = targetMonth;
    return handleMonthSelection(targetMonth);
  }

  state.selectedYear = String(year || "");
  state.selectedMonth = "";
  const monthSel = document.getElementById("month-select");
  if (monthSel) monthSel.value = "";
  const loadPromise = loadBudgetConfig(state.selectedYear);
  renderNoActualDataForYear(state.selectedYear);
  await loadPromise;
  if (state.selectedYear !== String(year || "")) return false;
  renderNoActualDataForYear(state.selectedYear);
  return hasBudgetConfig(state.selectedYear);
}

function renderNoActualDataForYear(year) {
  const noData = "No actual data";
  ["kpi-income", "kpi-expense", "kpi-net", "kpi-card", "kpi-bank"].forEach((id) => {
    document.getElementById(id).textContent = noData;
  });
  const budgetValue = hasBudgetConfig(year)
    ? money.format(state.budgetConfigValidation.sumAllBudgets)
    : (state.budgetConfigStatus === "loading" && state.budgetConfigYear === year ? "Loading..." : "Unavailable");
  document.getElementById("kpi-base").textContent = budgetValue;
  const netEl = document.getElementById("kpi-net");
  netEl.classList.remove("kpi-net-positive", "kpi-net-negative");

  const modeDiffNote = document.getElementById("mode-diff-note");
  if (modeDiffNote) {
    modeDiffNote.classList.remove("mode-diff-positive", "mode-diff-negative");
    modeDiffNote.textContent = `No actual data is available for ${year}.`;
  }
  const flaggedTransactions = document.getElementById("flagged-transactions");
  if (flaggedTransactions) flaggedTransactions.textContent = `No actual data is available for ${year}.`;
  const categoryChart = document.getElementById("category-chart");
  if (categoryChart) categoryChart.textContent = `No actual data is available for ${year}.`;

  renderBudgetConfigStatus(year);
  renderYtdCategoryAnalysis(year);
  renderDashboardTrendlines();
  renderSpikeNarrative();
}

async function handleMonthSelection(month) {
  const selectedMonth = String(month || "");
  const year = yearFromMonth(selectedMonth);
  state.selectedMonth = selectedMonth;
  state.selectedYear = year;

  const yearSel = document.getElementById("year-select");
  if (yearSel) yearSel.value = year;

  if (hasBudgetConfig(year)) {
    renderKpis(selectedMonth);
    return true;
  }

  const loadPromise = loadBudgetConfig(year);
  renderKpis(selectedMonth);
  const loaded = await loadPromise;
  if (state.selectedYear !== year || state.selectedMonth !== selectedMonth) return false;
  renderKpis(selectedMonth);
  return loaded;
}

function renderYearSelector() {
  const sel = document.getElementById("year-select");
  if (!sel) return;

  const years = getAvailableYears();
  sel.innerHTML = "";

  years.forEach((y) => {
    const opt = document.createElement("option");
    opt.value = y;
    opt.textContent = y;
    sel.appendChild(opt);
  });

  if (!years.length) {
    state.selectedYear = "";
    return;
  }

  if (!state.selectedYear || !years.includes(state.selectedYear)) {
    state.selectedYear = years[years.length - 1];
  }
  sel.value = state.selectedYear;

  sel.onchange = () => handleTrackingYearChange(sel.value);
}

function renderMonthSelector() {
  const sel = document.getElementById("month-select");
  sel.innerHTML = "";

  const rowsDesc = state.rows.slice().sort((a, b) => String(b.month || "").localeCompare(String(a.month || "")));

  rowsDesc.forEach((r) => {
    const opt = document.createElement("option");
    opt.value = r.month;
    opt.textContent = r.month;
    sel.appendChild(opt);
  });

  sel.onchange = () => handleMonthSelection(sel.value);

  if (state.rows.length) {
    let targetMonth = state.selectedMonth && state.rows.some((r) => String(r.month) === state.selectedMonth)
      ? state.selectedMonth
      : "";
    if (!targetMonth && state.selectedYear) {
      targetMonth = latestMonthForYear(state.selectedYear);
    }
    if (!targetMonth) {
      targetMonth = String(state.rows[state.rows.length - 1].month || "");
    }
    sel.value = targetMonth;
    renderKpis(targetMonth);
  }
}

function renderKpis(month) {
  const row = state.rows.find((r) => r.month === month);
  if (!row) return;

  const income = toNum(row.incomeTotalForMonth || row.incomeObserved);
  const budgetKnown = toNum(getKnownForMonthFromModeRows(month, "budget"));
  const net = Number((income - budgetKnown).toFixed(2));
  const cardFromRow = toNum(row.cardPurchasesObserved);
  const cardFallback = toNum(state.bankCardInfoByMonth[month]);
  const card = cardFromRow > 0 ? cardFromRow : cardFallback;
  const bank = toNum(row.bankExpensesObserved);
  state.selectedMonth = month;
  const inferredYear = yearFromMonth(month);
  if (inferredYear) {
    state.selectedYear = inferredYear;
    const yearSel = document.getElementById("year-select");
    if (yearSel && yearSel.value !== inferredYear) {
      yearSel.value = inferredYear;
    }
  }
  const budgetAvailable = hasBudgetConfig(inferredYear);
  const baseline = budgetAvailable ? toNum(state.budgetConfigValidation?.sumAllBudgets || 0) : null;

  document.getElementById("kpi-income").textContent = money.format(income);
  document.getElementById("kpi-expense").textContent = money.format(budgetKnown);
  document.getElementById("kpi-net").textContent = money.format(net);
  document.getElementById("kpi-card").textContent = money.format(card);
  document.getElementById("kpi-bank").textContent = money.format(bank);
  document.getElementById("kpi-base").textContent = budgetAvailable
    ? money.format(baseline)
    : (state.budgetConfigStatus === "loading" && state.budgetConfigYear === inferredYear ? "Loading..." : "Unavailable");
  renderBudgetConfigStatus(inferredYear);

  const netEl = document.getElementById("kpi-net");
  netEl.classList.remove("kpi-net-positive", "kpi-net-negative");
  netEl.classList.add(net >= 0 ? "kpi-net-positive" : "kpi-net-negative");

  renderModeDifferenceCallout(month);

  renderFlaggedTransactions(month);
  renderYtdCategoryAnalysis(state.selectedYear);
  renderDashboardTrendlines();
  renderSpikeNarrative();
}

function renderFlaggedTransactions(month) {
  const container = document.getElementById("flagged-transactions");
  if (!container) return;

  const outliers = state.outliersByMonth[month] || [];
  if (!outliers.length) {
    container.innerHTML = '<div class="flagged-empty">No flagged transactions for this month.</div>';
    return;
  }

  const html = `
    <div class="flagged-header">
      <div class="flagged-count">${outliers.length} flagged transaction${outliers.length === 1 ? "" : "s"}</div>
    </div>
    <div class="flagged-list">
      ${outliers.map((o) => `
        <div class="flagged-row">
          <div class="flagged-reason">${o.reason}</div>
          <div class="flagged-amount ${o.isIncome ? "income" : "expense"}">${o.isIncome ? "+" : "−"}${money.format(o.amount)}</div>
          <div class="flagged-desc">${o.description}</div>
        </div>
      `).join("")}
    </div>
  `;
  container.innerHTML = html;
}

function computeYtdCategoryAnalysis(year) {
  if (!year) year = state.selectedYear;
  if (!year) return null;

  // Get all rows for the selected year, sorted by month
  const yearRows = rowsForYear(year);
  if (!yearRows.length) return null;

  // Latest month determines the YTD period length
  const latestMonth = yearRows[yearRows.length - 1].month;
  const latestMonthNum = monthIndexFromMonth(latestMonth);

  // YTD Budget multiplier = calendar month number (1-12)
  // Example: October (month 10) = multiply by 10
  const ytdMultiplier = latestMonthNum;

  // YTD includes all months from January through latest month
  const ytdMonths = yearRows.filter((r) => {
    const m = monthIndexFromMonth(r.month);
    return m <= latestMonthNum;
  });

  const budgetAvailable = hasBudgetConfig(year);

  // Normalize and collect all categories from the selected year's budget and actuals
  // Use normalizeChartCategoryKey to ensure "Solar Loan" doesn't duplicate
  const normalizedBudget = budgetAvailable ? mergeForChart(state.budgetByCategory || {}) : {};
  const normalizedBudgetKeys = Object.keys(normalizedBudget);

  const allNormalizedActualCategories = new Set();
  ytdMonths.forEach((r) => {
    const monthActuals = state.categoryActualByMonth[r.month] || {};
    const normalizedMonthActuals = mergeForChart(monthActuals);
    Object.keys(normalizedMonthActuals).forEach((cat) => allNormalizedActualCategories.add(cat));
  });

  // Combine normalized budget and actual categories
  const allCategories = new Set([...normalizedBudgetKeys, ...allNormalizedActualCategories]);

  // Calculate YTD for each category
  const ytdData = [];
  Array.from(allCategories).forEach((category) => {
    // YTD Budget = monthly budget × calendar month number of latest month
    const monthlyBudget = toNum(normalizedBudget[category] || 0);
    const ytdBudget = budgetAvailable ? monthlyBudget * ytdMultiplier : null;

    // YTD Actual = sum of actuals for all months in YTD period (normalized)
    let ytdActual = 0;
    ytdMonths.forEach((r) => {
      const monthActuals = state.categoryActualByMonth[r.month] || {};
      const normalizedMonthActuals = mergeForChart(monthActuals);
      ytdActual += toNum(normalizedMonthActuals[category] || 0);
    });

    const variance = budgetAvailable ? ytdActual - ytdBudget : null;

    ytdData.push({
      category,
      displayName: categoryDisplayName(category),
      ytdBudget: budgetAvailable ? Number(ytdBudget.toFixed(2)) : null,
      ytdActual: Number(ytdActual.toFixed(2)),
      variance: budgetAvailable ? Number(variance.toFixed(2)) : null,
    });
  });

  // Sort by largest positive variance first (over-budget categories at top)
  ytdData.sort((a, b) => b.variance - a.variance);

  return {
    year,
    budgetAvailable,
    latestMonth,
    ytdMultiplier,
    ytdMonths: ytdMonths.map((r) => r.month),
    categories: ytdData,
  };
}

function renderYtdCategoryAnalysis(year) {
  const tableBody = document.getElementById("ytd-category-tbody");
  if (!tableBody) return;

  const budgetHeading = document.getElementById("ytd-category-budget-heading");
  if (budgetHeading) budgetHeading.textContent = "YTD Budget";

  if (!rowsForYear(year).length && hasBudgetConfig(year)) {
    if (budgetHeading) budgetHeading.textContent = "Annual Budget";
    const annualBudgets = mergeForChart(state.budgetByCategory || {});
    tableBody.innerHTML = Object.entries(annualBudgets).map(([category, monthlyBudget]) => `
      <tr class="variance-neutral">
        <td>${categoryDisplayName(category)}</td>
        <td class="numeric">${money.format(toNum(monthlyBudget) * 12)}</td>
        <td class="numeric">Unavailable</td>
        <td class="numeric">Unavailable</td>
      </tr>
    `).join("");
    return;
  }

  const ytdAnalysis = computeYtdCategoryAnalysis(year);
  if (!ytdAnalysis || !ytdAnalysis.categories.length) {
    tableBody.innerHTML = `<tr><td colspan="4" class="cat-empty">No actual data is available for ${year}.</td></tr>`;
    return;
  }

  const cats = ytdAnalysis.categories;
  const budgetStatus = state.budgetConfigStatus === "loading" && state.budgetConfigYear === year
    ? "Loading..."
    : "Unavailable";

  // Render table with YTD Budget, YTD Actual, and Variance
  const tableHtml = cats.map((c) => {
    const varianceClass = !ytdAnalysis.budgetAvailable
      ? "variance-neutral"
      : (c.variance > 0 ? "variance-over" : (c.variance < 0 ? "variance-under" : "variance-neutral"));
    return `
      <tr class="${varianceClass}">
        <td>${c.displayName}</td>
        <td class="numeric">${ytdAnalysis.budgetAvailable ? money.format(c.ytdBudget) : budgetStatus}</td>
        <td class="numeric">${money.format(c.ytdActual)}</td>
        <td class="numeric">${ytdAnalysis.budgetAvailable ? money.format(c.variance) : budgetStatus}</td>
      </tr>
    `;
  }).join("");

  tableBody.innerHTML = tableHtml;
}

function renderCategoryChart(month) {
  const container = document.getElementById("category-chart");
  if (!container) return;

  const actualMap = mergeForChart(state.categoryActualByMonth[month] || {});
  const budgetMap = mergeForChart(state.budgetByCategory || {});
  const categories = Array.from(new Set([...Object.keys(actualMap), ...Object.keys(budgetMap)]));

  console.log("[CHART] Month:", month);
  console.log("[CHART] Budget categories available:", Object.keys(budgetMap).join(", "));
  console.log("[CHART] Actual categories for month:", Object.keys(actualMap).join(", "));
  console.log("[CHART] Combined categories to render:", categories.join(", "));
  if ("Mortgage" in budgetMap) {
    console.log("[CHART] Mortgage budget amount:", budgetMap["Mortgage"]);
  }

  if (!categories.length) {
    container.innerHTML = '<div class="cat-empty">No category data available for this month yet.</div>';
    return;
  }

  categories.sort((a, b) => {
    const av = Math.max(toNum(actualMap[a]), toNum(budgetMap[a]));
    const bv = Math.max(toNum(actualMap[b]), toNum(budgetMap[b]));
    return bv - av;
  });

  const maxVal = Math.max(1, ...categories.map((c) => Math.max(toNum(actualMap[c]), toNum(budgetMap[c]))));

  container.innerHTML = categories.map((c) => {
    const actual = toNum(actualMap[c]);
    const budget = toNum(budgetMap[c]);
    const aPct = Math.max(0, Math.round((actual / maxVal) * 100));
    const bPct = Math.max(0, Math.round((budget / maxVal) * 100));
    return `
      <div class="cat-row">
        <div class="cat-name">${categoryDisplayName(c)}</div>
        <div class="cat-bars">
          <div class="cat-track"><div class="cat-bar budget" style="width:${bPct}%"></div></div>
          <div class="cat-track"><div class="cat-bar actual" style="width:${aPct}%"></div></div>
        </div>
        <div class="cat-values">Budget ${money.format(budget)} | Actual ${money.format(actual)}</div>
      </div>
    `;
  }).join("");
}

function renderTrend() {
  const container = document.getElementById("trend-list");
  container.innerHTML = "";

  const rowsDesc = state.rows.slice().sort((a, b) => String(b.month || "").localeCompare(String(a.month || "")));

  const maxAbs = Math.max(
    1,
    ...state.rows.map((r) => Math.abs(toNum(r.netObservedMinusKnownExpenses)))
  );

  rowsDesc.forEach((r) => {
    const net = toNum(r.netObservedMinusKnownExpenses);
    const widthPct = Math.max(2, Math.round((Math.abs(net) / maxAbs) * 100));

    const row = document.createElement("div");
    row.className = "trend-row";
    row.innerHTML = `
      <div class="trend-month">${r.month}</div>
      <div class="trend-bar-track">
        <div class="trend-bar ${net >= 0 ? "pos" : "neg"}" style="width:${widthPct}%"></div>
      </div>
      <div class="trend-net">${money.format(net)}</div>
    `;

    container.appendChild(row);
  });
}

function pointsToPolyline(points) {
  return points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
}

function computeAnnualTracking(year) {
  const yearRows = (state.budgetRows || [])
    .filter((r) => r && typeof r === "object" && yearFromMonth(r.month) === year)
    .slice()
    .sort((a, b) => String(a.month || "").localeCompare(String(b.month || "")));
  const budgetAvailable = hasBudgetConfig(year);
  const hasActualData = yearRows.length > 0;
  if (!hasActualData && !budgetAvailable) return null;

  const seenMonths = new Set();
  for (const row of yearRows) {
    const month = String(row.month || "");
    const hasBankField = Object.prototype.hasOwnProperty.call(row, "bankExpensesObserved");
    const hasCardField = Object.prototype.hasOwnProperty.call(row, "cardPurchasesObserved");
    const hasObservedFields = hasBankField && hasCardField;
    const hasKnownField = Object.prototype.hasOwnProperty.call(row, "knownExpensesTotal");
    const isValidAmount = (value) => value !== null
      && value !== undefined
      && String(value).trim() !== ""
      && Number.isFinite(Number(String(value).replace(/[$,]/g, "")));
    const hasValidSpending = hasObservedFields
      ? isValidAmount(row.bankExpensesObserved) && isValidAmount(row.cardPurchasesObserved)
      : hasKnownField && isValidAmount(row.knownExpensesTotal);

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month) || !hasValidSpending || seenMonths.has(month)) {
      return null;
    }
    seenMonths.add(month);
  }

  const monthlyBudget = budgetAvailable ? toNum(state.budgetConfigValidation?.sumAllBudgets || 0) : null;
  const annualBudget = budgetAvailable ? monthlyBudget * 12 : null;

  const actualByMonth = {};
  const incomeByMonth = {};
  yearRows.forEach((r) => {
    const mi = monthIndexFromMonth(r.month);
    if (!mi) return;

    const hasObservedFields = Object.prototype.hasOwnProperty.call(r, "bankExpensesObserved")
      && Object.prototype.hasOwnProperty.call(r, "cardPurchasesObserved");
    const bank = toNum(r.bankExpensesObserved);
    const card = toNum(r.cardPurchasesObserved);
    const known = toNum(r.knownExpensesTotal);

    // Budget rows exclude card-payment transfers and include eligible card purchases.
    actualByMonth[mi] = hasObservedFields
      ? bank + card
      : known;

    // Collect income by month
    const income = toNum(r.incomeTotalForMonth || r.incomeObserved);
    incomeByMonth[mi] = income;
  });

  let actualYtd = 0;
  let incomeYtd = 0;
  let latestMonth = 0;
  for (let m = 1; m <= 12; m += 1) {
    if (Object.prototype.hasOwnProperty.call(actualByMonth, m)) {
      actualYtd += toNum(actualByMonth[m]);
      incomeYtd += toNum(incomeByMonth[m] || 0);
      latestMonth = m;
    }
  }

  const budgetYtd = budgetAvailable && hasActualData ? monthlyBudget * latestMonth : null;
  const varianceYtd = budgetAvailable && hasActualData ? actualYtd - budgetYtd : null;
  const remainingBudget = budgetAvailable && hasActualData ? annualBudget - actualYtd : null;
  const remainingMonths = Math.max(0, 12 - latestMonth);
  const targetMonthlyForRemaining = budgetAvailable && hasActualData
    ? (remainingMonths > 0 ? remainingBudget / remainingMonths : 0)
    : null;
  const neededReductionPerMonth = budgetAvailable && hasActualData
    ? Math.max(0, monthlyBudget - Math.max(0, targetMonthlyForRemaining))
    : null;

  const cumulativeBudget = [];
  const cumulativeActual = [];
  let runBudget = 0;
  let runActual = 0;
  for (let m = 1; m <= 12; m += 1) {
    if (budgetAvailable) {
      runBudget += monthlyBudget;
      cumulativeBudget.push(runBudget);
    } else {
      cumulativeBudget.push(null);
    }
    if (m <= latestMonth) {
      runActual += toNum(actualByMonth[m]);
      cumulativeActual.push(runActual);
    } else {
      cumulativeActual.push(null);
    }
  }

  return {
    year,
    yearRows,
    budgetAvailable,
    hasActualData,
    monthlyBudget,
    annualBudget,
    latestMonth,
    incomeYtd: hasActualData ? incomeYtd : null,
    actualYtd: hasActualData ? actualYtd : null,
    budgetYtd,
    varianceYtd,
    remainingBudget,
    remainingMonths,
    targetMonthlyForRemaining,
    neededReductionPerMonth,
    cumulativeBudget,
    cumulativeActual,
  };
}

function resetAnnualSummary() {
  ["annual-budget", "annual-income-ytd", "annual-actual-ytd", "annual-remaining", "annual-reduction"].forEach((id) => {
    const el = document.getElementById(id);
    if (el) el.textContent = "--";
  });
}

function renderAnnualSummary(annual) {
  const annualBudgetEl = document.getElementById("annual-budget");
  const annualIncomeEl = document.getElementById("annual-income-ytd");
  const annualActualEl = document.getElementById("annual-actual-ytd");
  const annualRemainingEl = document.getElementById("annual-remaining");
  const annualReductionEl = document.getElementById("annual-reduction");
  if (!annualBudgetEl || !annualIncomeEl || !annualActualEl || !annualRemainingEl || !annualReductionEl) return;

  const budgetValue = (value) => annual.budgetAvailable ? money.format(value) : "Unavailable";
  annualBudgetEl.textContent = budgetValue(annual.annualBudget);
  if (!annual.hasActualData) {
    annualIncomeEl.textContent = "No actual data";
    annualActualEl.textContent = "No actual data";
    annualRemainingEl.textContent = "Unavailable";
    annualReductionEl.textContent = "Unavailable";
    return;
  }
  annualIncomeEl.textContent = money.format(annual.incomeYtd);
  annualActualEl.textContent = money.format(annual.actualYtd);
  annualRemainingEl.textContent = budgetValue(annual.remainingBudget);

  if (!annual.budgetAvailable) {
    annualReductionEl.textContent = "Unavailable";
  } else if (annual.remainingMonths <= 0) {
    annualReductionEl.textContent = "N/A (Dec data)";
  } else if (annual.remainingBudget <= 0) {
    annualReductionEl.textContent = "Already over annual";
  } else {
    annualReductionEl.textContent = `${money.format(annual.neededReductionPerMonth)}/mo`;
  }
}

function renderDashboardTrendlines() {
  const container = document.getElementById("dashboard-trendlines");
  if (!container) return;

  const annual = computeAnnualTracking(state.selectedYear);
  if (!annual) {
    const budgetLegend = document.getElementById("budget-legend-item");
    if (budgetLegend) budgetLegend.hidden = true;
    const annualBudget = document.getElementById("annual-budget");
    if (annualBudget) {
      annualBudget.textContent = hasBudgetConfig(state.selectedYear)
        ? money.format(state.budgetConfigValidation.sumAllBudgets * 12)
        : (state.budgetConfigStatus === "loading" && state.budgetConfigYear === state.selectedYear
          ? "Loading..."
          : "Unavailable");
    }
    ["annual-income-ytd", "annual-actual-ytd", "annual-remaining", "annual-reduction"].forEach((id) => {
      const el = document.getElementById(id);
      if (el) el.textContent = "No actual data";
    });
    container.innerHTML = `<div class="line-empty">No actual data is available for ${state.selectedYear}.</div>`;
    return;
  }
  renderAnnualSummary(annual);
  const budgetLegend = document.getElementById("budget-legend-item");
  if (budgetLegend) budgetLegend.hidden = !annual.budgetAvailable;
  const actualLegend = document.getElementById("actual-legend-item");
  if (actualLegend) actualLegend.hidden = !annual.hasActualData;

  const width = 980;
  const height = 280;
  const pad = { top: 16, right: 14, bottom: 34, left: 52 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const months = MONTH_NAMES_SHORT;
  const budgetSeries = annual.budgetAvailable ? annual.cumulativeBudget : [];
  const expenseSeries = annual.cumulativeActual;
  const maxY = Math.max(
    1,
    ...budgetSeries.filter((value) => value !== null),
    ...expenseSeries.filter((v) => v !== null).map((v) => toNum(v))
  );

  const xFor = (idx) => {
    if (months.length === 1) return pad.left + innerW / 2;
    return pad.left + (idx / (months.length - 1)) * innerW;
  };
  const yFor = (value) => pad.top + innerH - (value / maxY) * innerH;

  const budgetPts = annual.budgetAvailable
    ? budgetSeries.map((v, i) => ({ x: xFor(i), y: yFor(v), value: v, label: `${months[i]} ${annual.year}` }))
    : [];
  const expensePts = expenseSeries
    .map((v, i) => (v === null ? null : ({ x: xFor(i), y: yFor(v), value: v, label: `${months[i]} ${annual.year}` })))
    .filter(Boolean);

  const yTicks = 4;
  const yTickEls = [];
  for (let i = 0; i <= yTicks; i += 1) {
    const t = i / yTicks;
    const y = pad.top + innerH - t * innerH;
    const val = t * maxY;
    yTickEls.push(`<line class="line-grid" x1="${pad.left}" y1="${y}" x2="${pad.left + innerW}" y2="${y}" />`);
    yTickEls.push(`<text class="line-y-label" x="${pad.left - 6}" y="${y + 3}" text-anchor="end">${Math.round(val).toLocaleString()}</text>`);
  }

  const xLabelStep = 2;
  const xTickEls = months.map((m, i) => {
    if (i % xLabelStep !== 0 && i !== months.length - 1) return "";
    const x = xFor(i);
    return `<text class="line-x-label" x="${x}" y="${height - 10}" text-anchor="middle">${m}</text>`;
  }).join("");

  const budgetDots = budgetPts.map((p) => `<circle class="line-dot-budget" cx="${p.x}" cy="${p.y}" r="2.4"><title>${p.label} Budget-to-date ${money.format(p.value)}</title></circle>`).join("");
  const expenseDots = expensePts.map((p) => `<circle class="line-dot-expense" cx="${p.x}" cy="${p.y}" r="2.4"><title>${p.label} Actual-to-date ${money.format(p.value)}</title></circle>`).join("");
  const budgetPath = annual.budgetAvailable
    ? `<polyline class="line-path-budget" points="${pointsToPolyline(budgetPts)}" />`
    : "";
  const expensePath = annual.hasActualData
    ? `<polyline class="line-path-expense" points="${pointsToPolyline(expensePts)}" />`
    : "";
  const budgetNotice = annual.budgetAvailable
    ? ""
    : `<div class="line-empty">${budgetConfigMessage(annual.year)} Actual spending is shown without a budget line.</div>`;
  const chartLabel = annual.budgetAvailable
    ? (annual.hasActualData
      ? `${annual.year} cumulative budget versus cumulative actual expenses`
      : `${annual.year} cumulative budget; no actual spending data available`)
    : `${annual.year} cumulative actual spending; budget unavailable`;

  container.innerHTML = `
    ${budgetNotice}
    <svg class="line-chart-svg" viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${chartLabel}">
      ${yTickEls.join("")}
      <line class="line-axis" x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + innerH}" />
      <line class="line-axis" x1="${pad.left}" y1="${pad.top + innerH}" x2="${pad.left + innerW}" y2="${pad.top + innerH}" />
      ${budgetPath}
      ${expensePath}
      ${budgetDots}
      ${expenseDots}
      ${xTickEls}
    </svg>
  `;
}

function median(values) {
  if (!values.length) return 0;
  const sorted = values.slice().sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return (sorted[mid - 1] + sorted[mid]) / 2;
  }
  return sorted[mid];
}

function renderSpikeNarrative() {
  const container = document.getElementById("spike-narrative");
  if (!container) return;

  const annual = computeAnnualTracking(state.selectedYear);
  if (!annual) {
    container.innerHTML = `<div class="spike-callout">No actual data is available for ${state.selectedYear}; annual guidance will appear after transactions are imported.</div>`;
    return;
  }
  if (!annual.hasActualData) {
    container.innerHTML = `<div class="spike-callout">Annual budget is ${money.format(annual.annualBudget)}. Annual guidance and Budget Remaining are unavailable until actual transactions are imported.</div>`;
    return;
  }

  const monthLabel = annual.latestMonth > 0
    ? `${MONTH_NAMES_SHORT[annual.latestMonth - 1]} ${annual.year}`
    : annual.year;
  if (!annual.budgetAvailable) {
    container.innerHTML = `<div class="spike-callout">${budgetConfigMessage(annual.year)} Annual guidance is unavailable. Actual spending through ${monthLabel} is ${money.format(annual.actualYtd)}.</div>`;
    return;
  }

  const varianceDirection = annual.varianceYtd >= 0 ? "over" : "under";
  const varianceAbs = money.format(Math.abs(annual.varianceYtd));

  let actionText = "";
  if (annual.remainingMonths <= 0) {
    actionText = `December data is loaded, so no later months remain to adjust. Variance is ${varianceAbs} ${varianceDirection} the full-year budget. If December is only partly imported, this will change once the rest of the month is included.`;
  } else if (annual.remainingBudget <= 0) {
    actionText = `You are already ${money.format(Math.abs(annual.remainingBudget))} over the full-year budget. Even zero spend for remaining months cannot fully recover this year.`;
  } else if (annual.targetMonthlyForRemaining >= annual.monthlyBudget) {
    const headroom = annual.targetMonthlyForRemaining - annual.monthlyBudget;
    actionText = `You are tracking under annual budget pace. Remaining months can average up to ${money.format(annual.targetMonthlyForRemaining)} (${money.format(headroom)} above your Monthly Budget) and still finish within annual budget.`;
  } else {
    actionText = `To align to the annual budget, remaining months should average ${money.format(annual.targetMonthlyForRemaining)} each, which is a reduction of ${money.format(annual.neededReductionPerMonth)} per month from your current Monthly Budget.`;
  }

  container.innerHTML = `
    <div class="spike-callout">Annual budget is ${money.format(annual.annualBudget)}. Through ${monthLabel}, actual spending (bank expenses plus credit-card purchases, excluding card-payment transfers) is ${money.format(annual.actualYtd)} vs budget-to-date ${money.format(annual.budgetYtd)} (${varianceAbs} ${varianceDirection}).</div>
    <ul>
      <li><strong>Budget remaining:</strong> ${money.format(annual.remainingBudget)} across ${annual.remainingMonths} months.</li>
      <li><strong>Current Monthly Budget:</strong> ${money.format(annual.monthlyBudget)}.</li>
    </ul>
    <div>${actionText}</div>
  `;
}

function renderTable() {
  const body = document.getElementById("snapshot-body");
  body.innerHTML = "";

  const rowsDesc = state.rows.slice().sort((a, b) => String(b.month || "").localeCompare(String(a.month || "")));

  rowsDesc.forEach((r) => {
    const tr = document.createElement("tr");
    tr.innerHTML = `
      <td>${r.month}</td>
      <td class="right">${money.format(toNum(r.incomeTotalForMonth || r.incomeObserved))}</td>
      <td class="right">${money.format(toNum(r.knownExpensesTotal))}</td>
      <td class="right">${money.format(toNum(r.netObservedMinusKnownExpenses))}</td>
    `;
    body.appendChild(tr);
  });
}

function renderAll() {
  if (!state.rows.length) {
    setStatus("No rows parsed from CSV.");
    updatePipelineKnownExpensesDefinition();
    resetAnnualSummary();
    renderDashboardTrendlines();
    renderSpikeNarrative();
    return;
  }

  renderYearSelector();
  renderMonthSelector();
  renderTrend();
  renderTable();
  updateTopMeta();
  updatePipelineKnownExpensesDefinition(state.meta.calcMode);
  setStatus(`Results loaded: ${state.rows.length} months now visible in UI.`);
}

async function loadDefaultCsv(options = {}) {
  // No snapshot available - only pipeline imports supported
  // Try to restore last pipeline import from localStorage
  if (tryRestoreComputedState() && state.meta.source === "pipeline-import") {
    const calcModeEl = document.getElementById("calc-mode-input");
    const preferredMode = (state.meta.calcMode === "budget" || state.meta.calcMode === "cashflow")
      ? state.meta.calcMode
      : "cashflow";
    if (calcModeEl) calcModeEl.value = preferredMode;

    const applied = applySavedModeRows(preferredMode, false);
    if (!applied) {
      state.rows = normalizeRowsForMode(state.rows, preferredMode);
    }

    state.selectedYear = yearForCurrentRows();
    if (state.selectedYear) await loadBudgetConfig(state.selectedYear);
    renderAll();

    const when = formatImportedAt(state.meta.importedAt);
    setStatus(when
      ? `Loaded last pipeline import from ${when}.`
      : "Loaded last pipeline import from browser storage.");
    return true;
  }

  // No saved data and no snapshot available
  setStatus("No data loaded. Use Import Pipeline to upload statements.");
  return false;
}

async function parseInputFile(inputId) {
  const el = document.getElementById(inputId);
  const file = el.files && el.files[0];
  if (!file) {
    throw new Error(`Missing file for ${inputId}`);
  }
  const text = await file.text();
  return parseCsv(text);
}

async function runRawImports() {
  try {
    // Ensure vendor mapping is loaded before processing
    if (Object.keys(state.vendorMapping).length === 0) {
      console.log("[IMPORT] Vendor mapping empty, loading now...");
      await loadVendorMapping();
    }

    // Ensure budget categories are loaded
    if (Object.keys(state.budgetCategories).length === 0) {
      console.log("[IMPORT] Budget categories empty, loading now...");
      await loadBudgetCategories();
    }

    // Phase 3: Ensure Bank rules are loaded before processing transactions
    if (!state.bankRulesRows || state.bankRulesRows.length === 0) {
      console.log("[IMPORT] Bank rules empty, loading now...");
      await loadBankRules();
    }

    await loadCheckOverrides();
    await loadCreditCardOverrides();
    
    const required = ["bank-csv-input", "card1-csv-input", "card2-csv-input"];
    const missing = required.filter((id) => {
      const el = document.getElementById(id);
      return !(el && el.files && el.files.length > 0);
    });

    if (missing.length > 0) {
      if (hasSavedPipelineImport() && tryRestoreComputedState() && state.meta.source === "pipeline-import") {
        const calcMode = document.getElementById("calc-mode-input").value || "cashflow";
        const applied = applySavedModeRows(calcMode, false);
        if (!applied) {
          state.rows = normalizeRowsForMode(state.rows, calcMode);
        }
        state.selectedYear = yearForCurrentRows();
        if (state.selectedYear) await loadBudgetConfig(state.selectedYear);
        renderAll();
        updatePipelineKnownExpensesDefinition(calcMode);
        applyRoute("dashboard");
        window.location.hash = "dashboard";
        const when = formatImportedAt(state.meta.importedAt);
        setStatus(when
          ? `Reused last pipeline import (${calcMode === "budget" ? "Budget View" : "Bank View"}) from ${when}. Upload new files only when you want fresh month-end data.`
          : `Reused last pipeline import (${calcMode === "budget" ? "Budget View" : "Bank View"}). Upload new files only when you want a data refresh.`);
        return;
      }

      setStatus(`Import needs all 3 files. Missing ${missing.length} file(s).`);
      return;
    }

    const bankRows = await parseInputFile("bank-csv-input");
    const cardRows1 = await parseInputFile("card1-csv-input");
    const cardRows2 = await parseInputFile("card2-csv-input");

    const calcMode = document.getElementById("calc-mode-input").value || "cashflow";

    const builtCashflow = buildSnapshotFromRawUploads(bankRows, cardRows1, cardRows2, "cashflow");
    const builtBudget = buildSnapshotFromRawUploads(bankRows, cardRows1, cardRows2, "budget");
    const built = calcMode === "budget" ? builtBudget : builtCashflow;
    if (!built.length) {
      setStatus("Could not derive monthly rows from uploads. Check CSV formats.");
      return;
    }

    const importedAt = new Date().toISOString();
    state.rows = built;
    state.budgetRows = builtBudget;
    state.selectedYear = yearForCurrentRows();
    if (state.selectedYear) await loadBudgetConfig(state.selectedYear);
    warnForCreditCardOverrideCategories();
    // categoryActualByMonth is already set by buildSnapshotFromRawUploads - don't overwrite it
    persistModeRows(builtCashflow, builtBudget, importedAt);
    persistComputedState({ source: "pipeline-import", importedAt, calcMode });
    renderAll();
    updatePipelineKnownExpensesDefinition(calcMode);
    applyRoute("dashboard");
    window.location.hash = "dashboard";
    if (calcMode === "cashflow") {
      setStatus(`UI updated (${built.length} months): Bank View shows bank credits and bank expenses (excluding card-payment transfers) for reconciling to bank activity. Monthly Actual and annual tracking still include credit-card purchases.`);
    } else {
      setStatus(`UI updated (${built.length} months): Budget View combines bank expenses with credit-card purchases to show total spending regardless of payment timing.`);
    }
  } catch (err) {
    setStatus(`Import failed: ${err.message}`);
  }
}

function clearImports() {
  ["bank-csv-input", "card1-csv-input", "card2-csv-input"].forEach((id) => {
    const el = document.getElementById(id);
    el.value = "";
  });
  updateRunImportsState();
  setStatus("Upload inputs cleared. You can still reuse last pipeline import, or select new files for a refresh.");
}

function updateCalcModeTooltip() {
  const calc = document.getElementById("calc-mode-input");
  if (!calc) return;
  const mode = calc.value || "cashflow";
  if (mode === "budget") {
    calc.title = "Budget View: bank expenses plus credit-card purchases, excluding card-payment transfers, compared against Monthly Budget. This is the basis for Monthly Actual and annual tracking.";
  } else {
    calc.title = "Bank View: reconcile to bank activity. Known Expenses use bank debits excluding card-payment transfers. Monthly Actual and annual tracking still use the Budget basis.";
  }
}

function hasSavedPipelineImport() {
  try {
    const rawMeta = localStorage.getItem(STORAGE_META_KEY);
    const rawRows = localStorage.getItem(STORAGE_ROWS_KEY);
    if (!rawMeta || !rawRows) return false;

    const meta = JSON.parse(rawMeta);
    const rows = JSON.parse(rawRows);
    return meta && meta.source === "pipeline-import" && Array.isArray(rows) && rows.length > 0;
  } catch (_) {
    return false;
  }
}

function updateRunImportsState() {
  const runBtn = document.getElementById("run-imports");
  if (!runBtn) return;

  const required = ["bank-csv-input", "card1-csv-input", "card2-csv-input"];
  const missing = required.filter((id) => {
    const el = document.getElementById(id);
    return !(el && el.files && el.files.length > 0);
  });

  const ready = missing.length === 0;
  const canReuse = hasSavedPipelineImport();
  runBtn.disabled = !(ready || canReuse);
  if (ready) {
    runBtn.title = "Recompute dashboard results from uploaded raw files, then show the selected Results View.";
  } else if (canReuse) {
    runBtn.title = "No new files selected. This will reuse your last saved pipeline import.";
  } else {
    runBtn.title = "Select all 3 CSV files first (bank + 2 card files).";
  }
}

function bindUi() {
  state.profile = loadProfileFromStorage();
  updateBrandingFromProfile();
  applyProfileToUi();

  // Initialize default budget categories for chart rendering
  if (window.BUDGET_APP_DEFAULT_BUDGET_BY_CATEGORY) {
    state.budgetByCategory = { ...window.BUDGET_APP_DEFAULT_BUDGET_BY_CATEGORY };
  }

  // Pipeline-only workflow - no snapshot buttons

  document.getElementById("run-imports").addEventListener("click", runRawImports);
  document.getElementById("clear-imports").addEventListener("click", clearImports);

  const saveProfileBtn = document.getElementById("save-profile");
  if (saveProfileBtn) {
    saveProfileBtn.addEventListener("click", saveProfile);
  }

  const resetProfileBtn = document.getElementById("reset-profile");
  if (resetProfileBtn) {
    resetProfileBtn.addEventListener("click", resetProfile);
  }

  ["bank-csv-input", "card1-csv-input", "card2-csv-input"].forEach((id) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.addEventListener("change", () => {
      updateRunImportsState();
      const required = ["bank-csv-input", "card1-csv-input", "card2-csv-input"];
      const missingCount = required.filter((rid) => {
        const rel = document.getElementById(rid);
        return !(rel && rel.files && rel.files.length > 0);
      }).length;
      if (missingCount > 0) {
        if (hasSavedPipelineImport()) {
          setStatus(`Select ${missingCount} more file(s) for a fresh run, or click Show Results in UI to reuse last import.`);
        } else {
          setStatus(`Select ${missingCount} more file(s), then click Show Results in UI.`);
        }
      }
    });
  });

  const calcModeEl = document.getElementById("calc-mode-input");
  if (calcModeEl) {
    calcModeEl.addEventListener("change", () => {
      updateCalcModeTooltip();
      updatePipelineKnownExpensesDefinition(calcModeEl.value || "cashflow");
      if (!hasSavedPipelineImport()) return;

      const required = ["bank-csv-input", "card1-csv-input", "card2-csv-input"];
      const hasAnyFile = required.some((id) => {
        const el = document.getElementById(id);
        return !!(el && el.files && el.files.length > 0);
      });
      if (hasAnyFile) return;

      const mode = calcModeEl.value || "cashflow";
      const applied = applySavedModeRows(mode);
      if (applied) {
        const when = formatImportedAt(state.meta.importedAt);
        setStatus(when
          ? `Switched Results View to ${mode === "budget" ? "Budget View" : "Bank View"} using saved pipeline import from ${when}.`
          : `Switched Results View to ${mode === "budget" ? "Budget View" : "Bank View"} using saved pipeline import.`);
      } else {
        setStatus("Results View cache not available yet for this saved import. Run one fresh import with files to enable instant view switching.");
      }
    });
    updateCalcModeTooltip();
  }

  applyProfileDefaultsToPipelineInputs();

  updatePipelineKnownExpensesDefinition();

  updateRunImportsState();

  document.getElementById("menu-toggle").addEventListener("click", () => {
    document.getElementById("menu-links").classList.toggle("open");
  });

  document.querySelectorAll(".menu-link[data-route]").forEach((link) => {
    link.addEventListener("click", (evt) => {
      evt.preventDefault();
      const targetRoute = normalizeRoute(link.getAttribute("data-route"));
      window.location.hash = targetRoute;
      applyRoute(targetRoute);
    });
  });

  window.addEventListener("hashchange", () => {
    applyRoute(routeFromHash());
  });

  // Load vendor mapping and budget categories, then attempt to restore from localStorage
  (async () => {
    try {
      const budgetComparisonLoad = loadBudgetComparison();

      // Load vendor mapping first (needed by restoration logic)
      if (Object.keys(state.vendorMapping).length === 0) {
        console.log("[INIT] Loading vendor mapping...");
        await loadVendorMapping();
      }
      
      // Load budget categories
      if (Object.keys(state.budgetCategories).length === 0) {
        console.log("[INIT] Loading budget categories...");
        await loadBudgetCategories();
      }

      // Load Bank rules.csv (needed by transaction categorization)
      if (!state.bankRulesRows || state.bankRulesRows.length === 0) {
        console.log("[INIT] Loading Bank rules...");
        await loadBankRules();
      }

      await budgetComparisonLoad;

      // Apply initial route AFTER all configs are loaded
      applyRoute(routeFromHash());

      // Attempt to restore pipeline import from localStorage
      if (tryRestoreComputedState() && state.meta.source === "pipeline-import") {
        const calcMode = state.meta.calcMode || "cashflow";
        const calcModeEl = document.getElementById("calc-mode-input");
        if (calcModeEl) calcModeEl.value = calcMode;

        const applied = applySavedModeRows(calcMode, false);
        if (!applied) {
          state.rows = normalizeRowsForMode(state.rows, calcMode);
        }
        state.selectedYear = yearForCurrentRows();
        if (state.selectedYear) await loadBudgetConfig(state.selectedYear);
        renderAll();

        const when = formatImportedAt(state.meta.importedAt);
        setStatus(when
          ? `Restored last pipeline import (${calcMode === "budget" ? "Budget View" : "Bank View"}) from ${when}.`
          : `Restored last pipeline import (${calcMode === "budget" ? "Budget View" : "Bank View"}).`);
      } else {
        console.log("[INIT] No saved pipeline import found");
        setStatus("No data loaded. Use Import Pipeline to upload statements.");
      }
    } catch (e) {
      console.warn("[INIT] Initialization failed:", e);
      setStatus("No data loaded. Use Import Pipeline to upload statements.");
    }
  })();
}

bindUi();
