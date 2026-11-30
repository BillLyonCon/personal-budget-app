# Architecture Review #4: PWA Impact Assessment

Date: 2026-11-30

## Status

Complete.

This review explores how the current architecture would behave if the application were expected to function as an installable Progressive Web App.

Architecture review only.

No code was modified.

No implementation was performed.

References:

- [configuration-review.md](configuration-review.md) (Architecture Review #1, baseline)
- [credit-card-overrides-review.md](credit-card-overrides-review.md) (Architecture Review #2)
- [scriptjs-module-decomposition-review.md](scriptjs-module-decomposition-review.md) (Architecture Review #3)

---

## Executive Summary

- The architecture is largely local-first: all application logic runs in the browser, with no backend and no external script dependencies.
- Application logic is not the primary obstacle to a PWA.
- Configuration ownership and delivery are the primary architectural challenge. Configuration is developer-managed CSV files that sit outside `app/` and are fetched at startup and at import time.
- Overall recommendation: the app logic and rendering would largely keep working as they are. What would break is the surrounding model of config delivery, hosting layout and failure handling.

---

## Current State

- **Application loading:** `app/index.html` loads `style.css`, `default-data.js` and `script.js` as plain scripts. The only external resource is Google Fonts, and `style.css` provides system-font fallbacks. The local server (`serve.js`) listens only on `127.0.0.1:8000`, sends no cache headers and serves the whole repository root.
- **Configuration loading:** config CSVs are fetched with relative `../data/...` URLs using `cache: "no-store"`. `Budget.csv`, Bank rules and two unused processed CSVs are loaded sequentially at startup. `Check overrides.csv` is loaded at import time.
- **Import workflow:** three CSV files are chosen with file inputs and read with `File.text()`. Raw files are not retained.
- **Persistence:** results are stored in `localStorage` under `.v1` keys and restored on reload. Writes ignore failures. There is no migration code.
- **Offline assumptions:** none are coded. There is no `navigator.onLine` use, no online/offline handling and no caching layer.

---

## Key Findings

### Finding 1: Application logic is already largely local-first

Business logic, categorization and rendering all run in the browser. Charts are built as SVG strings, no external JS libraries are used, and paths are relative with no hard-coded origins in `script.js`. File import and restore from `localStorage` already work without a network.

### Finding 2: Configuration delivery is the primary architectural challenge

- Config is developer-edited files, fetched with `no-store` so edits take effect at the next load or import.
- The app has no in-app way to edit config, and a PWA has no way to write those files.
- Loaders fail soft, so missing, stale and absent config cannot be distinguished (Review #1).
- Categorization depends on `Check overrides.csv` being fetched at the moment of import.

### Finding 3: PWA readiness varies by area

Installability and offline operation are not ready. Local storage, browser dependencies and file import are mostly ready. See the Readiness Summary.

### Finding 4: Hosting layout creates risk

The app depends on `../data/` and `../docs/` resolving relative to `app/`. `serve.js` serves the repository root, which includes `data/raw/` with real bank and card CSVs tracked in git. Hosting the root would publish those files; hosting only `app/` would break every config fetch.

### Finding 5: Persistence already provides a useful foundation

Saved results already survive reload on the same origin, and restore needs no network. Gaps remain: silent write failures, no versioning or migration, and storage tied to one origin.

---

## Readiness Summary

| Area | Assessment | Summary rationale |
|---|---|---|
| Installability | **Not Ready** | No manifest, service worker or icons in `app/`. A viewport meta tag is present. |
| Offline operation | **Not Ready** | No caching layer. The shell and config are fetched from the server every time; a cached shell with missing config would fail silently. |
| Local storage | **Mostly Ready** | Persistence across reload works. Failures are silent and there is no versioning, persistence request or migration. |
| Browser dependencies | **Mostly Ready** | Standard APIs only (`fetch` with an XHR fallback, `File.text()`, `localStorage`, SVG). Google Fonts is the sole external request. |
| File import workflow | **Mostly Ready** | Standard file inputs and `File.text()` work offline. Raw files are not retained, and phone file-picker behavior is browser-dependent and untested. |

---

## Impact Areas

- **Startup and bootstrap:** the first route is applied only after four sequential config fetches, two of which have no effect on output.
- **Configuration loading:** config files are developer-edited, outside `app/`, and fetched at two different points (startup and import).
- **CSV imports:** local file selection is unaffected; categorization config is fetched, not local.
- **Persistence:** categories and totals are baked at import time with the config of that moment, so later config changes do not affect saved data until re-import.
- **Rendering:** no change beyond data availability. Rendering is client-side with no external dependencies.
- **Hosting layout:** config sits outside `app/`, next to the raw financial data.

---

## Risk Summary

| Risk | Summary |
|---|---|
| Offline | No cached shell. Offline means a failed load, or silently empty budget and uncategorized transactions if only config is missing. |
| Configuration loading | Soft-fail loaders hide missing or stale config. Import-time config reads make categorization depend on availability at that moment. |
| Browser storage | `localStorage` is origin-scoped, writes fail silently, and data is stored unencrypted in the browser profile. |
| Persistence and versioning | No schema version or migration. Restore validates only that rows are an array. |
| Hosting and privacy | Hosting the repo root would expose `data/raw/`; hosting only `app/` would break config fetches. |

---

## Surprises

### Already Favorable

- All business logic runs in the browser, with no backend and no external JS libraries.
- Paths are relative, with no hard-coded origins in `script.js`.
- Fonts have system fallbacks.
- `File.text()` import and restore from `localStorage` already work without a network.
- A viewport meta tag and a responsive breakpoint are present.

### Unexpectedly Difficult

- Config is files edited on disk and fetched at runtime, with no in-app edit path.
- `serve.js` listens on `127.0.0.1` only, so "mobile browser" support today means a browser on the same machine.
- The config files sit outside `app/`, next to tracked raw financial data.
- Soft-fail loaders hide offline or stale config.
- Two of the four startup fetches are unused.
- Results are baked at import, and nothing is versioned.

---

## Architectural Decisions

Accepted:

- PWA readiness is not primarily limited by business logic.
- Configuration ownership and delivery are the primary concerns.
- The file import workflow is already relatively compatible with offline usage.

Rejected:

- The assumption that a PWA transition is primarily a UI problem.
- The assumption that application logic must be redesigned first.

---

## Open Questions

These are unresolved concerns carried forward from the review.

- How would config files reach the app, and who would edit them, given that today's workflow assumes local file access and a `no-store` fetch?
- How would hosting reconcile the config location (outside `app/`) with the presence of raw financial data in the served root?
- How should missing, stale and absent config be distinguished, given that all loaders currently fail silently?
- How should saved results relate to later config or code changes, given that categories are baked at import and nothing is versioned?
- How do file pickers behave on phones? This was untested.

---

## Final Recommendation

**Would continue to work:**
- Dashboard, KPI, YTD and chart rendering from data already in `localStorage`.
- CSV import through the file picker, including with no internet.
- Persistence across reloads on the same origin.
- Fonts, which fall back to system fonts.
- Relative-path portability to another host.

**Would require architectural changes:**
- Config delivery and ownership.
- Hosting layout, including exposure of raw financial data.
- Failure semantics for missing, stale and absent config.
- The lifecycle of persisted data relative to later config or code changes.

**Would require implementation work only:**
- Install metadata (manifest and icons).
- A service worker for the app shell.
- HTTPS hosting beyond localhost.
- An optional persistence request.
- The Google Fonts dependency, which already degrades gracefully.

**Overall conclusion:** the application logic and rendering would largely keep working. What would break is the surrounding model: configuration as developer-edited files fetched at runtime, and hosting from a repository layout that mixes the app, its config and private data.
