# Antipaywall License Checker

Find out when an npm dependency changes its license. Check the declaration in `package.json` against the files you installed. Run the same check in CI.

```text
@gracefullight/json-adapter  3.8.0 → 3.9.0
  Declaration changed from Apache-2.0 to SEE LICENSE IN LICENSE.
  File identification changed from Apache-2.0 to LicenseRef-MITNC-1.0.
  License file contents changed.
```

That release added a restriction on Anthropic. The original `license-checker` accepted it under `--onlyAllow MIT`. This fork rejects it. [Reproduce the comparison](#reproduce-the-comparison).

## Try the preview

This is the source preview of `@antipaywall/license-checker`. Use Node 22.9+ or Node 20.17+ on the 20.x line. No npm release is required.

In a checkout of this revision, install the checker separately from the project you want to scan.

```sh
npm ci --ignore-scripts
checker="$PWD/bin/license-checker"

# Switch to a project with dependencies already installed
cd /path/to/project
"$checker" --review
"$checker" --review --json --out licenses.json
```

A review writes the report even when it finds problems. Open it in the [Antipaywall report viewer](https://www.antipaywall.org/tools/license-check#review) or read it locally. The viewer and [Open Source Ready](https://github.com/antipaywall/open-source-ready) integrations are companion previews. Keep reports private if the package names are sensitive.

| Exit | Meaning |
| --- | --- |
| 0 | Inventory completed or no findings for the requested checks |
| 1 | A policy failed, a package needs review or license evidence changed |
| 2 | Invalid input, incomplete installation or scan error. Discard any stale output. |

### Compare an upgrade

```sh
# Before updating, save a baseline from a trusted installation
"$checker" --production --excludePrivatePackages --snapshot baseline.json

# After installing your update, use the same filters
"$checker" --production --excludePrivatePackages --compare baseline.json
"$checker" --production --excludePrivatePackages --compare baseline.json --json --out changes.json
```

Review each finding before replacing the baseline. In CI, protect the baseline from unreviewed changes. A one-off review has no previous release to compare with.

A version bump alone is quiet. A changed declaration or file triggers review even at the same version. If an updated checker identifies the same bytes differently and the declaration is unchanged, it reports any current issues without claiming the license changed. A changed copyright year can trigger a review. The comparison groups by name, checks retained versions first and reports uncertainty when several earlier versions could have been replaced. Added packages get the normal review. Additions and removals alone do not count as license changes.

### Bring your existing policy

```sh
"$checker" --onlyAllow 'MIT;ISC;Apache-2.0' --production --excludePrivatePackages
"$checker" --review --onlyAllow 'MIT;ISC' --json --out policy.json
```

The CLI retains the `license-checker` command and adds `antipaywall-license-checker` for use alongside the original. Use the full path or the second name while testing both versions.

| Label | Result for `--onlyAllow MIT` |
| --- | --- |
| `MIT` | Pass if no conflicting evidence |
| `MIT*` | Fail. The star marks an inference. |
| `MIT-0` | Fail. Different SPDX identifier. |
| `LicenseRef-MITNC-1.0` | Fail. Custom license. |
| `MIT OR Apache-2.0` | Fail. Allow the complete expression to accept it. |
| `MIT` with a conflicting license file | Fail. Inspect the release. |

- Matching is case-sensitive. Use semicolons between complete labels. For old manifest arrays, every entry must be allowed. The checker does not select a branch of an SPDX expression for you.
- `--failOn 'GPL-3.0-only;AGPL-3.0-only'` blocks exact labels. Choose one policy. Both policies also check for contradictory or unreadable evidence.
- `--legacy --onlyAllow MIT` simulates the older substring decision and skips the file cross-check. Use it to explain differences during migration. It cannot be combined with a review, snapshot or comparison.
- `--json` by itself keeps the inventory keyed by `name@version`, including local paths. A package can have a new `licenseIssues` field. Add `--review` for a portable report and a nonzero exit on findings.

## GitHub Actions

Replace `<commit-sha>` with the full commit you reviewed. In an existing job with the repository checked out and Node set up, install the project, then run the action.

```yaml
- run: npm ci --ignore-scripts
- uses: antipaywall/license-checker@<commit-sha>
  id: licenses
  with:
    production: 'true'
    only-allow: 'MIT;ISC;Apache-2.0'
    # baseline: baseline.json
```

The action runs on a Bash runner with Node and npm. It installs its own locked tools in a temporary directory with lifecycle scripts disabled. It needs read access to the checkout and npm registry access for those tools. It never installs the target project. Use read-only repository permissions.

`working-directory` defaults to the checkout root. `baseline` is relative to that directory. `production` defaults to false and `exclude-private` to true. Omit `only-allow` to review without an allowlist. Outputs are `report` (absolute JSON path), `findings` (flagged packages) and `changes` (changed records). A failing review still writes its report and job summary. Use `if: always()` on any later step that reads the report.

## Coverage and limits

The scanner reads local files. It never imports a scanned package or runs installation scripts. Use an installed npm tree, including any workspace links inside the project. Yarn Plug'n'Play, lockfile-only scans and links outside the selected root are unsupported. Missing required dependencies stop a strict scan. Optional packages absent on this platform are outside the result.

- The default inventory includes the named, versioned root and installed packages, including extraneous ones. `--production` and `--development` follow the respective root dependencies and their runtime dependencies. `--direct` stops after one level.
- `--packages 'a@1.0.0;b@2.0.0'`, `--excludePackages`, `--excludePrivatePackages` and `--exclude 'MIT,ISC'` filter **before** policy checks. A filtered report only covers those packages. `--unknown` relabels guesses as `UNKNOWN`. `--onlyunknown` limits inventory to missing or guessed labels.
- The scanner looks for root LICENSE, LICENCE and COPYING files and simple `SEE LICENSE IN` pointers. It inspects at most 16 candidates of at most 1 MiB each. A declaration alone can pass a policy when no file is present. Check for missing files with `licenseHash === null`.
- For license text, the checker compares complete grants with [known texts and variants](lib/grants.js). It accepts common heading and attribution formats. For repeated MIT notices it checks every grant, up to 32 per file. A mixed license bundle, extra condition or unfamiliar wording can require review. A finding alone does not establish a violation.
- For packages that declare `UFL-1.0`, a matching Ubuntu font license file gives the policy label `Ubuntu-font-1.0`. The raw declaration stays in the report. The checker keeps `MIT-0` separate from `MIT`, including a published no-attribution variant accepted only with an explicit `MIT-0` declaration.
- A file containing a single SPDX identifier can identify a license without its full text. The checker cannot confirm what rights the author owns or establish legal compatibility.
- The report has `schemaVersion: 1`, `packages` and `changes`. Each package includes name, version, label (`license`), declaration (`declared`), file result (`detected`), `issues` and `licenseHash`. For one file the hash is SHA-256 of its original bytes. For multiple files it hashes the JSON array of sorted filename and SHA-256 pairs. No local paths or full license bodies are included.
- For a readiness check, set `OSR_LICENSE_REPORT` to the absolute report path before running Open Source Ready. Its checklist also verifies coverage against npm lockfile versions 2 and 3. Use an unfiltered report for that check.

Use `--help` for all options. Inventory output includes `--summary`, `--csv`, `--markdown`, `--relativeLicensePath` and `--files DIR`. For custom columns see [customFormatExample.json](customFormatExample.json).

## Node API

```js
const checker = require('@antipaywall/license-checker');
const { modules, report, failed } = checker.scan({
  start: process.cwd(), review: true, onlyAllow: 'MIT;ISC'
});
if (failed) console.error(report.changes, report.packages.filter(p => p.issues.length));
```

`scan` is synchronous and throws on input or filesystem errors. `init(options, callback)` retains the original callback shape `(error, modules)`. On a policy failure it returns `error.code === 'ELICENSE'` with the inventory. The embedding process controls its own exit status.

## Reproduce the comparison

```sh
npm ci --ignore-scripts
npm test
npm run test:package
node scripts/check-releases.js
```

The optional last command fetches [52 pinned npm archives](scripts/releases.json), verifies each SHA-512 integrity value and reads only the manifest and root LICENSE from each release. It runs no downloaded code. The legacy column uses this fork's compatibility mode. See the [original investigation](https://www.antipaywall.org/research/license-changes) for the separate published scanner tests and sample selection.

| MIT-only check | Before the update | After adopting MITNC |
| --- | ---: | ---: |
| Legacy simulation | 25/26 passed | 26/26 passed |
| Strict default | 25/26 passed | 0/26 passed |

The comparison identified a change in all 26 pairs. This sample covers one license transition and cannot estimate error rates across npm.

## Credits

Forked from [Dav Glass and contributors](https://github.com/davglass/license-checker). Original [BSD license](LICENSE) and contribution history retained. [tom-mi reported the partial match](https://github.com/RSeidelsohn/license-checker-rseidelsohn/issues/129) and [Alexey Fateev proposed preferring local license references over guesses](https://github.com/RSeidelsohn/license-checker-rseidelsohn/pull/172) in the RSeidelsohn fork.
