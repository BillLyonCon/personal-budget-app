# Future Enhancements

## Budget Versioning

Status: Implemented

Motivation:
Budgets differ by year.

Examples:
- Car loan ends
- Amazon budget changes
- Insurance changes

Desired behavior:
Historical years use historical budgets.

Implementation:
- Tracking year 2026 loads `Budget_2026.csv`; tracking year 2027 loads `Budget_2027.csv`.
- Missing or invalid yearly budgets are shown as unavailable; the app does not fall back to another year's file or `Budget.csv`.
- The legacy `Budget.csv` remains in the repository.

## Income Model Review

Status: Future Enhancement

Motivation:

2027 income sources will differ substantially from 2026.

Current income:

- Social Security
- Microsoft income

Future income:

- Social Security
- RMD withdrawals
- Annuity payments

Questions:

- What qualifies as income?
- Should transfers be excluded?
- Should RMDs and annuities be reported separately?

Desired behavior:

Income reporting should remain meaningful after retirement income replaces salary income.
