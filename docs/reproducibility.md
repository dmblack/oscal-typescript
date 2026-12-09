<!-- @section Reproducibility contract @description Defines the evidence recorded by independently repeatable source generation. -->

# Reproducibility and source trust

The repeatable build boundary is reviewed, pinned NIST input bytes plus a locked generator and
toolchain, producing declarations and complete package directories. Release discovery is a
separate online maintenance action. Rebuilding never asks the network which OSCAL versions exist.

<!-- @section Source acquisition @description Provides a repeatable public-upstream acquisition path and its verification limits. -->

## Source acquisition

The initial source pack was acquired directly from the public NIST OSCAL releases. A local
clone of the public upstream supplies immutable tag commits, original license notices and
Metaschema compiler gitlinks. Acquisition cross-checks local resolved tags against the public
remote tag inventory; the clone is not an OSCAL Ops-generated artifact.

```sh
# @description Obtain the public source repository used to verify commits and associated tooling.
git clone --filter=blob:none --no-checkout https://github.com/usnistgov/OSCAL.git /tmp/nist-oscal

# @description Acquire a new source pack in an unused directory while preserving the maintained source lock.
npm run sources:acquire -- --upstream-repository /tmp/nist-oscal --output .tmp/source-review

# @description Verify generation against that separate source pack before adopting its reviewed changes.
npm run build -- --source-root .tmp/source-review --output .tmp/review-build
```

The maintained acquisition command intentionally refuses an existing source pack. To update,
acquire into a new directory, review the source-lock diff, and adopt the reviewed lock/vendor
inputs together before releasing. Do not edit vendored schemas or generated
declarations by hand. A changed existing upstream asset needs explicit investigation and review.

The lock records the original source URL, exact source digest, full OSCAL commit and associated
Metaschema tooling commit. Verification has three explicit levels:

| Recorded basis      | What acquisition verified                                                                                                          |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `published-sha256`  | Downloaded bytes match the digest published in GitHub's NIST release asset metadata.                                               |
| `git-blob`          | No published asset digest; bytes match the schema committed at the pinned NIST source revision.                                    |
| `https-acquisition` | Neither independent digest source exists; bytes were obtained over HTTPS from the NIST release URL and locked for reviewed replay. |

Older releases, particularly 1.1.x, do not publish GitHub asset digests and no longer commit their
generated schema files. Their initial trust basis is HTTPS acquisition and lock review. A locally
computed hash establishes later byte integrity; it does not independently authenticate the initial
download. The project does not claim upstream signatures that NIST has not supplied.

<!-- @section Generation @description Explains frozen inputs, conservative normalization and complete failure behavior. -->

## Offline generation

The loader verifies every selected schema/notice digest, complete commit identities, allowed
source paths, UTF-8 decoding and release-asset identity. All selected inputs are frozen before
declaration generation. Original source bytes remain unchanged.

The upstream schema's own `$id` is recorded separately from the selected release. NIST's
v1.2.0 component schema declares a 1.1.3 ID, and v1.0.1 schemas retain earlier IDs. Those
original IDs are preserved; the pinned release URL and source digest select the version.
Do not silently rewrite a schema ID to make it resemble the containing release.

The pure compiler normalizes local fragment references on a clone and provides stable root
names. Ambiguous/dangling references, unsupported base scopes and nonlocal references fail.
HTTP and file resolvers are disabled. Definitions from distinct models/releases remain in
separate modules. No compilation error is converted into a successful `unknown` root declaration.

The locked compiler also has documented approximation limits: `oneOf` is represented as a union,
and its default bounded-array tuple expansion is capped at 20. Formats, regexes and other runtime
constraints are not enforced by ordinary TypeScript assignability. These declarations provide
schema-derived shapes rather than a proof of JSON Schema equivalence.

The complete build stages all selected distributions before renaming them into a new output
directory. Existing output is refused. The receipt records source-lock identity, actual Node
version, dependency-lock identity, maintained generator hashes and the path, byte length and
SHA-256 of every package file. It includes no timestamp, hostname or absolute checkout path.
Receipts are integrity evidence, not signatures.

<!-- @section Independent verification @description Defines fresh-process and installed-consumer tests without overstating their scope. -->

## Verification

`verify:reproducibility` builds twice in separate processes under different working directories,
timezones and locales, then compares complete relative file inventories and exact bytes, including
receipts. It uses the same installed dependency tree; CI repeats from a fresh checkout with
`npm ci` and the pinned maintained Node version. This establishes the tested repeatability
boundary rather than universal hermetic reproducibility across every runtime/platform.

The verifier also packs both generated trees and compares the actual npm tarballs byte for byte.
Archive receipts record npm and Node versions and bind their parent generation receipt. The
maintained packing command produces reviewable tarballs without publishing them to a registry.

`test:consumer` packs the actual generated packages, installs those tarballs in an isolated
consumer using an exact local dependency lock, and type-checks every release/model import.
It verifies the full, per-major and exact-release packages agree on shared declarations and checks negative
type assignments. This catches absent advertised symbols and unusable export paths; it does not
replace JSON Schema validation or establish that every runtime constraint is expressible in types.
