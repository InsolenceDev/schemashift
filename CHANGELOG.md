# Changelog

All notable changes to **schemashift** are documented in this file.

## [Unreleased]

### Added
- Animated dark-card hero banner (`docs/hero.svg`) illustrating directional OpenAPI response-enum breaking diff analysis with `prefers-reduced-motion` support.
- Recorded interactive browser inspector walkthrough (`docs/demo.gif`) and Open Graph social preview card (`docs/social-preview.png`).
- `SECURITY.md`, `CHANGELOG.md`, and SHA-pinned GitHub Release workflow (`.github/workflows/release.yml`) producing verified release archives and `SHA256SUMS.txt`.

### Changed
- Upgraded `README.md` with status badges, hero visual, and animated inspector walkthrough while preserving all CLI, CI, coverage, and credit documentation.

## [1.0.0]

### Added
- Directional OpenAPI 3.0.x and 3.1.x compatibility engine (`src/compare.js`, `src/schema.js`, `src/parse.js`) with source-line tracking, exact large-integer comparison, and recursive local `$ref` resolution.
- CLI (`bin/schemashift.js`) supporting `text`, `json`, and `markdown` reports, stdin (`-`), and configurable `--fail-on` thresholds (`breaking`, `review`, `never`).
- Offline Web Worker browser inspector (`dist/`) with severity filters, search, source-line jumping, rollback reversal, and report export.
- Unit and CLI test suite (`npm test`), Playwright + axe-core browser verification (`npm run test:browser`), and GitHub Pages CI workflow.
