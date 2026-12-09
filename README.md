<!-- @section Mission @description Defines the independent generator and exact-version declaration distributions. -->

# oscal-typescript

TypeScript declarations generated directly from pinned NIST OSCAL JSON Schemas, with reproducible
builds and explicit source provenance. Project code is MIT licensed.

This repository separates four useful interfaces:

| Interface         | Contents                                                      |
| ----------------- | ------------------------------------------------------------- |
| Generator library | Verified NIST JSON Schema → TypeScript declaration text.      |
| Full bundle       | Every supported exact OSCAL release and its available models. |
| Per-major bundle  | Every supported exact release within one OSCAL major.         |
| Exact release     | Only the models published for one exact OSCAL release.        |

The current source pack covers **14 stable published releases, v1.0.0–v1.2.3, with 116 schemas**.
NIST marks v1.0.5 as a prerelease, so it is excluded alongside release candidates and milestones.
The exact selection and exclusions are recorded in [sources.lock.json](sources.lock.json).
Older releases retain their own schemas and model availability. The mapping model is available
from v1.2.0; it is not invented for older releases.

Package names below describe the generated local distributions; they do not claim npm name
ownership or registry availability. Registry publication has not occurred. `private: true`
prevents accidental publishing while the initial API is reviewed.

<!-- @section Consumer interface @description Shows exact release/model selection and independent major-targeted packaging. -->

## Consumer interface

After building and installing the chosen package tarball:

```ts
/** @description Select an exact source release and model from the complete bundle. */
import type { Document as CatalogDocument } from 'oscal-typescript/v1.0.0/catalog'

/** @description Select another exact release from the OSCAL-major-1 distribution. */
import type { Document as AssessmentPlanDocument } from 'oscal-typescript-v1/v1.2.3/assessment-plan'

/** @description Use the separate package containing only OSCAL 1.2.3. */
import type { Document as ExactCatalogDocument } from 'oscal-typescript-v1.2.3/v1.2.3/catalog'
```

Every interface preserves the full OSCAL version in the import path. Package versions identify
a dated build snapshot, such as `2026.12.9-rc.1`; they are independent of the OSCAL versions inside.
Future OSCAL 2.x gets a separate major-targeted package while remaining available in the full
bundle. There is no implicit `latest` model alias or combined type claiming different releases
are interchangeable.

Declarations have no runtime dependencies. Type-only imports emit no JavaScript. Per-major
packages reduce download size and the declaration set available to editors; they do not change
the OSCAL semantics. See the [consumer contract](docs/consumer-contract.md).

<!-- @section Development @description Provides executable locked installation, build and verification commands. -->

## Build and verify

Use the Node version in [.node-version](.node-version), then:

```sh
# @description Install locked dependencies and check the generator and upstream input contracts.
npm ci --ignore-scripts
npm test

# @description Build complete, per-major and separately downloadable exact-release distributions.
npm run build

# @description Pack, install and compile consumers against every generated model export.
npm run test:consumer

# @description Produce independently installable local tarballs and their byte-identity receipt.
npm run pack:distributions

# @description Compare two complete builds from separate processes with different caller directories, locales and timezones.
npm run verify:reproducibility
```

`dist/all` contains the complete `oscal-typescript` package. `dist/oscal-1` contains
`oscal-typescript-v1`. `dist/oscal-1.2.3` contains only OSCAL 1.2.3 as
`oscal-typescript-v1.2.3`. `dist/archives` contains installable tarballs and their npm/toolchain receipt.
Each package contains declarations, exact exports, source provenance and the
matching upstream notices. `dist/receipt.json` binds the inputs, implementation/toolchain and
every packaged file by digest. Generation is offline after dependency installation.

Builds refuse to overwrite existing output. Use `npm run build -- --output .tmp/another-build`
for a separate generation. The consumer verifier accepts the same `--output` directory.

<!-- @section Releases @description Distinguishes dated rollups from separately tagged exact-version downloads. -->

## Releases and downloads

The candidate snapshot is **2026.12.9-rc.1**, reviewed against NIST's published stable inventory
on 9 December 2026. The [dated rollup](https://github.com/dmblack/oscal-typescript/releases/tag/rollup/2026.12.9-rc.1)
contains the full and per-major tarballs. Each supported OSCAL version also has its own release,
such as [OSCAL 1.2.3](https://github.com/dmblack/oscal-typescript/releases/tag/oscal/v1.2.3/2026.12.9-rc.1).
The candidate label applies to these TypeScript packages; their selected upstream OSCAL releases are stable.

Download the desired `.tgz` and install it locally:

```sh
# @description Install the complete dated snapshot from its downloaded GitHub release asset.
npm install ./oscal-typescript-2026.12.9-rc.1.tgz

# @description Alternatively install only the OSCAL 1.2.3 declaration package.
npm install ./oscal-typescript-v1.2.3-2026.12.9-rc.1.tgz
```

GitHub downloads do not imply npm registry availability. See the [release policy](docs/releases.md)
for tag identities, compatibility limits and reproducible release preparation.

<!-- @section Generator interface @description Documents the reusable source-to-declaration API without a workspace or publishing dependency. -->

## Generator library

```js
/** @description Compile original source text only after checking its expected SHA-256 identity. */
import { generateDeclaration } from 'oscal-typescript-generator'

/** @description Receive declaration text and source/output identities; compiler failures reject the call. */
const result = await generateDeclaration({
  schemaText,
  expectedSha256,
  sourceUrl,
  name: 'Document',
})
```

The core performs no filesystem or network access. Source acquisition and distribution building
are separate commands. Normalization affects a cloned compiler input; original schemas remain
unchanged. Every generated model exposes a verified `Document` root type. Compiler failures
reject generation instead of publishing an `unknown` fallback.

<!-- @section Provenance and limits @description Separates OSCAL model versions, upstream Metaschema tooling and TypeScript shape limits. -->

## Provenance and limits

OSCAL is the version-selection axis. The TypeScript compiler consumes published NIST **JSON
Schema**, not arbitrary Metaschema versions. Each release also records the exact associated
upstream Metaschema compiler repository/commit. Rebuilding JSON Schema from raw Metaschema
would be a separate explicitly pinned compilation route.

TypeScript describes data shapes; it does not enforce every OSCAL rule. Regexes, UUID/date
formats, numeric bounds, uniqueness and many Metaschema constraints still require runtime
validation against the selected source definitions. The generator currently supports the Draft
7 schema dialect used by the locked releases and documented local-reference normalizations.

See [reproducibility and source trust](docs/reproducibility.md) and the
[extraction audit](docs/extraction-audit.md). Deterministic declarations do not prove a perfect
translation of every JSON Schema constraint into TypeScript.

<!-- @section Licensing @description Identifies project and upstream licensing without replacing original NIST notices. -->

## License

[MIT](LICENSE) for project code. Vendored NIST sources and retained source documentation carry
their original release-specific notices. Those notices ship in both distributions; see [NOTICE](NOTICE).
