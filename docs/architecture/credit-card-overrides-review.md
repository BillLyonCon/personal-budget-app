# Architecture Review #2: Credit Card Overrides

Date: 2026-11-29

## Status

Complete.

This review evaluates an exception-based credit card override capability that supplements Chase card categorization.

No code was modified.

No files were created.

No implementation was performed.

Review #1 ([configuration-review.md](configuration-review.md)) is the architecture baseline.

---

## Executive Summary

Current card categorization uses the Chase Category field directly.

A small number of merchants are known to be categorized differently than desired for budgeting purposes.

Known examples:

- GEICO
  - Chase: Bills & Utilities
  - Desired: Automotive
- AUDIO DESIGN
  - Chase: Professional Services
  - Desired: Shopping

The recommended solution is a configuration-driven override capability that replaces the Chase category only when a matching override rule is found.

Chase categorization remains the primary classification source.

---

## Current Architecture

Current card categorization path:

```
Card CSV Row
    ↓
Sale transaction filter
    ↓
Negative amount filter
    ↓
Month parsing
    ↓
Outlier filtering
    ↓
Read Chase Category
    ↓
Add amount to category totals
```

Observed characteristics:

- Category assignment affects reporting only.
- Totals remain unchanged.
- Card categorization runs only in the Budget build.
- Card descriptions are the only merchant-identifying field available.
- Category totals are rebuilt during import.

---

## Key Findings

### Finding 1: Card categorization already works for most transactions

The existing process categorizes the overwhelming majority of card purchases using Chase data.

The problem is exception handling rather than category generation.

### Finding 2: Description is the only practical match source

The card export contains:

- Transaction Date
- Post Date
- Description
- Category
- Type
- Amount
- Memo

No merchant identifier exists.

Override matching must therefore use Description.

### Finding 3: Merchant descriptions vary

Observed examples include:

- GEICO  *AUTO
- AMAZON MKTPL*5H1Z02AV1
- Amazon.com*5H0OY83R1

Descriptions may contain:

- variable casing
- transaction suffixes
- inconsistent spacing

Matching should tolerate these differences.

### Finding 4: Subcategories are not currently consumed

Current reporting uses category totals only.

Subcategory values are not used in:

- YTD reporting
- Dashboard KPIs
- Category variance reporting

Subcategories may still provide future value as metadata.

---

## Recommended Architecture

### File

```
data/config/Credit card overrides.csv
```

### Purpose

Allow merchant-specific exceptions to Chase categorization.

Not a replacement categorization system.

### Proposed Schema

Required:

- Match Text
- Category

Optional:

- Subcategory
- Notes

### Matching Strategy

Recommended:

- Case-insensitive
- Substring matching
- First match wins

Reasons:

- Consistent with Bank Rules behavior
- Tolerates Chase suffixes
- Tolerates formatting variation
- Requires no new matching concepts

---

## Precedence Rules

### Override Match Found

Use override category.

Ignore Chase category.

### No Override Match

Use Chase category.

Behavior remains unchanged.

### Invalid Override Row

Skip row.

Continue processing.

### Missing Chase Category

Maintain current behavior unless a future design explicitly changes it.

---

## Category Governance Consideration

Review #1 identified that no authoritative category master list currently exists.

This review evaluated Budget.csv as a possible category authority.

### Recommendation

Treat Budget.csv as the authoritative list of category names.

Use advisory validation only.

Warn when:

- an override category does not exist in Budget.csv
- a Bank Rule category does not exist in Budget.csv
- a Check Override category does not exist in Budget.csv

Do not reject configuration rows.

### Subcategory Guidance

Do not enforce subcategory validation.

Evidence shows:

- category alignment is already high
- subcategory alignment is low
- subcategories are not currently consumed by reporting

Subcategories should remain optional metadata.

---

## Risks

### False Matches

Substring matching may unintentionally match unrelated descriptions.

Risk increases as match text becomes shorter.

### Duplicate Rules

Multiple matching rows create file-order dependence.

### Category Drift

Configuration files currently share category names without validation.

### Silent Failure

Current validation behavior relies primarily on console warnings.

### Merchant Description Changes

Chase may change merchant descriptions over time.

---

## Operational Workflow

Adding a new override:

1. Identify a merchant whose Chase category does not align with budgeting needs.
2. Locate the transaction description in the card export.
3. Add a new override row.
4. Re-import source files.
5. Verify category movement while confirming totals remain unchanged.

---

## Decisions

Accepted:

- Exception-based override architecture
- Separate Credit card overrides.csv
- Case-insensitive substring matching
- First-match-wins behavior
- Category-only authority from Budget.csv
- Advisory category validation
- Subcategory retained as metadata

Rejected:

- Replacing Chase categorization
- Strict category enforcement
- Subcategory enforcement
- New category master file

---

## Open Questions

- What is the exact Description value for AUDIO DESIGN transactions?
- Should overrides apply when Chase Category is blank?
- Should category validation warnings become visible in the UI?
- Should category comparisons be case-insensitive and normalized before validation?

---

## Final Recommendation

Proceed with a configuration-driven Credit Card Overrides capability using:

- Credit card overrides.csv
- Case-insensitive substring matching
- First-match-wins precedence
- Advisory validation against Budget.csv categories

Maintain Chase categories as the primary categorization source and treat overrides strictly as exception handling.
