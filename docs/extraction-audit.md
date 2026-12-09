<!-- @section Audit @description Records the source generator's reuse boundary and the material corrections made during extraction. -->

# OSCAL Ops extraction audit

Source baseline: OSCAL Ops commit `5c76cdf`, `scripts/oscal/pipeline.mjs`, 9 December 2026.

The useful existing boundary is direct NIST JSON Schema → reference normalization on a clone →
`json-schema-to-typescript` compilation. It already supports historical release-specific models
and substantial deterministic generation. The new library keeps that boundary without acquiring
OSCAL content, Java runtimes, rendering policies, XSLT, report definitions or application state.

<!-- @section Findings @description Separates existing behavior from the new generator's acceptance requirements. -->

## Findings and corrections

| Existing behavior                                                                              | Independent-library requirement                                                                            |
| ---------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| TypeScript generation is embedded beside validators and rendering generation.                  | Pure reusable compiler with independent acquisition and package building.                                  |
| Compiler errors produce a declaration whose root is `unknown`, while generation continues.     | Fail the selected build rather than advertise incomplete types.                                            |
| All 116 recorded `typeName` values differ from the actual emitted root symbols.                | Generate a stable `Document` root and type-check consumers against actual exports.                         |
| A global anchor map can overwrite an ambiguous earlier entry.                                  | Explicit local-reference normalization and rejection of ambiguity/unsupported scope.                       |
| A cached historical source without an upstream digest is accepted using its own computed hash. | Acquire independently from NIST, record the initial verification basis and commit reviewed source digests. |
| Two generation passes share one Node process.                                                  | Compare separate processes with different caller directories, locales and timezones.                       |

The original generated manifest contains 14 releases and 116 schema entries, with no recorded
type-generation failures. That is evidence of the existing inventory, not a guarantee of its
advertised type symbols or complete semantic equivalence with every OSCAL constraint.

<!-- @section Release selection @description Records the user's stable-release scope and preserves older model availability. -->

## Release selection

The accepted scope is every stable published OSCAL release. NIST GitHub release v1.0.5 has a
stable-looking tag but is marked prerelease, so it is excluded explicitly. Milestone and release
candidate versions are excluded too. A selected stable release without schema assets must cause
an acquisition error instead of silently disappearing.

Each selected release retains its own schemas. The original eight model schemas remain available
on older releases; the mapping model appears only where NIST publishes it. No schema is upgraded
to a newer OSCAL version merely to fit a shared TypeScript interface.

<!-- @section Remaining boundaries @description Qualifies static typing and the separate task of application adoption. -->

## Boundaries

Metaschema is upstream provenance here; the generator compiles NIST's published JSON Schemas.
It does not promise an arbitrary cross-product of OSCAL and Metaschema versions. TypeScript
cannot express all runtime schema/constraint semantics, and these declarations do not replace
canonical OSCAL validation.

Registry publishing and OSCAL Ops adoption remain explicit release/integration steps. The
extraction branch documents this independent project without rewriting unrelated application
work. The public repository and generated local tarballs can be reviewed and verified before
those distribution decisions.
