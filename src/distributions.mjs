/**
 * @file Builds deterministic, dependency-free declaration distributions from verified output.
 * All paths returned by this module are relative to the caller's distribution directory.
 */

/** @section Canonical identifiers @description Restricts release and model names to safe exact-version export paths. */
const RELEASE_PATTERN = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/u
const MODEL_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u
/** SemVer-compatible snapshot identities reject empty identifiers and leading-zero prerelease numbers. */
const VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/u

/**
 * Identifies a complete, major, or exact-release package from its canonical output directory.
 * @param {string} directory Immediate child directory of a completed build.
 * @returns {{kind:string,name:string,major?:string,tag?:string}|null} Expected package identity, or null for unrelated directories.
 */
export function distributionIdentity(directory) {
  if (directory === 'all') return { kind: 'all', name: 'oscal-typescript' }
  if (typeof directory !== 'string' || !directory.startsWith('oscal-')) return null
  const version = directory.slice(6)
  if (RELEASE_PATTERN.test(`v${version}`)) {
    return {
      kind: 'release',
      name: `oscal-typescript-v${version}`,
      tag: `v${version}`
    }
  }
  if (/^(0|[1-9]\d*)$/u.test(version)) {
    return {
      kind: 'major',
      name: `oscal-typescript-v${version}`,
      major: version
    }
  }
  return null
}

/**
 * Orders exact text without depending on the host locale.
 * @param {string} left First value.
 * @param {string} right Second value.
 * @returns {number} Ascending code-unit comparison.
 */
function compareText(left, right) {
  return left < right ? -1 : left > right ? 1 : 0
}

/**
 * Orders canonical stable OSCAL release identifiers in descending semantic order.
 * @param {string} left First exact release tag.
 * @param {string} right Second exact release tag.
 * @returns {number} Descending version comparison.
 */
function compareReleases(left, right) {
  const first = RELEASE_PATTERN.exec(left).slice(1).map(BigInt)
  const second = RELEASE_PATTERN.exec(right).slice(1).map(BigInt)
  for (let index = 0; index < first.length; index += 1) {
    if (first[index] !== second[index]) return first[index] > second[index] ? -1 : 1
  }
  return 0
}

/**
 * Sorts metadata object keys while preserving the order and values of arrays.
 * @param {unknown} value JSON-compatible metadata.
 * @returns {unknown} Canonically ordered metadata.
 */
function canonicalValue(value) {
  if (Array.isArray(value)) return value.map(canonicalValue)
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort(compareText)
        .map(
          /** @param {string} key Metadata key. @returns {[string, unknown]} Canonical metadata entry. */
          (key) => [key, canonicalValue(value[key])]
        )
    )
  }
  return value
}

/**
 * Serializes distribution metadata with stable ordering and a final newline.
 * @param {unknown} value JSON-compatible metadata.
 * @returns {string} Canonical JSON text.
 */
function jsonText(value) {
  return `${JSON.stringify(canonicalValue(value), null, 2)}\n`
}

/**
 * Converts one source model name to a collision-free exported type namespace.
 * @param {string} model Canonical source model segment.
 * @returns {string} PascalCase identifier.
 */
function modelNamespace(model) {
  return model
    .split('-')
    .map(
      /** @param {string} part Identifier segment. @returns {string} Capitalized segment. */
      (part) => part[0].toUpperCase() + part.slice(1)
    )
    .join('')
}

/**
 * Produces complete, per-OSCAL-major and exact-release packages without changing declaration bytes.
 * Exact OSCAL versions remain explicit in every model export; package versions identify the
 * dated build snapshot independently of upstream model versions. Returned packages remain private.
 *
 * @param {object} options Verified generation inputs and licensing text.
 * @param {Array<{tag:string,model:string,declaration:string,sourceSha256:string}>} options.declarations Exact declaration text and source identity, with optional JSON metadata.
 * @param {string} options.version Explicit SemVer-compatible build snapshot identity.
 * @param {string} options.licenseText Project MIT license, copied unchanged.
 * @param {Array<{tag:string,text:string}>} options.notices Original upstream license text for each exact release.
 * @returns {Array<{path:string,text:string}>} Complete file set relative to the output directory.
 */
