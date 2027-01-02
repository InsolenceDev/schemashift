<p align="center">
  <img src="docs/hero.svg" alt="schemashift — Check OpenAPI 3.0 and 3.1 request and response compatibility in a browser or CI" width="100%" />
</p>

<p align="center">
  <a href="https://github.com/InsolenceDev/schemashift/actions/workflows/pages.yml">
    <img src="https://github.com/InsolenceDev/schemashift/actions/workflows/pages.yml/badge.svg" alt="CI status" />
  </a>
  <a href="https://insolencedev.github.io/schemashift/">
    <img src="https://img.shields.io/badge/live%20demo-openapi%20checker-2563eb?style=flat-square" alt="Live OpenAPI Checker" />
  </a>
  <a href="https://github.com/InsolenceDev/schemashift/releases/tag/v1.0.0">
    <img src="https://img.shields.io/badge/release-v1.0.0-38bdf8?style=flat-square" alt="Release v1.0.0" />
  </a>
  <a href="LICENSE">
    <img src="https://img.shields.io/badge/license-MIT-34d399?style=flat-square" alt="MIT License" />
  </a>
</p>

Find out which existing clients an OpenAPI change could break. Compare two YAML or JSON files, jump to the source lines behind each change, and use the same rules to block a release in CI.

[Open the checker](https://insolencedev.github.io/schemashift/) · [Desktop preview](docs/preview.png) · [Mobile preview](docs/mobile.png) · [Try the sample files](examples/) · [Changelog](CHANGELOG.md) · [Security](SECURITY.md) · [View test runs](https://github.com/InsolenceDev/schemashift/actions/workflows/pages.yml)

<p align="center">
  <a href="https://insolencedev.github.io/schemashift/">
    <img src="docs/demo.gif" alt="Recorded Schemashift browser inspector showing breaking OpenAPI changes, jumping directly to proposed.yaml line 64, filtering severities, and reversing comparison direction for rollback checks." width="900" />
  </a>
</p>

## Try it locally

With Node.js 24 or newer, the CLI needs one runtime dependency and no build step.

```sh
git clone https://github.com/InsolenceDev/schemashift.git
cd schemashift
npm ci --ignore-scripts --omit=dev
npm run demo
```

The [baseline](examples/base.yaml) and [proposal](examples/proposed.yaml) produce **4 breaking changes, 1 item to review and 3 compatible changes**. The demo prints every finding without failing the command. Run this check to see how a blocked build behaves.

```sh
node bin/schemashift.js examples/base.yaml examples/proposed.yaml --format markdown
```

The command exits with `1`. The first change is easy to miss in a text diff. The server may now send `"refunded"` to a client that knows only `"queued"`, `"paid"` and `"shipped"`. The new enum appears on line 64 of the proposed spec under a shared component. The report identifies the affected operation, `GET /orders/{id}`, as well as the component.

| Change | Effect on an existing client | Result |
| --- | --- | --- |
| Add a value to a response enum | The reader may reject a new value | Breaking |
| Add a value to a request enum | Previously accepted inputs still work | Compatible |
| Add an optional integer field to an open request object | Clients could already send a string under this name | Breaking |
| Remove the type constraint on an optional response field in an open object | An existing reader can receive a value of a different type | Breaking |
| Make the request currency mandatory | Old clients may omit the field | Breaking |
| Rename an operation ID | Generated method names may change | Review |

## Compare your own files

In the [browser](https://insolencedev.github.io/schemashift/), choose **Edit specs** and open or paste the two files. Filter by severity, search for a route or field, and choose a filename under **Before** or **After** to select the corresponding source line. Reverse the comparison to check the rollback direction. Export always includes the entire report, even with a filter active.

The static app runs comparisons in a local worker. It loads its own assets, does not upload contracts and does not save a comparison history. Reports can include filenames, paths, schema values and defaults. Inspect them before sharing.

```sh
node bin/schemashift.js old.yaml new.json --format json > changes.json
node bin/schemashift.js old.yaml new.json --fail-on review
```

| Option | Behavior |
| --- | --- |
| `--format text` | Human-readable output, the default |
| `--format json` | Structured `baseline`, `candidate`, `counts` and `findings` |
| `--format markdown` | A report suitable for a pull request or build summary |
| `--fail-on breaking` | Exit 1 for breaking changes, the default |
| `--fail-on review` | Exit 1 for breaking changes or manual reviews |
| `--fail-on never` | Report changes without failing on findings |
| `-` | Read either file from standard input |
| `--help`, `-h` | Show usage when passed alone |

A passing check exits with `0`. Invalid arguments, repeated options, help combined with other arguments, input errors and exceeded limits exit with `2`, even with `--fail-on never`. Diagnostics go to standard error. Each JSON finding includes a severity, rule, title, operation, scope, explanation and both source locations. Lines start at 1. A missing node points to its nearest recorded parent and has `missing: true`.

## Use in CI

Run the checker from a separate checkout pinned to a reviewed Schemashift commit. For example, place that checkout at `tools/schemashift` and install its locked dependencies. The following Bash step compares the committed baseline with the working tree. Fetch the base commit first and set `BASE_SHA` to its full Git SHA.

```bash
set -euo pipefail
npm ci --prefix tools/schemashift --omit=dev --ignore-scripts
git show "${BASE_SHA}:openapi.yaml" |
  node tools/schemashift/bin/schemashift.js - openapi.yaml \
    --format markdown --fail-on breaking > api-changes.md
```

Collect `api-changes.md` even if the step fails so reviewers can inspect the findings. For a first rollout, use `--fail-on never` until the team has reviewed the rules.

## Coverage and limits

- Compares OpenAPI 3.0.x and 3.1.x documents containing a `paths` object. Matches operations by method and literal path. A renamed path parameter can appear as a removed and an added route.
- Checks inherited and operation-level parameters, body presence, media types, response statuses and headers, required fields, array items, enum and constant values, nullable types, simple limits and additional properties. Direct constraints are checked independently. Interacting constraints can produce conservative findings.
- Integer literals retain all digits, including in JSON reports. For example, a change from `9007199254740992` to `9007199254740993` in a response enum fails the default check. Read the report with a parser that preserves large integers. Browsers need `JSON.rawJSON` to report these values. Decimal and exponent notation use JavaScript floating-point precision. For magnitudes above `9007199254740991`, use plain integer literals or the checker will reject the document.
- Follows local `#/…` pointers, including recursive model properties. Bundle external references and expand YAML aliases or merges first. The checker never retrieves referenced URLs or files.
- Flags complex composition such as `oneOf` and `allOf`, reference siblings, callbacks and webhooks for human review, even when present on both sides. It does not compute the full JSON Schema value space, model every serializer, expand callbacks or prove behavioral compatibility.
- Check input validity separately. Only traversed contracts are inspected. Unused components and the internals of wholly added or removed endpoints can go unchecked. Summary and description edits do not count as compatibility findings.
- Each document is limited to 2 MiB of UTF-8. Nesting, reference chains, comparison work and report size have separate bounds. The browser also stops a comparison after 30 seconds.

## Develop

```sh
npm ci --ignore-scripts
npm test
npm run build
npm run test:browser
npm run dev
```

The development command builds once and serves the app at [127.0.0.1:4206](http://127.0.0.1:4206). Rebuild after edits. Browser tests use locally installed Chrome through Playwright. Set `BROWSER_CHANNEL=msedge` to use Edge. Run `npm run test:browser -- --preview` after building to update both [desktop](docs/preview.png) and [mobile](docs/mobile.png) screenshots.

## Open source

Schemashift is an independent [MIT-licensed](LICENSE) project. [Eemeli Aro’s YAML parser](https://github.com/eemeli/yaml) provides syntax trees and source ranges. Schemashift adds the pointer index, directional comparisons, report formats, CI exit policy and browser inspector. The parser is used as an upstream dependency.

[Lucide](https://github.com/lucide-icons/lucide) supplies the interface icons. [Manrope](https://github.com/googlefonts/manrope) and [IBM Plex Mono](https://github.com/IBM/plex) are self-hosted via [Fontsource](https://fontsource.org/). The build includes [license notices](https://insolencedev.github.io/schemashift/credits.txt) with the static site.
