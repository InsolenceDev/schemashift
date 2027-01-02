# Security Policy

## Supported versions

| Version | Supported |
| --- | --- |
| `1.x` | Yes |

## Security model

- **No external fetches**: `schemashift` resolves only local `#/…` JSON pointers within each supplied OpenAPI document and never retrieves remote `$ref` URLs or external local files.
- **Bounded parsing & comparison**: Each YAML/JSON document is limited to 2 MiB of UTF-8 with strict bounds on nesting depth, reference chains, YAML aliases, comparison work, and report size. Browser comparisons execute inside an isolated local Web Worker with a 30-second timeout.
- **Report hygiene**: Reports can contain schema paths, filenames, enum values, and defaults from compared OpenAPI files; inspect reports before sharing publicly.

## Reporting a vulnerability

If you discover a security vulnerability in `schemashift` (for example, YAML/pointer traversal denial of service, XSS in the browser inspector, or Markdown injection in exported reports), please report it privately via GitHub Security Advisories on the `InsolenceDev/schemashift` repository rather than opening a public issue.

Please include:

- Affected `schemashift` version and Node.js / browser / OS environment
- Minimal reproduction steps or OpenAPI YAML/JSON test case
- Expected vs. observed behavior

We aim to acknowledge reports within 72 hours and publish a fix promptly once verified.
