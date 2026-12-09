<!-- @section Package interfaces @description Defines exact-version consumption, package identities, and the practical limits of declaration-only distributions. -->

# Consumer contract

The generator produces a complete `oscal-typescript` package, an `oscal-typescript-v<N>` package for each supported OSCAL major, and an `oscal-typescript-v<X.Y.Z>` package for each supported exact OSCAL release. The complete package contains every selected release; narrower packages contain the same declaration bytes for their selected coverage. All packages share the dated build snapshot version. They are distributed as GitHub tarballs and remain private with respect to npm registry publication.

Every model is selected by its exact OSCAL release and original schema model name. For example, the source asset `oscal_catalog_schema.json` becomes `v1.2.3/catalog`; `oscal_component_schema.json` becomes `v1.2.3/component`; `oscal_ssp_schema.json` becomes `v1.2.3/ssp`. The stable `Document` export describes the JSON document envelope, including its model root key. Original generated declarations remain available from that same model module.

```ts
/** Selects the OSCAL 1.2.3 catalog envelope from the complete declaration package. */
import type { Document as CatalogDocument } from 'oscal-typescript/v1.2.3/catalog'

/** Selects identical declaration bytes from the package containing OSCAL major 1. */
import type { Document as SameCatalogDocument } from 'oscal-typescript-v1/v1.2.3/catalog'

/** Selects identical bytes from the package containing only OSCAL 1.2.3. */
import type { Document as ExactCatalogDocument } from 'oscal-typescript-v1.2.3/v1.2.3/catalog'
```

There is no implicit latest version and no assumption that two releases have interchangeable types. A consumer should select a version matching its documents. A model is exported only for releases that actually publish its source schema. The package-local `manifest.json` records exact available release/model pairs and original schema digests.

<!-- @section Namespace interfaces @description Preserves model-local helper names while exposing optional exact-release and whole-package indexes. -->

## Optional indexes

Model declarations contain shared names such as `Property` and `DocumentMetadata`. Each model therefore occupies its own type namespace in the version index. The complete index adds another namespace for the exact release.

```ts
/** Uses the exact-release index without merging helper names from different models. */
import type { Catalog } from 'oscal-typescript/v1.2.3'

/** Uses the complete index with the release encoded in its namespace identifier. */
import type { v1_2_3 } from 'oscal-typescript'

/** Both aliases identify the same exact-version document envelope. */
type CatalogFromRelease = Catalog.Document
type CatalogFromBundle = v1_2_3.Catalog.Document
```

Exact model subpaths are preferred when a consumer needs only one model. Index imports can cause TypeScript to examine a larger declaration graph. These namespace interfaces use TypeScript 5 syntax; the project verifies consumers with its locked TypeScript compiler.

<!-- @section Version and validation semantics @description Distinguishes upstream model identity, library compatibility, and runtime validation authority. -->

## Version identities and validation

The package version identifies a dated generator/source snapshot using `YYYY.M.D`, with candidate suffixes such as `-rc.1`. It does not equal the OSCAL version. Package names and exact import paths identify OSCAL coverage. A new snapshot can add another exact OSCAL release without changing older source identities. Changes to declarations for an existing exact OSCAL release require a new snapshot and compatibility review; source and output identities remain inspectable. Calendar versions do not encode API compatibility: review changes and pin the desired snapshot. See [release policy](releases.md).

The declaration compiler reads NIST JSON Schema. Metaschema provenance identifies the upstream model-generation inputs; it does not make arbitrary Metaschema versions interchangeable with a selected OSCAL release.

TypeScript declarations approximate the static shape of JSON data. They do not prove that values satisfy date formats, regular expressions, every numeric constraint, or other JSON Schema rules. Validate untrusted content against the corresponding original NIST schema. These distributions contain no runtime validator and have no runtime dependencies. Use `import type` so consuming code emits no runtime import of the declaration package.

<!-- @section Distribution verification @description Explains independent package installation and the evidence it provides. -->

## Verification

`npm run test:consumer` packs the actual generated packages, verifies their exported files and upstream notices are included, and installs only those local tarballs into a temporary consumer using an integrity-locked offline `npm ci`. It compiles every exact release/model import and both namespace interfaces, rejects permissive `any` or `unknown` document roots, and checks that an unrelated JSON root cannot satisfy each document type. It also compares every declaration byte between complete, major and exact-release packages.

Declaration-only imports add no application JavaScript. Smaller major packages reduce the declarations downloaded and can reduce compiler/editor work; JavaScript tree shaking does not reduce the npm tarball a consumer downloads. The independent reproducibility check establishes equal generated files from the same locked inputs. Consumer compilation and source-coverage checks establish separate, complementary evidence.
