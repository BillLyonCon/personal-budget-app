# Decision Memo: Annual Budgeting Model

Date: 2026-12-01

## Status

Problem identified. Decision pending; the recommendation below has not been approved.

## Background

The application is intended to track budget versus actual spending from bank and credit-card statements. Its dashboard presents Actual YTD Spend, Budget Remaining, the Annual Budget Tracking chart, Annual Guidance, and a YTD Category Budget vs Actual table.

The [README](../../README.md) and [requirements](../requirements.md) describe budget-versus-actual reporting. The [September 30 session](../../session-logs/2026-09-30-budget-v3-runtime-and-kpi-fixes.md) decided that Monthly Actual and Net Result should use Budget-mode spending for a consistent comparison. The [monthly metrics contract](../data-contracts.md) describes that basis as bank expenses plus credit-card purchases.

This memo records the completed reconciliation and its product implications. The Excel validation was reported in the session discussion; there is no `discussion/` directory or saved Excel validation report in the repository.

## Findings

1. **Actual YTD Spend was $71,136.78.** For the validated import, this was the bank-spending basis. The user independently reproduced it in Excel by summing 2026 bank debits and checks while excluding card-payment transactions, Chase credit-card autopays, and transactions of $10,000 or more. It matches the current calculation behavior.
2. **YTD Category Actuals totaled $85,534.51.** The category table uses the Budget build, which includes categorized bank expenses and categorized card purchases.
3. **The difference has two components.** Categorized card purchases totaled $18,383.02 and were included in the category table but not the bank-only KPI. Unmatched bank expenses totaled $3,985.29 and were included in the KPI but not the category table.
4. **Check Overrides were independently validated.** The completed check validation traced both overrides into category actuals; a fresh import subsequently showed the expected Health & Wellness and Home results. The override assigns a category without adding a second expense to the bank total.
5. **The annual basis depends on the active rows.** For the validated Cashflow-mode import, the annual calculation used bank expenses only. In Budget mode it can use bank expenses plus card purchases. The category table remains based on the Budget build, as noted in the [configuration review](../architecture/configuration-review.md).

## Current Model

| Dashboard output | Basis for the validated Cashflow-mode import |
|---|---|
| Actual YTD Spend | Eligible bank expenses, excluding card-payment transfers |
| Budget Remaining | Annual budget minus Actual YTD Spend |
| Annual Budget Tracking chart | Cumulative amounts from the same annual spending calculation |
| Annual Guidance | The same annual spending, variance, and remaining-budget calculation |
| YTD Category Budget vs Actual | Categorized bank expenses plus categorized card purchases from the Budget build |

Unmatched bank expenses are included in the KPI but omitted from the category table. Eligible card purchases with a blank category are included in Budget-mode spending but omitted from the category table; none were present in the validated import.

## Intended Model

The documented product purpose and September decision support a budget-spending basis for comparison with a budget: eligible bank expenses plus eligible credit-card purchases, excluding card-payment transfers so the same card spending is not counted twice. This is the established monthly Budget-mode basis.

The documentation does not explicitly settle the annual formula. Applying the same basis to annual budget comparisons is the interpretation recommended by this memo, not an already approved annual decision. Category totals need not equal total spending when some transactions are uncategorized.

## Impact Analysis

| Reconciliation for the validated import | Amount |
|---|---:|
| Bank-only Actual YTD Spend | $71,136.78 |
| Add categorized card purchases | $18,383.02 |
| Budget-basis observed spending | $89,519.80 |
| Less unmatched bank expenses absent from the category table | $3,985.29 |
| YTD Category Actuals | $85,534.51 |

The category table exceeds the KPI by **$14,397.73**, not $18,383.02, because the unmatched bank expenses offset part of the card-purchase difference.

Relative to the budget-spending basis, the validated Actual YTD Spend is **$18,383.02 lower**. Budget Remaining is correspondingly **$18,383.02 higher**. The annual chart's cumulative actual line and Annual Guidance use the same lower spending basis, so their budget comparison and guidance can portray more remaining headroom than the budget-spending basis indicates.

## Options Considered

### Option A: Retain the bank-only annual basis

- **Advantage:** Preserves the validated current Cashflow-mode result and its bank-statement reconciliation.
- **Disadvantages:** Omits both card purchases and card-payment transfers from annual spending. It does not match the Budget-mode category table or the monthly budget-comparison basis, and can overstate budget headroom.

### Option B: Use the budget-spending basis

Use eligible bank expenses plus eligible card purchases, excluding card-payment transfers.

- **Advantages:** Aligns annual comparisons with the documented monthly budgeting decision and includes card purchases in spending without counting transfers twice.
- **Disadvantages:** The annual result would no longer match the bank-only Excel reconciliation. Category totals can still be lower than total spending when transactions are uncategorized, so that distinction remains important.

## Recommendation

Recommend **Option B** for annual budget-versus-actual reporting. It best aligns with the README's bank-and-card expense tracking, the requirements for budget variance, the September monthly budgeting decision, and the spending basis used for categorized card purchases in the YTD category table.

A bank-only figure can remain meaningful as a separately identified view, but it should not be mistaken for total budget spending. This is a product recommendation; no implementation decision is recorded here.

## Open Questions

- Should the product owner approve the budget-spending basis for all annual budget comparisons, regardless of the selected mode?
- How should uncategorized bank expenses and blank-category card purchases be represented so category totals can be understood alongside total spending?
- How should a bank-only view be labeled and distinguished from budget spending?
- Are the existing exclusion rules, including the $10,000 outlier threshold, the desired policy for annual budget reporting?

## Final Conclusion

The KPI is behaving as implemented and independently validated; the mismatch is not evidence that the bank-only calculation was arithmetically wrong. However, using that calculation for annual budget reporting while category reporting includes card purchases is a **budgeting-model design defect** relative to the application's budget-versus-actual purpose.

The available records do not establish whether the annual behavior was an intentional product choice or identify it as legacy behavior. A decision on the recommended annual spending basis remains pending.