export function createDistributionFiles({ declarations, version, licenseText, notices }) {
  if (!Array.isArray(declarations) || declarations.length === 0) {
    throw new Error('At least one generated declaration is required.')
  }
  if (typeof version !== 'string' || !VERSION_PATTERN.test(version)) {
    throw new Error('The independent package version must be a semantic version.')
  }
  if (typeof licenseText !== 'string' || licenseText.trim().length === 0) {
    throw new Error('The project MIT license text is required.')
  }
  if (!Array.isArray(notices)) throw new Error('Exact-release upstream notices are required.')

  /** @section Input validation @description Rejects ambiguous release/model rows and incomplete licensing before producing any files. */
  const declarationKeys = new Set()
  const rows = declarations
    .map(
      /** @param {object} row Compiler output. @returns {object} Verified copied declaration row. */
      (row) => {
        if (!row || !RELEASE_PATTERN.test(row.tag) || !MODEL_PATTERN.test(row.model)) {
          throw new Error(
            'Every declaration requires a canonical OSCAL release tag and source model name.'
          )
        }
        if (
          typeof row.declaration !== 'string' ||
          !/export(?:\s+declare)?\s+(?:type|interface)\s+Document\b/u.test(row.declaration)
        ) {
          throw new Error(`A stable Document export is required for ${row.tag}/${row.model}.`)
        }
        if (typeof row.sourceSha256 !== 'string' || !/^[0-9a-f]{64}$/u.test(row.sourceSha256)) {
          throw new Error(`A source SHA-256 is required for ${row.tag}/${row.model}.`)
        }
        const key = `${row.tag}/${row.model}`
        if (declarationKeys.has(key)) throw new Error(`Duplicate generated declaration: ${key}.`)
        declarationKeys.add(key)
        return { ...row }
      }
    )
    .sort(
      /** @param {object} left First declaration. @param {object} right Second declaration. @returns {number} Exact-version model order. */
      (left, right) => compareReleases(left.tag, right.tag) || compareText(left.model, right.model)
    )
  const noticeByTag = new Map()
  for (const notice of notices) {
    if (
      !notice ||
      !RELEASE_PATTERN.test(notice.tag) ||
      typeof notice.text !== 'string' ||
      notice.text.trim().length === 0
    ) {
      throw new Error(
        'Every upstream notice requires an exact OSCAL release tag and nonempty original text.'
      )
    }
    if (noticeByTag.has(notice.tag)) throw new Error(`Duplicate upstream notice: ${notice.tag}.`)
    noticeByTag.set(notice.tag, notice.text)
  }
  const tags = [
    ...new Set(
      rows.map(
        /** @param {object} row Verified declaration. @returns {string} Exact release tag. */
        (row) => row.tag
      )
    )
  ].sort(compareReleases)
  for (const tag of tags) {
    if (!noticeByTag.has(tag)) throw new Error(`Missing upstream license notice: ${tag}.`)
  }

  /** @section Distribution assembly @description Reuses verified declaration bytes across complete, major and exact-release packages. */
  const majors = [
    ...new Set(
      tags.map(
        /** @param {string} tag Exact release. @returns {string} OSCAL major identity. */
        (tag) => RELEASE_PATTERN.exec(tag)[1]
      )
    )
  ].sort(
    /** @param {string} left First major. @param {string} right Second major. @returns {number} Ascending numeric major order. */
    (left, right) => (BigInt(left) > BigInt(right) ? 1 : -1)
  )
  const distributions = [
    {
      directory: 'all',
      name: 'oscal-typescript',
      description: 'All supported OSCAL releases',
      rows
    },
    ...majors.map(
      /** @param {string} major OSCAL major. @returns {object} Matching package identity and compiler output. */
      (major) => ({
        directory: `oscal-${major}`,
        name: `oscal-typescript-v${major}`,
        description: `OSCAL major ${major}`,
        rows: rows.filter(
          /** @param {object} row Verified declaration. @returns {boolean} Whether its release belongs to this major. */
          (row) => RELEASE_PATTERN.exec(row.tag)[1] === major
        )
      })
    ),
    ...tags.map(
      /** @param {string} tag Exact OSCAL release. @returns {object} Package containing only this release's declarations. */
      (tag) => ({
        directory: `oscal-${tag.slice(1)}`,
        name: `oscal-typescript-${tag}`,
        description: `OSCAL ${tag}`,
        rows: rows.filter(
          /** @param {object} row Verified declaration. @returns {boolean} Whether its exact release matches. */
          (row) => row.tag === tag
        )
      })
    )
  ]
  const files = []
  for (const distribution of distributions) {
    const selectedTags = [
      ...new Set(
        distribution.rows.map(
          /** @param {object} row Selected declaration. @returns {string} Exact release identity. */
          (row) => row.tag
        )
      )
    ].sort(compareReleases)
    const exports = {
      '.': { types: './index.d.ts' },
      './manifest.json': './manifest.json'
    }
    const releases = []
    const metadata = []
    const rootLines = [
      '/** Exact OSCAL release namespaces; import model Document types from a versioned subpath. */'
    ]
    for (const tag of selectedTags) {
      const selectedRows = distribution.rows.filter(
        /** @param {object} row Selected declaration. @returns {boolean} Whether its exact release matches. */
        (row) => row.tag === tag
      )
      exports[`./${tag}`] = { types: `./${tag}/index.d.ts` }
      rootLines.push(`export type * as ${tag.replaceAll('.', '_')} from './${tag}/index.js';`)
      const versionLines = [
        `/** Independent model namespaces for OSCAL ${tag}; helper names remain model-local. */`
      ]
      releases.push({
        tag,
        models: selectedRows.map(
          /** @param {object} row Exact-release declaration. @returns {string} Original source model segment. */
          (row) => row.model
        )
      })
      for (const row of selectedRows) {
        const declarationPath = `${tag}/${row.model}.d.ts`
        exports[`./${tag}/${row.model}`] = { types: `./${declarationPath}` }
        versionLines.push(`export type * as ${modelNamespace(row.model)} from './${row.model}.js';`)
        files.push({
          path: `${distribution.directory}/${declarationPath}`,
          text: row.declaration
        })
        const { declaration, ...identity } = row
        metadata.push({ ...identity, path: declarationPath })
      }
      files.push({
        path: `${distribution.directory}/${tag}/index.d.ts`,
        text: `${versionLines.join('\n')}\n`
      })
      files.push({
        path: `${distribution.directory}/notices/${tag}.LICENSE.md`,
        text: noticeByTag.get(tag)
      })
    }
    files.push({
      path: `${distribution.directory}/index.d.ts`,
      text: `${rootLines.join('\n')}\n`
    })
    files.push({
      path: `${distribution.directory}/manifest.json`,
      text: jsonText({ version: '1', releases, declarations: metadata })
    })
    files.push({ path: `${distribution.directory}/LICENSE`, text: licenseText })
    files.push({
      path: `${distribution.directory}/NOTICE`,
      text: 'Project code and generated declaration packaging are MIT licensed; see LICENSE.\nNIST source material retains its original notices, reproduced unchanged for each OSCAL release in notices/.\nTypeScript declarations approximate JSON Schema and do not replace validation against the NIST schemas.\n'
    })
    files.push({
      path: `${distribution.directory}/package.json`,
      text: jsonText({
        name: distribution.name,
        version,
        private: true,
        description: `${distribution.description} as exact-version TypeScript declarations generated from pinned NIST schemas.`,
        type: 'module',
        license: 'MIT',
        sideEffects: false,
        types: './index.d.ts',
        exports,
        files: [
          'index.d.ts',
          'manifest.json',
          'LICENSE',
          'NOTICE',
          'notices/',
          ...selectedTags.map(
            /** @param {string} tag Exact release. @returns {string} Included package directory. */
            (tag) => `${tag}/`
          )
        ]
      })
    })
  }
  return files.sort(
    /** @param {object} left First emitted file. @param {object} right Second emitted file. @returns {number} Stable output inventory order. */
    (left, right) => compareText(left.path, right.path)
  )
}
