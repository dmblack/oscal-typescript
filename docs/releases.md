<!-- @section Release identities @description Defines dated rollup and exact-OSCAL candidate releases independently of source model identities. -->

# Release policy

Packages use a calendar snapshot version, `YYYY.M.D`, with numeric candidate suffixes such as
`2026.12.9-rc.1`. The date identifies a reviewed snapshot; it does not dynamically include later
upstream publications. Before releasing, check the locked inventory against NIST's published
releases. Include every stable published release and explicitly record prerelease exclusions.

All packages from one build have the same snapshot version. The generator remains reusable
independently of any distribution. Package names and import paths identify OSCAL coverage:

| Package                   | Contents                         | GitHub release tag            |
| ------------------------- | -------------------------------- | ----------------------------- |
| `oscal-typescript`        | All supported releases           | `rollup/2026.12.9-rc.1`       |
| `oscal-typescript-v1`     | All supported OSCAL 1.x releases | Attached to the rollup        |
| `oscal-typescript-v1.2.3` | Only OSCAL 1.2.3                 | `oscal/v1.2.3/2026.12.9-rc.1` |

Repeat the exact-release form for every locked stable OSCAL version. Each exact package retains
the versioned import path, for example `oscal-typescript-v1.2.3/v1.2.3/catalog`. This keeps
model selection consistent across distributions. Do not publish bare upstream tags such as
`v1.2.3` in this repository: upstream model identity and this generator's release identity differ.

Calendar versions identify snapshots and do not convey SemVer API compatibility. Review changes
to the generator and existing exact-version declarations, and pin the desired snapshot. Never
replace released assets or retarget a published tag. Further candidates on the same date use
`-rc.2`, `-rc.3`, and so on. Stable snapshots omit the suffix; subsequent stable changes require
a later dated snapshot. The candidate label applies to the TypeScript distribution, not the
stable OSCAL sources it contains.

<!-- @section Release preparation @description Keeps acquisition, verification, deterministic asset preparation and external publication separately executable. -->

## Prepare and publish a candidate

Use the pinned Node version and a clean checkout. Update the root package version and npm lock
together; the build uses that root version for every package. Review the current upstream release
inventory through the independent acquisition process in [reproducibility.md](reproducibility.md).

```sh
# @description Install the locked toolchain and verify generation behavior before building an unused output directory.
npm ci --ignore-scripts
npm test
npm run build

# @description Verify every installed package and independent byte-identical builds and archives.
npm run test:consumer
npm run verify:reproducibility

# @description Pack the verified tree and prepare checksummed assets and notes for each candidate tag.
npm run pack:distributions
npm run release:prepare
```

Build, packing and preparation refuse existing destinations. All accept `--output DIRECTORY`;
packing and preparation also accept `--destination DIRECTORY`. Preparation validates source,
generator and archive identities against the maintained checkout. It writes `dist/publication/plan.json`
and one asset directory per GitHub release without contacting GitHub. Run consumer and
reproducibility checks before preparation; preparation does not substitute for those checks.

Commit and push the reviewed source, and require its verification workflow to pass. Each plan entry
provides a tag, title, notes file and explicit asset paths. Create a GitHub prerelease targeting
that exact verified commit with `gh release create TAG --target COMMIT --prerelease --latest=false
--title TITLE --notes-file NOTES ASSETS...`. Supply each argument separately and attach exactly
the listed assets. The rollup has full and per-major tarballs; each exact release has only its
matching tarball. All releases carry checksums, the generation and archive receipts, and the source
lock. The receipts cover the entire build, including packages attached to other releases.

Download each published asset and compare its SHA-256 with the prepared file. Run
`sha256sum -c SHA256SUMS` in each release's download directory. These integrity receipts are
not signatures. GitHub publication leaves package registry publication separately controlled
by `private: true`.
