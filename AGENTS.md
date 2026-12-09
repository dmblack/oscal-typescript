<!-- @section Contributor contract @description Records the accepted independent generator scope and reproducibility requirements. -->
# Contributor instructions

- Generate TypeScript directly from pinned NIST OSCAL JSON Schema inputs. Do not consume OSCAL Ops-generated types or manifests as authoritative source.
- Cover every stable published OSCAL release; explicitly record excluded draft/prerelease releases. Keep every exact version addressable within the full and per-OSCAL-major distributions.
- Preserve original NIST bytes. Normalize only a cloned compiler input, with documented semantics and explicit diagnostics for unsupported references.
- Fail on generation errors. Never substitute an unknown root type to make a release appear successful.
- All developed functions and code sections require JSDoc comments describing their form and function.
- Keep code, locked acquisition inputs, generation, packaging and consumer verification independently runnable and reproducible.
- Clarify unresolved scope before dependent changes. Do not equate TypeScript assignability with full OSCAL validation.
- Project code is MIT licensed; vendored upstream notices retain their original terms.
